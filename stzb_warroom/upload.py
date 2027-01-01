"""Queue every game connection's frames on disk and upload them, in order, to the server.

Each game connection is a stream of rows numbered from 1: a row is an exact game frame, or the battle reports of a report
list that were not sent before. The server decides whose data a connection is (with
several tokens, which one) and tells back its role, the key of the report deduplication
here. The queue survives restarts and server outages; rows are deleted once acknowledged.
It is kept only for the server and the tokens it was filled for (`Queue.bind`). A stream the
server holds back (its token awaits approval) waits on its own while the others go on.
"""

import base64
import hashlib
import http.client
import json
import os
import random
import sqlite3
import ssl
import struct
import sys
import threading
import time
import uuid
from pathlib import Path
from urllib.error import HTTPError

from .api import ConnectTimeout
from .frames import Splitter, body, message_id
from .privacy import network_error, redact

PATH = "/v2/capture/frames"
BIN_CONTENT_TYPE = "application/x-stzb-bin"
BIN_MAGIC = b"STB3"
MAX_ROWS = 100  # per request, as the server takes them
MAX_BODY = 3 * 1024 * 1024
MAX_QUEUED = 50000
LINK_IDLE = 3600  # a connection unseen this long is forgotten
PLAYING_WITHIN = 300  # a packet this recent when the network changed: a game was being captured
LOST_AFTER = 60  # seconds after the change with nothing captured before the window says so
LOST_FOR = 600  # and until when: by then the game was more likely closed
WAIT_FIRST, WAIT_MAX = 15, 300  # a held-back stream is tried again after this, doubling up to the max
# A batch normally finishes quickly; on a lossy link one connection can stall while a fresh
# connection succeeds. Re-send on a new connection after STALL_AFTER (growing with consecutive failures).
STALL_AFTER = (4, 4, 6, 8, 10)
# A successful reply may announce a planned service update. Scope the
# longer wait to the next attempt only, and never persist it across runs.
GRACE_WINDOW = 20
GRACE_TIMEOUT = 15
RETRY_AFTER = (0, 0, 0.5, 1, 2, 4, 8, 15, 25)  # seconds before the next try, by failures in a row
# Certificate errors (e.g. local HTTPS scanning or skewed clock) are persistent until fixed locally;
# back off calmly instead of hammering the server with failed handshakes.
CERT_RETRY_AFTER = (5, 15, 30, 60)
# First two missed SYN handshakes retry immediately (single-packet evening loss);
# sustained connect timeouts back off with jitter so a temporary route blackhole is not flooded.
CONNECT_RETRY_AFTER = (0, 0, 1, 2, 4, 8, 15, 25)
SLOW_BATCH = 3  # a batch taking longer than this is logged
# This run of the program, in each batch's `timing`: the server measures how late a batch is from
# this program's monotonic clock (not the computer's, which may be off or be set meanwhile), and a
# new run's clock starts elsewhere.
RUN = uuid.uuid4().hex[:16]
MAX_STALLS = 20  # interruptions told to the server at most, the newest
SMALLEST_BATCH = 6  # halvings of a batch after failures in a row at most (100 rows -> 1, 3 MB -> 48 KB)
MAX_BATCH_MS = 10000  # upper bound on server-requested coalescing window
BATCH_ROWS = 30  # flush early once this many ordinary rows are waiting
BATCH_BYTES = 64 * 1024  # or once this many JSON bytes are waiting


def _parse_extract_config(raw):
    """Parse server-supplied report extraction & time-sync configuration."""
    if not isinstance(raw, dict):
        return None
    lists = {}
    raw_lists = raw.get("lists")
    if isinstance(raw_lists, dict):
        for k, v in raw_lists.items():
            try:
                mid = int(k)
            except (TypeError, ValueError):
                continue
            if mid > 0 and isinstance(v, str) and v:
                lists[mid] = v
    raw_sync = raw.get("time_sync")
    time_sync = int(raw_sync) if isinstance(raw_sync, int) and not isinstance(raw_sync, bool) and raw_sync > 0 else None
    id_key = str(raw.get("id_key") or "").strip()
    keys = tuple(str(k).strip() for k in (raw.get("keys") or ()) if isinstance(k, str) and k.strip())
    return {"lists": lists, "time_sync": time_sync, "id_key": id_key, "keys": keys}


def battle_reports(value, id_key="", required_keys=()):
    """Every dict under a report list matching the server-configured report keys."""
    if not id_key:
        return []
    found, stack = [], [value]
    while stack:
        item = stack.pop()
        if isinstance(item, dict):
            try:
                item_id = int(item.get(id_key))
            except (TypeError, ValueError):
                item_id = 0
            if item_id and all(k in item for k in required_keys):
                found.append(item)
            else:
                stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(reversed(item))
    return found


class Queue:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, timeout=30, check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("CREATE TABLE IF NOT EXISTS rows (stream_id TEXT NOT NULL, seq INTEGER NOT NULL, "
                        "row TEXT NOT NULL, PRIMARY KEY(stream_id, seq))")
        # Reports sent per role: (battle id) -> channel and digest; the stream that sent it,
        # so a stream the server refuses sends its reports again later.
        self.db.execute("CREATE TABLE IF NOT EXISTS reports (role INTEGER NOT NULL, battle_id INTEGER NOT NULL, "
                        "channel TEXT NOT NULL, digest TEXT NOT NULL, stream_id TEXT NOT NULL, "
                        "PRIMARY KEY(role, battle_id))")
        self.db.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        # How many battle reports a row carries (0 for a game frame): the window counts reports, not
        # rows (2026-11-13 user), and keeps the count across launches in meta.
        if "reports" not in {column[1] for column in self.db.execute("PRAGMA table_info(rows)")}:
            self.db.execute("ALTER TABLE rows ADD COLUMN reports INTEGER NOT NULL DEFAULT 0")
        self.db.commit()
        self.lock = threading.Lock()
        self.full_logged = 0

    def bind(self, server, tokens):
        """Keep the queued rows only for the server and the tokens they were captured for:
        another server, or a token taken out, empties the queue and forgets the reports sent,
        so nothing goes where the player no longer sends it. Added tokens keep it.
        Returns the rows dropped."""
        tokens = sorted(hashlib.sha256(token.encode()).hexdigest() for token in tokens)
        with self.lock, self.db:
            row = self.db.execute("SELECT value FROM meta WHERE key='scope'").fetchone()
            old = json.loads(row[0]) if row else None
            dropped = 0
            if old is not None and (old.get("server") != server or not set(old.get("tokens") or ()) <= set(tokens)):
                dropped = self.db.execute("DELETE FROM rows").rowcount
                self.db.execute("DELETE FROM reports")
            self.db.execute("INSERT OR REPLACE INTO meta VALUES ('scope', ?)",
                            (json.dumps({"server": server, "tokens": tokens}),))
        return dropped

    def purge_for_removed(self, server, remaining_tokens):
        """Drop queued frames/reports immediately when a temporary account is removed on exit."""
        tokens = sorted(hashlib.sha256(token.encode()).hexdigest() for token in remaining_tokens)
        with self.lock, self.db:
            dropped = self.db.execute("DELETE FROM rows").rowcount
            self.db.execute("DELETE FROM reports")
            self.db.execute("INSERT OR REPLACE INTO meta VALUES ('scope', ?)",
                            (json.dumps({"server": server, "tokens": tokens}),))
        try:
            self.db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        except sqlite3.Error:
            pass
        return dropped

    def add(self, stream_id, seq, row):
        with self.lock:
            if self._room(1):
                self.db.execute("INSERT INTO rows (stream_id, seq, row) VALUES (?,?,?)",
                                (stream_id, seq, json.dumps(row)))
                self.db.commit()
                return True
        self._warn_full()
        return False

    def _room(self, count):
        return self.db.execute("SELECT count(*) FROM rows").fetchone()[0] + count <= MAX_QUEUED

    def _warn_full(self):
        # Logging may acquire the window's lock; never do it while holding the queue lock.
        if time.time() - self.full_logged > 60:
            self.full_logged = time.time()
            print("upload queue full: new frames are dropped until the server is reachable",
                  file=sys.stderr, flush=True)

    def add_reports(self, role, stream_id, seq, captured_at, channel, reports, id_key=""):
        """Queue reports and their deduplication records in one transaction; return rows added.

        A full queue must not mark unsaved reports as already sent.
        """
        groups = {}
        with self.lock, self.db:
            for report in reports:
                raw_id = report.get(id_key) if id_key else None
                if raw_id is None:
                    continue
                item_id = int(raw_id)
                text = json.dumps(report, ensure_ascii=False, sort_keys=True)
                row = self.db.execute("SELECT channel,digest FROM reports WHERE role=? AND battle_id=?",
                                      (role, item_id)).fetchone() if role else None
                merged = "alliance" if row and "alliance" in (row[0], channel) else channel
                digest = hashlib.sha256((merged + text).encode()).hexdigest()
                if row and row[1] == digest:
                    continue
                if role:
                    self.db.execute("INSERT OR REPLACE INTO reports VALUES (?,?,?,?,?)",
                                    (role, item_id, merged, digest, stream_id))
                groups.setdefault(merged, []).append(report)
            full = not self._room(len(groups))
            if full:
                self.db.rollback()
            else:
                for offset, (name, items) in enumerate(groups.items()):
                    row = {"captured_at": captured_at, "channel": name, "reports": items}
                    self.db.execute("INSERT INTO rows (stream_id, seq, row, reports) VALUES (?,?,?,?)",
                                    (stream_id, seq + offset, json.dumps(row), len(items)))
        if full:
            self._warn_full()
            return 0
        return len(groups)

    def batch(self, skip=(), max_rows=MAX_ROWS, max_bytes=MAX_BODY, prefer=()):
        """(stream_id, first seq, rows) of the oldest stream not in `skip` (preferring any in
        `prefer`), or None: at most `max_rows` rows and `max_bytes` bytes of them, but always the first."""
        with self.lock:
            if skip or prefer:
                streams = [stream_id for stream_id, _first in self.db.execute(
                    "SELECT stream_id, min(rowid) AS first FROM rows GROUP BY stream_id ORDER BY first")
                    if stream_id not in skip]
                preferred = next((s for s in streams if s in prefer), None) if prefer else None
                first = (preferred,) if preferred is not None else ((streams[0],) if streams else None)
            else:
                first = self.db.execute("SELECT stream_id FROM rows ORDER BY rowid LIMIT 1").fetchone()
            if first is None:
                return None
            rows = self.db.execute("SELECT seq,row FROM rows WHERE stream_id=? ORDER BY seq LIMIT ?",
                                   (first[0], max(1, max_rows))).fetchall()
        start, items, size = rows[0][0], [], 0
        for seq, text in rows:
            if seq != start + len(items) or (items and size + len(text) > max_bytes):
                break
            items.append(json.loads(text))
            size += len(text)
        return first[0], start, items

    def acknowledge(self, stream_id, cursor):
        """Delete the rows the server took; the battle reports among them add to the total kept."""
        with self.lock, self.db:
            reports = self.db.execute("SELECT coalesce(sum(reports), 0) FROM rows WHERE stream_id=? AND seq<=?",
                                      (stream_id, cursor)).fetchone()[0]
            self.db.execute("DELETE FROM rows WHERE stream_id=? AND seq<=?", (stream_id, cursor))
            if reports:
                total, _at = self._totals()
                self.db.execute("INSERT OR REPLACE INTO meta VALUES ('uploaded', ?)",
                                (json.dumps({"reports": total + reports, "at": time.time()}),))

    def _totals(self):
        row = self.db.execute("SELECT value FROM meta WHERE key='uploaded'").fetchone()
        try:
            value = json.loads(row[0]) if row else {}
            return int(value.get("reports") or 0), (float(value["at"]) if value.get("at") else None)
        except (ValueError, TypeError, AttributeError):
            return 0, None

    def totals(self):
        """(battle reports uploaded from this computer, when the last of them went), kept across launches."""
        with self.lock:
            return self._totals()

    def get_extract(self):
        with self.lock:
            row = self.db.execute("SELECT value FROM meta WHERE key='extract'").fetchone()
        if not row:
            return {"lists": {}, "time_sync": None, "id_key": "", "keys": ()}
        try:
            parsed = _parse_extract_config(json.loads(row[0]))
            return parsed or {"lists": {}, "time_sync": None, "id_key": "", "keys": ()}
        except (ValueError, TypeError):
            return {"lists": {}, "time_sync": None, "id_key": "", "keys": ()}

    def set_extract(self, raw):
        parsed = _parse_extract_config(raw)
        if parsed is None:
            return None
        stored = {
            "lists": {str(k): v for k, v in parsed["lists"].items()},
            "time_sync": parsed["time_sync"],
            "id_key": parsed["id_key"],
            "keys": list(parsed["keys"]),
        }
        with self.lock:
            self.db.execute("INSERT OR REPLACE INTO meta VALUES('extract', ?)",
                            (json.dumps(stored, ensure_ascii=False, separators=(",", ":")),))
            self.db.commit()
        return parsed

    def close(self):
        with self.lock:
            self.db.close()

    def pending(self):
        """Battle reports waiting to go (the window shows reports, not rows)."""
        with self.lock:
            return self.db.execute("SELECT coalesce(sum(reports), 0) FROM rows").fetchone()[0]

    def drop(self, stream_id):
        with self.lock:
            count = self.db.execute("DELETE FROM rows WHERE stream_id=?", (stream_id,)).rowcount
            self.db.execute("DELETE FROM reports WHERE stream_id=?", (stream_id,))
            self.db.commit()
        return count


def saved_totals(path):
    """Queue.totals() of the queue at `path` without opening it for writing: (0, None) when there is none."""
    try:
        db = sqlite3.connect(f"{Path(path).as_uri()}?mode=ro", uri=True, timeout=5)
        try:
            row = db.execute("SELECT value FROM meta WHERE key='uploaded'").fetchone()
        finally:
            db.close()
        value = json.loads(row[0]) if row else {}
        return int(value.get("reports") or 0), (float(value["at"]) if value.get("at") else None)
    except (sqlite3.Error, ValueError, TypeError, AttributeError, OSError):
        return 0, None


def frame_row(captured_at, client, frame):
    trimmed = frame.rstrip(b"\0")  # some messages pad their body with NULs to a buffer size
    row = {"captured_at": captured_at, "client": client, "message_id": message_id(frame, client),
           "frame": base64.b64encode(trimmed).decode("ascii")}
    if len(trimmed) < len(frame):
        row["pad"] = len(frame) - len(trimmed)
    return row


def encode_bin_batch(stream_id, start_seq, rows, extra):
    """Pack a batch in the compact binary upload format ("STB3") without Base64 overhead."""
    meta = {"stream_id": stream_id, "start_seq": start_seq, **(extra or {})}
    meta_bytes = json.dumps(meta, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    parts = [BIN_MAGIC, struct.pack("!I", len(meta_bytes)), meta_bytes, struct.pack("!I", len(rows))]
    for row in rows:
        if "frame" in row and "reports" not in row:
            raw = base64.b64decode(row["frame"])
            flags = 0x01 if row.get("client") else 0
            cap = row.get("captured_at")
            has_cap = isinstance(cap, (int, float))
            if has_cap:
                flags |= 0x02
            mid = int(row.get("message_id") or 0) & 0xFFFFFFFF
            pad = max(0, int(row.get("pad") or 0)) & 0xFFFFFFFF
            parts.append(struct.pack("!BBII", 0, flags, mid, pad))
            if has_cap:
                parts.append(struct.pack("!q", int(round(cap * 1000))))
            parts.append(struct.pack("!I", len(raw)))
            parts.append(raw)
        else:
            row_bytes = json.dumps(row, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
            parts.append(struct.pack("!BI", 1, len(row_bytes)))
            parts.append(row_bytes)
    return b"".join(parts)


class Uploader:
    """Packets in (from the capture thread), rows out to the server (upload thread)."""

    def __init__(self, queue, server, tokens, log=None):
        self.queue, self.server, self.tokens = queue, server, tokens
        self.local_capture = None
        if os.name == "posix" and os.environ.get("ST_CAPTURE_SOCKET"):
            from .local_capture import LocalCapture
            self.local_capture = LocalCapture(os.environ["ST_CAPTURE_SOCKET"])
        # The upload's own connection to the server, kept open between batches (api.Connection).
        self.http = server.connection() if hasattr(server, "connection") else server
        # Set when a row is queued: the upload thread, waiting on an empty queue, sends it at once
        # (it looked again only every second, which added up to a second to what a click shows).
        self.queued = threading.Event()
        self.log = log or (lambda **fields: print(json.dumps(fields, ensure_ascii=False), flush=True))
        dropped = queue.bind(server.origin, tokens)
        if dropped:
            self.log(event="queue_reset", reason="server or tokens changed", rows=dropped)
        self.splitter = Splitter()
        self.links = {}  # connection -> [stream id, last seq, last seen]
        self.roles = {}  # stream id -> role, as the server said
        self.dead = set()  # streams the server refused: their connection starts a new one
        self.drop = {"client": set(), "server": set()}  # message ids the server does not want
        self.whole = set()  # report lists the server also wants as they came, besides their reports
        self.flush = {"client": set(), "server": set()}  # message ids that flush any coalesced batch at once
        self.extract = queue.get_extract() if hasattr(queue, "get_extract") else {"lists": {}, "time_sync": None, "id_key": "", "keys": ()}
        self.batch_ms = 0  # milliseconds to coalesce ordinary frames (0: send immediately)
        self.bin_upload = False  # enabled once the server advertises compact binary uploads
        self._grace_until = 0.0
        self._batch_lock = threading.Lock()
        self._urgent_seq = {}  # stream id -> highest queued urgent seq not yet acknowledged
        self._held_streams = {}  # stream id -> [deadline, rows, bytes, last_seq]
        self.waiting = {}  # stream id -> [monotonic time to try again, wait]: held back by the server
        self.swept = time.monotonic()
        self.stop = threading.Event()
        self.error = None
        self.failures, self.failed_at = 0, 0.0  # network failures in a row, since when
        # stream id -> [[seq, monotonic time it was queued]]: how long a batch's oldest row waited
        self.queued_at = {}
        self.queued_lock = threading.Lock()
        self.stalls = []  # interruptions not yet told to the server: [seconds, failures, unanswered, ended]
        self.told = False  # the last batch taken told the interruption going on
        self.unanswered = 0  # handshakes unanswered meanwhile (api.ConnectTimeout)
        # Battle reports the server took from this computer, all launches together, and when the last went.
        self.uploaded, self.uploaded_at = queue.totals()
        self.heard_at = time.monotonic()  # the last packet captured
        self.heard = False  # any packet at all since the start
        self.moved_at = None  # when the computer changed network while a game was being captured
        self.moved = False  # the network changed since the upload's last request
        # Called when the server names a stream's role the first time (a login just claimed it, or
        # a waiting token was approved): the window looks at the accounts at once instead of
        # showing "waiting" for up to a minute (2026-10-23: a player removed the token just
        # approved and joined again).
        self.on_relogin = None
        self.on_role = None
        self.on_activity = None
        self.approved = threading.Event()
        # Called with how far the game's clock is ahead of this computer's (seconds) at each of the
        # game's time syncs, on the capture thread.
        self.on_clock = None

    # capture thread -----------------------------------------------------------------

    def reset_policy(self):
        """Clear server-supplied frame filtering so the next captured frames upload and fetch fresh policy."""
        self.drop = {"client": set(), "server": set()}
        self.flush = {"client": set(), "server": set()}
        self.batch_ms = 0
        self.bin_upload = False
        self._grace_until = 0.0

    def network_moved(self):
        """The computer changed network; only counts when a game was being captured just before."""
        now = time.monotonic()
        if self.heard and now - self.heard_at <= PLAYING_WITHIN:
            self.moved_at = now
        self._grace_until = 0.0
        self.moved = True  # the upload's connection went by the old network: open it again

    def lost_after_move(self):
        """A game was being captured, the computer changed network and nothing was captured since.

        Without the phone's relay nothing tells a game that went quiet from a game not captured,
        so this asks the player only for a while after the move (the game may have been closed).
        """
        if self.moved_at is None or self.heard_at >= self.moved_at:
            return False
        return LOST_AFTER <= time.monotonic() - self.moved_at <= LOST_FOR

    def on_packet(self, captured_at, linktype, packet):
        self.heard_at = time.monotonic()
        self.heard = True
        for ends, at, client, frame in self.splitter.feed(captured_at, linktype, packet):
            mid = message_id(frame, client)
            if not client and self.extract.get("time_sync") and mid == self.extract["time_sync"]:
                self.game_clock(at, frame)
            if mid in self.drop["client" if client else "server"]:
                continue
            self.add_frame(ends, at, client, frame)
        now = time.monotonic()
        if now - self.swept > 60:
            self.swept = now
            for ends, link in list(self.links.items()):
                if now - link[2] > LINK_IDLE:
                    del self.links[ends]
                    self.dead.discard(link[0])
                    self.roles.pop(link[0], None)
                    self.splitter.forget(ends)

    def game_clock(self, at, frame):
        """The game server's time in its time sync reply, against when this computer captured it."""
        value = body(frame, False)[1]
        if not (isinstance(value, list) and len(value) == 1 and type(value[0]) in (int, float)):
            return
        game = value[0] / 1000
        if 1.5e9 < game < 4e9 and self.on_clock:  # 2017 to 2096: milliseconds since 1970
            self.on_clock(game - at)

    def add_frame(self, ends, at, client, frame):
        mid = message_id(frame, client)
        extract = self.extract
        channel = None if client else extract["lists"].get(mid)
        if channel is None or mid in self.whole:
            self.add(ends, frame_row(at, client, frame))
        if channel is None:
            return
        id_key = extract.get("id_key") or ""
        reports = battle_reports(body(frame, client)[1], id_key=id_key, required_keys=extract.get("keys") or ())
        if not reports:
            return
        link = self.stream(ends)
        added = self.queue.add_reports(self.roles.get(link[0]), link[0], link[1] + 1, at, channel, reports, id_key=id_key)
        if added:
            self._queued(link[0], range(link[1] + 1, link[1] + added + 1), held=False)
            link[1] += added
            self._mark_urgent(link[0], link[1])
            self.queued.set()

    def connections(self, within=300):
        """Open game connections seen in the last `within` seconds (a closed one, as after
        switching accounts, no longer counts)."""
        now = time.monotonic()
        closed = self.splitter.closed
        return sum(1 for ends, link in list(self.links.items())
                   if now - link[2] < within and ends not in closed)

    def stream(self, ends):
        link = self.links.get(ends)
        if link is None or link[0] in self.dead:
            if link is not None:
                self.dead.discard(link[0])
            link = self.links[ends] = [uuid.uuid4().hex, 0, time.monotonic()]
        link[2] = time.monotonic()
        return link

    def add(self, ends, row):
        link = self.stream(ends)
        seq = link[1] + 1
        side = "client" if row.get("client") else "server"
        urgent = (self.batch_ms <= 0 or link[1] == 0
                  or row.get("message_id") in self.flush[side])
        if not urgent:
            self._hold(link[0], seq, len(row.get("frame") or ""))
        if self.queue.add(link[0], seq, row):
            link[1] = seq
            self._queued(link[0], (seq,), held=not urgent)
            if urgent:
                self._mark_urgent(link[0], seq)
            self.queued.set()

    def _hold(self, stream_id, seq, size=0):
        """Arm the stream's coalescing deadline BEFORE writing an ordinary row to the queue so the
        upload thread can never observe the row without also observing its coalescing window."""
        now = time.monotonic()
        with self._batch_lock:
            if self.batch_ms <= 0:
                self._held_streams.pop(stream_id, None)
                return
            item = self._held_streams.get(stream_id)
            if item is None:
                item = [now + self.batch_ms / 1000.0, 0, 0, seq]
                self._held_streams[stream_id] = item
            item[1] += 1
            item[2] += size
            if seq > item[3]:
                item[3] = seq
            if item[1] >= BATCH_ROWS or item[2] >= BATCH_BYTES:
                item[0] = 0.0

    def _mark_urgent(self, stream_id, seq):
        """Mark `stream_id` as having an urgent row up to `seq` that must bypass coalescing."""
        with self._batch_lock:
            if seq > self._urgent_seq.get(stream_id, 0):
                self._urgent_seq[stream_id] = seq

    def _waiting_streams(self, now):
        return {stream_id for stream_id, (until, _wait) in self.waiting.items() if until > now}

    def _batch_state(self, now, skip=()):
        """(urgent_snap {s: seq}, held_snap {s: last_seq}, unready_streams) for streams not in `skip`."""
        if self.batch_ms <= 0 or self.failures or self.unanswered:
            return {}, {}, set()
        with self._batch_lock:
            urgent = {s: seq for s, seq in self._urgent_seq.items() if s not in skip}
            held = {}
            unready = set()
            for s, item in self._held_streams.items():
                if s in skip or s in urgent:
                    continue
                held[s] = item[3]
                if item[0] > now:
                    unready.add(s)
            return urgent, held, unready

    def _is_unready(self, stream_id, now):
        if self.batch_ms <= 0 or self.failures or self.unanswered:
            return False
        with self._batch_lock:
            if stream_id in self._urgent_seq:
                return False
            item = self._held_streams.get(stream_id)
            return item is not None and item[0] > now

    def _has_urgent(self):
        now = time.monotonic()
        skip = self._waiting_streams(now)
        with self._batch_lock:
            return any(s not in skip for s in self._urgent_seq)

    def _idle_wait(self):
        """(seconds to wait for coalescing, whether a non-waiting stream is ready right now)."""
        now = time.monotonic()
        skip = self._waiting_streams(now)
        if self.batch_ms <= 0 or self.failures or self.unanswered:
            with self._batch_lock:
                ready = any(s not in skip for s in self._urgent_seq) or any(s not in skip for s in self._held_streams)
            return 0.0, ready
        with self._batch_lock:
            if any(s not in skip for s in self._urgent_seq):
                return 0.0, True
            soonest = None
            for s, item in self._held_streams.items():
                if s in skip:
                    continue
                left = item[0] - now
                if left <= 0:
                    return 0.0, True
                if soonest is None or left < soonest:
                    soonest = left
            return (soonest or 0.0), False

    def _batch_wait(self):
        """Seconds left to wait for coalescing before sending, or 0 to send now."""
        wait, _ready = self._idle_wait()
        return wait

    def _batch_acked(self, stream_id, cursor):
        """Clear coalescing/urgent state for `stream_id` only once `cursor` reaches its queued rows."""
        with self._batch_lock:
            if self._urgent_seq.get(stream_id, 0) <= cursor:
                self._urgent_seq.pop(stream_id, None)
            item = self._held_streams.get(stream_id)
            if item is not None and item[3] <= cursor:
                self._held_streams.pop(stream_id, None)

    def _batch_clear(self, stream_id):
        with self._batch_lock:
            self._urgent_seq.pop(stream_id, None)
            self._held_streams.pop(stream_id, None)

    def _queued(self, stream_id, seqs, held=False):
        now = time.monotonic()
        with self.queued_lock:
            times = self.queued_at.setdefault(stream_id, [])
            times.extend([seq, now, held] for seq in seqs)
            if len(times) > MAX_QUEUED:
                del times[:len(times) - MAX_QUEUED]

    def _waited(self, stream_id, start, now):
        """(seconds the row `start` waited, whether it was intentionally coalesced), or (None, False)."""
        with self.queued_lock:
            for item in self.queued_at.get(stream_id, ()):
                seq, at = item[0], item[1]
                held = item[2] if len(item) > 2 else False
                if seq == start:
                    return now - at, held
                if seq > start:
                    break
        return None, False

    def _acknowledged(self, stream_id, cursor):
        with self.queued_lock:
            times = self.queued_at.get(stream_id)
            if times is not None:
                keep = next((i for i, item in enumerate(times) if item[0] > cursor), len(times))
                del times[:keep]
                if not times:
                    del self.queued_at[stream_id]

    def _report(self, now):
        """What the batch says besides its rows: its timing and the interruptions to tell."""
        extra = {"timing": {"sent": round(now, 3), "run": RUN}}
        stalls = [{"seconds": round(seconds, 1), "failures": failures, "unanswered": unanswered,
                   "ago": round(now - ended, 1)} for seconds, failures, unanswered, ended in self.stalls]
        if self.failures or self.unanswered:  # this one, should it go through now
            stalls.append({"seconds": round(now - self.failed_at, 1), "failures": self.failures,
                           "unanswered": self.unanswered, "ago": 0.0})
        if stalls:
            extra["stalls"] = stalls[-MAX_STALLS:]
        return extra

    # upload thread ------------------------------------------------------------------

    def upload_once(self, *, respect_batch=False):
        """Send one batch; False when the queue is empty or still coalescing."""
        now = time.monotonic()
        # After a stalled or broken try the next batch is half as large, down to SMALLEST_BATCH
        # halvings: what did not get through on a poor line is not sent again whole.
        shrink = min(self.failures, SMALLEST_BATCH)
        if self.approved.is_set():
            self.approved.clear()
            # Only this thread owns waiting. Try held streams once; the server
            # still decides for each stream and can defer it again.
            for entry in self.waiting.values():
                entry[0] = 0
        skip = self._waiting_streams(now)
        if respect_batch:
            urgent_snap, held_snap, unready = self._batch_state(now, skip)
            while True:
                batch = self.queue.batch(skip | unready, max_rows=MAX_ROWS >> shrink, max_bytes=MAX_BODY >> shrink,
                                         prefer=urgent_snap)
                if batch is None:
                    # Clean only markers snapshotted before queue.batch() whose seq did not advance concurrently.
                    with self._batch_lock:
                        for s, seq in urgent_snap.items():
                            if self._urgent_seq.get(s) == seq:
                                self._urgent_seq.pop(s, None)
                        for s, last_seq in held_snap.items():
                            if s not in unready:
                                item = self._held_streams.get(s)
                                if item is not None and item[3] == last_seq:
                                    self._held_streams.pop(s, None)
                    return False
                if self._is_unready(batch[0], time.monotonic()):
                    unready.add(batch[0])
                    continue
                break
        else:
            batch = self.queue.batch(skip, max_rows=MAX_ROWS >> shrink, max_bytes=MAX_BODY >> shrink)
            if batch is None:
                return False
        stream_id, start, rows = batch
        if self.moved and hasattr(self.http, "close"):
            self.moved = False
            self.http.close()
        started = time.monotonic()
        extra = self._report(started)
        waited, coalesced = self._waited(stream_id, start, started)
        if waited is not None:
            extra["timing"]["age"] = round(waited, 3)
            if coalesced and self.batch_ms > 0 and not (self.failures or self.unanswered):
                held = min(waited, self.batch_ms / 1000.0)
                if held > 0:
                    extra["timing"]["held"] = round(held, 3)
        try:
            payload = {"stream_id": stream_id, "start_seq": start, "frames": rows, **extra}
            if self.local_capture:
                envelope = self.local_capture.prepare(self.tokens, payload)
                if envelope:
                    payload["captureLocal"] = envelope
            timeout = STALL_AFTER[min(self.failures, len(STALL_AFTER) - 1)]
            planned = started < self._grace_until and not (self.failures or self.unanswered)
            if planned:
                timeout = GRACE_TIMEOUT
            self._grace_until = 0.0
            use_bin = self.bin_upload and "captureLocal" not in payload and hasattr(self.http, "post_raw")
            try:
                if use_bin:
                    raw_body = encode_bin_batch(stream_id, start, rows, extra)
                    result = self.http.post_raw(PATH, self.tokens, raw_body, BIN_CONTENT_TYPE,
                                                compress=True, timeout=timeout)
                else:
                    result = self.http.json(PATH, self.tokens, payload, compress=True, timeout=timeout)
            except HTTPError as exc:
                if planned and exc.code == 502:
                    # The previous worker may have closed just as this batch
                    # arrived. Retry the identical sequence once, never ack here.
                    exc.close()
                elif use_bin and exc.code in (400, 415):
                    # A server rollback may not accept the compact binary framing yet.
                    exc.close()
                    self.bin_upload = False
                    use_bin = False
                elif ("captureLocal" in payload and
                      (exc.code == 413 or exc.code == 400 and _error(exc) == "invalid frame batch")):
                    # A rollback may not know the optional envelope.
                    payload.pop("captureLocal")
                    self.local_capture.unavailable_until = time.monotonic() + 60
                else:
                    raise
                if use_bin:
                    result = self.http.post_raw(PATH, self.tokens, raw_body, BIN_CONTENT_TYPE,
                                                compress=True, timeout=timeout)
                else:
                    result = self.http.json(PATH, self.tokens, payload, compress=True, timeout=timeout)
            took = time.monotonic() - started
            if took > SLOW_BATCH:
                self.log(event="upload_slow", seconds=round(took, 1), rows=len(rows))
        except HTTPError as exc:
            if exc.code == 503 and _reply(exc).get("retry") == "stream":
                # Only this stream waits (its token awaits approval): the others go on meanwhile.
                wait = min(WAIT_MAX, self.waiting[stream_id][1] * 2) if stream_id in self.waiting else WAIT_FIRST
                if stream_id not in self.waiting:
                    self.log(event="stream_waiting", reason=_error(exc))
                    if self.on_role:
                        self.on_role()
                self.waiting[stream_id] = [time.monotonic() + wait, wait]
                return True
            if exc.code not in (400, 409):
                raise
            # The server will never take this stream (a gap, invalid data): it would block the rest.
            if any(link[0] == stream_id for link in list(self.links.values())):
                self.dead.add(stream_id)
            self.roles.pop(stream_id, None)
            with self.queued_lock:
                self.queued_at.pop(stream_id, None)
            self.waiting.pop(stream_id, None)
            self._batch_clear(stream_id)
            self.log(event="stream_dropped", status=exc.code, reason=_error(exc),
                     rows=self.queue.drop(stream_id))
            return True
        cursor = result.get("cursor") if isinstance(result, dict) else None
        if type(cursor) is not int or cursor < start or result.get("stream_id") != stream_id:
            raise ValueError("server did not acknowledge the batch")
        # After a lost reply a smaller retry can see a cursor ahead of its last
        # row. Only retire rows included here, never concurrent additions.
        cursor = min(cursor, start + len(rows) - 1)
        if self.on_relogin and "relogin" in result:
            self.on_relogin(result["relogin"])
        if self.local_capture:
            self.local_capture.remember(stream_id, result)
        self.queue.acknowledge(stream_id, cursor)
        if result.get("upload_grace") is True and not self.moved:
            self._grace_until = started + GRACE_WINDOW
        self._acknowledged(stream_id, cursor)
        self.stalls = []  # told
        self.told = bool(self.failures or self.unanswered)  # the one going on too
        self.waiting.pop(stream_id, None)
        self.uploaded, self.uploaded_at = self.queue.totals()
        if self.on_activity and isinstance(result.get("activity"), dict):
            self.on_activity(result["activity"])
        if type(result.get("role")) is int:
            new = self.roles.get(stream_id) != result["role"]
            self.roles[stream_id] = result["role"]
            if new and self.on_role:
                self.on_role()
        if isinstance(result.get("drop"), dict):
            self.drop = {side: set(result["drop"].get(side) or ()) for side in ("client", "server")}
        if isinstance(result.get("flush"), dict):
            self.flush = {side: set(result["flush"].get(side) or ()) for side in ("client", "server")}
        if type(result.get("batch_ms")) is int:
            self.batch_ms = max(0, min(MAX_BATCH_MS, result["batch_ms"]))
        if isinstance(result.get("bin_upload"), bool):
            self.bin_upload = result["bin_upload"]
        if isinstance(result.get("extract"), dict):
            parsed_ext = _parse_extract_config(result["extract"])
            if parsed_ext is not None and parsed_ext != self.extract:
                if hasattr(self.queue, "set_extract"):
                    self.queue.set_extract(result["extract"])
                self.extract = parsed_ext
        self.whole = set(result.get("whole") or ())
        self._batch_acked(stream_id, cursor)
        if result.get("rejected_tokens"):
            self.log(event="tokens_rejected", count=result["rejected_tokens"])
        return True

    def run(self):
        last_error = None
        while not self.stop.is_set():
            try:
                busy = self.upload_once(respect_batch=True)
                last_error = None
                if self.failures or self.unanswered:
                    now = time.monotonic()
                    self.log(event="upload_recovered", failures=self.failures, unanswered=self.unanswered,
                             seconds=round(now - self.failed_at, 1))
                    if not self.told:  # the batch that went was not taken (held back, refused): next time
                        self.stalls = (self.stalls + [[now - self.failed_at, self.failures, self.unanswered, now]])[-MAX_STALLS:]
                    self.failures = self.unanswered = 0
                self.told = False
            except HTTPError as exc:
                if exc.code == 401:
                    self.error = RuntimeError("every token was rejected (HTTP 401)")
                    self.stop.set()
                    return
                busy, summary = False, f"HTTP {exc.code} {_error(exc)}".strip()
                if summary != last_error:
                    # 503 includes a new token waiting for approval: the queue keeps its rows.
                    print(f"upload deferred: {summary}", file=sys.stderr, flush=True)
                    last_error = summary
            except ConnectTimeout:
                # First two missed handshakes retry immediately from another port; sustained
                # connect timeouts back off with jitter to avoid hammering a blackholed path.
                if not (self.failures or self.unanswered):
                    self.failed_at = time.monotonic()
                    self.log(event="upload_failed", error="connect timed out", failures=self.failures)
                self.unanswered += 1
                last_error = "connect timed out"
                streak = self.failures + self.unanswered
                base_wait = CONNECT_RETRY_AFTER[min(streak - 1, len(CONNECT_RETRY_AFTER) - 1)]
                if base_wait > 0:
                    self.stop.wait(round(base_wait * random.uniform(0.8, 1.2), 2))
                continue
            except (OSError, ValueError) as exc:
                # A stalled or broken connection (Connection.json closed it): again on a new one.
                busy, last_error = False, network_error(exc)
                if not (self.failures or self.unanswered):
                    self.failed_at = time.monotonic()
                    self.log(event="upload_failed", error=last_error[:120], failures=1)
                self.failures += 1
                streak = self.failures + self.unanswered
                schedule = CERT_RETRY_AFTER if isinstance(exc, ssl.SSLCertVerificationError) else RETRY_AFTER
                base_wait = schedule[min(streak - 1, len(schedule) - 1)]
                delay = round(base_wait * random.uniform(0.8, 1.2), 2) if base_wait > 0 else 0
                self.stop.wait(delay)
                continue
            if busy:
                if not self._has_urgent():
                    self.stop.wait(0.1)
            elif last_error is not None:
                self.stop.wait(10)
            else:
                self.queued.clear()
                wait, ready_now = self._idle_wait()
                if ready_now:
                    continue
                if wait > 0:
                    self.queued.wait(wait)
                elif self.queued.wait(1):  # the queue was empty: go as soon as a row comes
                    self.queued.clear()
        if hasattr(self.http, "close"):
            self.http.close()


def _reply(exc):
    """The JSON body of an HTTP error ({} when there is none); read once, kept on the error."""
    if not hasattr(exc, "reply"):
        try:
            value = json.loads(exc.read() or b"{}")
        except (OSError, ValueError, AttributeError):
            value = {}
        exc.reply = value if isinstance(value, dict) else {}
    return exc.reply


def _error(exc):
    return redact(_reply(exc).get("error", ""))
