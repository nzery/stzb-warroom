import base64
import hashlib
from http.client import IncompleteRead
import io
import json
import os
import sqlite3
import struct
import tempfile
import threading
import time
import unittest
import unittest.mock
import zlib
from pathlib import Path
from urllib.error import HTTPError

from stzb_warroom import api, vault, winsys
from stzb_warroom import capture as capturemod
from stzb_warroom.capture import Capture, command_folder, find_dumpcap
from stzb_warroom.frames import Splitter, body
from stzb_warroom.pcap import tcp_segment
from stzb_warroom.notify import PROMPT_EVERY, UNKNOWN, Follower, follow_prompts, follow_roles, render
from stzb_warroom.runner import lock
from stzb_warroom import upload
from stzb_warroom.api import ConnectTimeout
from stzb_warroom.upload import Queue, Uploader, battle_reports, saved_totals

CLIENT, SERVER = "192.168.1.2", "1.2.3.4"
SESSION = b"0123456789abcdef0123456789abcdef"


def server_frame(message_id, value, encoding=2, pad=0):
    data = json.dumps(value, ensure_ascii=False).encode()
    if encoding == 3:
        data = zlib.compress(data)
    data += b"\0" * pad
    return struct.pack(">II", len(data) + 9, message_id) + b"\0" * 4 + bytes([encoding]) + data


def client_frame(message_id, value, key=0x5A):
    data = bytes(b ^ key for b in json.dumps(value).encode())
    head = struct.pack(">II", 1, 2) + SESSION + struct.pack(">II", message_id, 1) + b"\0\0\0" + bytes([key, 5])
    return struct.pack(">I", len(head) + len(data)) + head + data


def packet(payload, seq, from_client=False, syn=False, port=50000, flags=None):
    sport, dport = (port, 8001) if from_client else (8001, port)
    src, dst = (CLIENT, SERVER) if from_client else (SERVER, CLIENT)
    flags = flags if flags is not None else 0x02 if syn else 0x18
    tcp = struct.pack(">HHIIBBHHH", sport, dport, seq, 0, 5 << 4, flags, 65535, 0, 0) + payload
    ip = struct.pack(">BBHHHBBH4s4s", 0x45, 0, 20 + len(tcp), 0, 0x4000, 64, 6, 0,
                     bytes(map(int, src.split("."))), bytes(map(int, dst.split("."))))
    return b"\0" * 12 + b"\x08\x00" + ip + tcp


SAMPLE_EXTRACT = {
    "lists": {"257": "personal", "258": "alliance"},
    "time_sync": 513,
    "id_key": "item_id",
    "keys": ["side_a", "side_b"],
}


def report(item_id, hp=9000):
    return {"item_id": item_id, "side_a": "甲", "side_b": "乙", "hp": hp}


class SplitterTests(unittest.TestCase):
    def test_frames_are_cut_reordered_and_only_the_game_is_kept(self):
        one, two = server_frame(5, [0, {"a": 1}]), server_frame(6, [1], encoding=3)
        splitter = Splitter()
        out = splitter.feed(1.0, 1, packet(b"", 99, syn=True))
        out += splitter.feed(1.1, 1, packet(two, 100 + len(one)))  # out of order
        out += splitter.feed(1.2, 1, packet(one, 100))
        out += splitter.feed(1.3, 1, packet(client_frame(7, {"x": 1}), 500, from_client=True))
        self.assertEqual([(client, frame) for _ends, _at, client, frame in out],
                         [(False, one), (False, two), (True, client_frame(7, {"x": 1}))])
        self.assertEqual(body(two, False)[1], [1])

    def test_another_program_on_the_port_is_dropped(self):
        splitter = Splitter(port=8001)
        junk = struct.pack(">II", 20, 1) + b"\0" * 4 + bytes([5]) + b"\x01" * 11
        out = []
        for index in range(6):
            out += splitter.feed(1.0, 1, packet(junk, 100 + index * len(junk), port=40000))
        self.assertEqual(out, [])


class FakeServer:
    origin = "https://example.test"

    def __init__(self, answers):
        self.answers, self.requests = list(answers), []

    def json(self, path, tokens, body=None, compress=False, timeout=45):
        self.requests.append((path, tokens, body))
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer(body) if callable(answer) else answer


def accept(role=None, drop=None, extract=None):
    def _reply(body):
        out = {"stream_id": body["stream_id"], "cursor": body["start_seq"] + len(body["frames"]) - 1,
               "role": role, "drop": drop or {"client": [], "server": []}}
        if extract is not None:
            out["extract"] = extract
        return out
    return _reply


def refuse(code, retry=None):
    body = {"error": "x", **({"retry": retry} if retry else {})}
    return HTTPError("https://example.test", code, "", {}, io.BytesIO(json.dumps(body).encode()))


class UploadTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.queue = Queue(Path(folder.name) / "queue.sqlite")
        self.addCleanup(self.queue.close)  # Windows cannot delete an open database

    def uploader(self, *answers):
        return Uploader(self.queue, FakeServer(answers), ["t1", "t2"], log=lambda **_: None)

    def feed(self, uploader, *frames, port=50000, skip=0):
        seq = {True: 1000, False: 100 + skip}
        for frame, client in frames:
            uploader.on_packet(1.0, 1, packet(frame, seq[client], from_client=client, port=port))
            seq[client] += len(frame)

    def test_planned_grace_is_bounded_and_does_not_ack_a_failed_attempt(self):
        notify = lambda body: dict(accept()(body), upload_grace=True)
        u = self.uploader(notify, TimeoutError(), accept(), accept())
        with unittest.mock.patch.object(u.http, "json", wraps=u.http.json) as send:
            self.queue.add("a", 1, {"frame": "a"})
            self.assertTrue(u.upload_once())
            self.queue.add("a", 2, {"frame": "b"})
            with self.assertRaises(TimeoutError):
                u.upload_once()
            self.assertEqual(self.queue.batch()[1], 2)
            self.assertTrue(u.upload_once())
            self.assertIsNone(self.queue.batch())
            self.queue.add("a", 3, {"frame": "c"})
            self.assertTrue(u.upload_once())
            self.assertEqual([c.kwargs["timeout"] for c in send.call_args_list], [4, 15, 4, 4])

    def test_grace_retries_one_gateway_disconnect_only(self):
        notify = lambda body: dict(accept()(body), upload_grace=True)
        u = self.uploader(notify, refuse(502), accept(), refuse(502), notify, refuse(502), refuse(502))
        self.queue.add("s", 1, {"frame": "a"})
        u.upload_once()
        self.queue.add("s", 2, {"frame": "b"})
        self.assertTrue(u.upload_once())
        self.assertEqual(u.server.requests[1][2], u.server.requests[2][2])
        self.assertIsNone(self.queue.batch())
        self.queue.add("s", 3, {"frame": "c"})
        with self.assertRaises(HTTPError) as ordinary:
            u.upload_once()
        ordinary.exception.close()
        self.assertEqual(self.queue.batch()[1], 3)
        u.upload_once()
        self.queue.add("s", 4, {"frame": "d"})
        with self.assertRaises(HTTPError) as retry:
            u.upload_once()
        retry.exception.close()
        self.assertEqual(self.queue.batch()[1], 4)
        self.assertEqual(len(u.server.requests), 7)

    def test_grace_ends_on_normal_reply_expiry_or_network_change(self):
        notify = lambda body: dict(accept()(body), upload_grace=True)
        u = self.uploader(notify, accept(), notify, notify, notify,
                          lambda body: dict(accept()(body), upload_grace=1), accept())
        with unittest.mock.patch.object(u.http, "json", wraps=u.http.json) as send:
            for seq in range(1, 8):
                self.queue.add("s", seq, {"frame": "value"})
                if seq == 4:
                    u._grace_until -= 21
                if seq == 5:
                    u.network_moved()
                if seq == 6:
                    u.reset_policy()
                self.assertTrue(u.upload_once())
            self.assertEqual([c.kwargs["timeout"] for c in send.call_args_list], [4, 15, 4, 4, 4, 4, 4])

    def test_optional_local_reply_does_not_ack_the_queue_and_old_servers_can_retry(self):
        from unittest.mock import Mock
        legacy = HTTPError("https://example.test", 400, "", {},
                           io.BytesIO(b'{"error":"invalid frame batch"}'))
        uploader = self.uploader(legacy, OSError("connection lost"), accept(7))
        uploader.local_capture = Mock()
        uploader.local_capture.prepare.return_value = {"offer": "sample"}
        self.feed(uploader, (server_frame(9, [1]), False))
        with self.assertRaises(OSError):
            uploader.upload_once()
        self.assertIsNotNone(self.queue.batch())
        uploader.local_capture.prepare.return_value = None
        self.assertTrue(uploader.upload_once())
        self.assertIsNone(self.queue.batch())
        self.assertEqual(len(uploader.server.requests), 3)

    def test_a_closed_connection_no_longer_counts(self):
        uploader = self.uploader()
        self.feed(uploader, (server_frame(9, [1]), False), port=50000)
        self.feed(uploader, (server_frame(9, [1]), False), port=50001)
        self.assertEqual(uploader.connections(), 2)
        # The old account's connection ends (FIN, or RST) once another account logs in.
        uploader.on_packet(2.0, 1, packet(b"", 999, from_client=True, port=50000, flags=0x11))
        self.assertEqual(uploader.connections(), 1)
        uploader.on_packet(3.0, 1, packet(b"", 999, from_client=True, port=50001, flags=0x04))
        self.assertEqual(uploader.connections(), 0)

    def test_the_window_hears_once_when_the_server_first_names_the_role(self):
        # 2026-10-23: approved at the login, the window still said "waiting" for up to a minute.
        uploader = self.uploader(accept(), accept(role=7), accept(role=7))
        named = []
        uploader.on_role = lambda: named.append(1)
        sent = 0
        for frame in (server_frame(9, [0, {"login": 1}]), server_frame(9, [1]), server_frame(9, [2])):
            self.feed(uploader, (frame, False), skip=sent)
            sent += len(frame)
            self.assertTrue(uploader.upload_once())
        self.assertEqual(named, [1])

    def test_upload_activity_requires_a_valid_ack(self):
        data = {"role": 7, "tap": "已收到点地"}
        u = self.uploader(lambda body: dict(accept()(body), cursor=0, activity=data),
                          lambda body: dict(accept()(body), activity=data))
        heard = []
        u.on_activity = heard.append
        self.feed(u, (server_frame(9, [1]), False))
        with self.assertRaises(ValueError):
            u.upload_once()
        self.assertEqual(heard, [])
        self.assertTrue(u.upload_once())
        self.assertEqual(heard, [data])

    def test_upload_ack_passes_login_warnings_without_an_extra_request(self):
        states = [{"owner": "a", "revision": 1, "short": "需重登", "messages": ["请重新登录游戏"]}]
        uploader = self.uploader(lambda body: dict(accept(role=7)(body), relogin=states))
        heard = []
        uploader.on_relogin = heard.append
        self.feed(uploader, (server_frame(9, [1]), False))
        self.assertTrue(uploader.upload_once())
        self.assertEqual(heard, [states])
        self.assertEqual(len(uploader.server.requests), 1)

    def test_frames_go_with_every_token_and_reports_are_sent_once_per_role(self):
        self.queue.set_extract(SAMPLE_EXTRACT)
        uploader = self.uploader(accept(role=7), accept(role=7))
        reports = server_frame(0x101, [0, [report(5), report(6)]])
        self.feed(uploader, (server_frame(9, [0, {"login": 1}], pad=8), False), (reports, False))
        self.assertTrue(uploader.upload_once())
        path, tokens, sent = uploader.server.requests[0]
        self.assertEqual((path, tokens, sent["start_seq"]), ("/v2/capture/frames", ["t1", "t2"], 1))
        self.assertEqual(sent["frames"][0]["pad"], 8)
        self.assertEqual(base64.b64decode(sent["frames"][0]["frame"]) + b"\0" * 8,
                         server_frame(9, [0, {"login": 1}], pad=8))
        # Before the server named the role, the reports were sent as they came.
        self.assertEqual([r["item_id"] for r in sent["frames"][1]["reports"]], [5, 6])
        # the window counts battle reports (2026-11-13 user), kept across launches
        self.assertEqual(uploader.uploaded, 2)
        self.assertIsNotNone(uploader.uploaded_at)
        self.assertEqual(saved_totals(self.queue.path), (2, uploader.uploaded_at))
        self.assertEqual(saved_totals(self.queue.path.with_name("none.sqlite")), (0, None))
        self.assertFalse(uploader.upload_once())
        self.assertEqual(set(uploader.roles.values()), {7})
        # The role is known now: a list is sent once, then only a changed report or the alliance list.
        changed = server_frame(0x102, [0, [report(5, hp=1), report(6)]])
        self.feed(uploader, (reports, False), (reports, False), (changed, False),
                  skip=len(server_frame(9, [0, {"login": 1}], pad=8)) + len(reports))
        _stream, start, rows = self.queue.batch()
        self.assertEqual(start, 3)
        self.assertEqual([(row["channel"], [r["item_id"] for r in row["reports"]]) for row in rows],
                         [("personal", [5, 6]), ("alliance", [5, 6])])

    def test_extract_config_comes_from_server_and_persists(self):
        # Without server extract config, frames go through raw (no hardcoded game IDs/keys).
        uploader = self.uploader(accept(role=7, extract=SAMPLE_EXTRACT))
        raw_list = server_frame(0x101, [0, [report(9)]])
        self.feed(uploader, (raw_list, False))
        self.assertTrue(uploader.upload_once())
        self.assertIn("frame", uploader.server.requests[0][2]["frames"][0])
        # After server pushes extract config, it is persisted and applied even by a fresh Uploader.
        uploader2 = self.uploader(accept(role=7))
        self.feed(uploader2, (raw_list, False))
        rows = self.queue.batch()[2]
        self.assertEqual(rows[0]["channel"], "personal")
        self.assertEqual([r["item_id"] for r in rows[0]["reports"]], [9])

    def test_frames_are_queued_exactly_as_captured(self):
        # The server removes credentials; the client sends what the game sent.
        uploader = self.uploader(accept())
        request = client_frame(40001, {"password": "x"})
        login = server_frame(40001, [1, [7], 1, 0, [["sample,id,secret", ["sample", [[7, "lock"]]]]]],
                             encoding=3)
        self.feed(uploader, (request, True), (login, False))
        rows = self.queue.batch()[2]
        self.assertEqual([base64.b64decode(row["frame"]) + bytes(row.get("pad", 0)) for row in rows],
                         [request, login])

    def test_ack_only_covers_rows_in_flight_even_on_a_shorter_retry(self):
        def ahead(body):
            u.add("link", {"frame": "later"})
            return dict(accept()(body), cursor=2)

        u = self.uploader(TimeoutError(), ahead, accept())
        u.add("link", {"frame": "first"})
        with self.assertRaises(TimeoutError):
            u.upload_once()
        self.assertTrue(u.upload_once())
        stream, start, rows = self.queue.batch()
        self.assertEqual((start, rows), (2, [{"frame": "later"}]))
        self.assertEqual(u.queued_at[stream][0][0], 2)
        self.assertEqual(u._urgent_seq[stream], 2)
        self.assertTrue(u.upload_once())
        self.assertIsNone(self.queue.batch())

    def test_stale_ack_cannot_spin_or_apply_settings(self):
        u = self.uploader(lambda body: dict(accept()(body), cursor=0, batch_ms=200), accept())
        u.add("link", {"frame": "first"})
        with self.assertRaises(ValueError):
            u.upload_once()
        self.assertEqual(u.batch_ms, 0)
        self.assertEqual(self.queue.batch()[1], 1)
        self.assertTrue(u.upload_once())

    def test_a_refused_stream_is_dropped_and_its_connection_starts_another(self):
        uploader = self.uploader(refuse(409), accept())
        self.feed(uploader, (server_frame(9, [1]), False))
        first = next(iter(uploader.links.values()))[0]
        self.assertTrue(uploader.upload_once())
        self.assertIsNone(self.queue.batch())
        uploader.on_packet(1.0, 1, packet(server_frame(9, [2]), 100 + len(server_frame(9, [1]))))
        stream, start, _rows = self.queue.batch()
        self.assertNotIn(first, uploader.queued_at)
        self.assertNotIn(first, uploader.dead)
        self.assertNotEqual(stream, first)
        self.assertEqual(start, 1)

    def test_a_row_queued_while_idle_goes_at_once(self):
        sent = threading.Event()

        def answer(body):
            sent.set()
            return accept()(body)
        uploader = self.uploader(answer)
        thread = threading.Thread(target=uploader.run, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 5)
        self.addCleanup(uploader.stop.set)
        time.sleep(0.3)  # the thread found the queue empty and waits
        started = time.monotonic()
        self.feed(uploader, (server_frame(9, [1]), False))
        self.assertTrue(sent.wait(2))
        self.assertLess(time.monotonic() - started, 0.5)  # not after the second it waited before

    def test_transient_failures_keep_the_queue_and_401_stops(self):
        uploader = self.uploader(refuse(503), refuse(401))
        self.feed(uploader, (server_frame(9, [1]), False))
        uploader.stop.wait = lambda _delay: uploader.stop.is_set()
        uploader.run()
        self.assertIsNotNone(self.queue.batch())
        self.assertIn("401", str(uploader.error))

    def test_a_stalled_upload_is_sent_again_at_once_with_a_growing_limit(self):
        # 2026-11-14 evening: one connection stalled for 35-70 s while new ones went through.
        uploader = self.uploader(TimeoutError("timed out"), TimeoutError("timed out"),
                                 TimeoutError("timed out"), accept())
        limits, waits, logged = [], [], []
        json_call = uploader.server.json
        uploader.server.json = lambda *a, timeout=45, **k: limits.append(timeout) or json_call(*a, **k)
        uploader.log = lambda **fields: logged.append(fields)
        self.feed(uploader, (server_frame(9, [1]), False))

        def wait(delay):
            waits.append(delay)
            if uploader.queue.batch() is None:
                uploader.stop.set()
            return uploader.stop.is_set()
        uploader.stop.wait = wait
        uploader.queued.wait = lambda _delay: uploader.stop.set()
        uploader.run()
        self.assertEqual(limits, [4, 4, 6, 8])
        self.assertEqual(waits[:2], [0, 0])
        self.assertTrue(0.35 <= waits[2] <= 0.65, waits)
        # the run of failures logged once, and its end
        self.assertEqual([f["event"] for f in logged], ["upload_failed", "upload_recovered"])
        self.assertEqual(logged[1]["failures"], 3)
        self.assertEqual(uploader.failures, 0)
        self.assertIsNone(self.queue.batch())

    def test_after_a_stall_the_next_batch_is_half_as_large(self):
        uploader = self.uploader(TimeoutError("timed out"), TimeoutError("timed out"), accept(), accept())
        uploader.log = lambda **_: None
        frames = [server_frame(9, [n]) for n in range(8)]
        offset = 100
        for frame in frames:
            uploader.on_packet(1.0, 1, packet(frame, offset))
            offset += len(frame)
        uploader.stop.wait = lambda _delay: uploader.stop.is_set()

        def queued_wait(_delay):
            if len(uploader.server.requests) >= 4:
                uploader.stop.set()
        uploader.queued.wait = queued_wait
        with unittest.mock.patch.object(upload, "MAX_ROWS", 8):
            uploader.run()
        # once one got through, the rest goes whole again
        self.assertEqual([len(r[2]["frames"]) for r in uploader.server.requests], [8, 4, 2, 6])
        for n in range(3):
            self.queue.add("s", n + 1, {"frame": "x" * 10})
        self.assertEqual(len(self.queue.batch(max_rows=2)[2]), 2)
        self.assertEqual(len(self.queue.batch(max_bytes=1)[2]), 1)  # the first row always goes

    def test_each_batch_tells_its_timing_by_the_monotonic_clock(self):
        uploader = self.uploader(accept(), accept())
        self.feed(uploader, (server_frame(9, [1]), False))
        uploader.upload_once()
        timing = uploader.server.requests[0][2]["timing"]
        self.assertEqual(timing["run"], upload.RUN)
        self.assertGreaterEqual(timing["age"], 0)
        self.assertLess(timing["age"], 5)
        self.assertNotIn("stalls", uploader.server.requests[0][2])
        self.assertEqual(uploader.queued_at, {})  # acknowledged: forgotten
        uploader.queue.add("old", 1, {"frame": "x"})  # queued by an earlier run: no age
        uploader.upload_once()
        self.assertNotIn("age", uploader.server.requests[1][2]["timing"])

    def test_smart_batching_coalesces_ordinary_frames_and_flushes_urgent_ones(self):
        policy = lambda body: dict(accept()(body), batch_ms=1500, flush={"client": [99], "server": [42]})
        sent = []
        done = threading.Event()

        def answer(body):
            sent.append((time.monotonic(), body))
            if len(sent) >= 2:
                done.set()
            return policy(body)

        uploader = self.uploader(answer, answer)
        first = server_frame(9, [1])
        self.feed(uploader, (first, False))
        # First row goes immediately and receives the server's batching policy.
        self.assertTrue(uploader.upload_once())
        self.assertEqual(uploader.batch_ms, 1500)
        self.assertEqual(uploader.flush, {"client": {99}, "server": {42}})

        thread = threading.Thread(target=uploader.run, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 5)
        self.addCleanup(uploader.stop.set)

        # Ordinary row waits instead of going immediately.
        second = server_frame(9, [2])
        self.feed(uploader, (second, False), skip=len(first))
        time.sleep(0.15)
        self.assertEqual(len(sent), 1)
        # Urgent row (id 42 in flush.server) flushes both rows at once.
        urgent = server_frame(42, [3])
        started = time.monotonic()
        self.feed(uploader, (urgent, False), skip=len(first) + len(second))
        self.assertTrue(done.wait(1.0))
        self.assertLess(time.monotonic() - started, 0.5)
        self.assertEqual([r["message_id"] for r in sent[1][1]["frames"]], [9, 42])
        self.assertIn("held", sent[1][1]["timing"])
        self.assertGreater(sent[1][1]["timing"]["held"], 0.05)

    def test_urgent_frame_during_inflight_upload_is_not_delayed_by_ordinary_frame(self):
        policy = lambda body: dict(accept()(body), batch_ms=3000, flush={"client": [99], "server": [42]})
        in_flight = threading.Event()
        release = threading.Event()
        urgent_sent = threading.Event()
        sent = []

        def answer(body):
            idx = len(sent)
            sent.append((time.monotonic(), body))
            if idx == 1:
                in_flight.set()
                release.wait(2.0)
            if any(r.get("message_id") == 42 for r in body["frames"]):
                urgent_sent.set()
            return policy(body)

        uploader = self.uploader(answer, answer, answer, answer)
        f1 = server_frame(9, [1])
        self.feed(uploader, (f1, False))
        self.assertTrue(uploader.upload_once())
        self.assertEqual(uploader.batch_ms, 3000)

        thread = threading.Thread(target=uploader.run, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 5)
        self.addCleanup(uploader.stop.set)
        self.addCleanup(release.set)

        # Trigger batch #1 via urgent frame 99; pause it in flight.
        f2 = client_frame(99, [2])
        self.feed(uploader, (f2, True))
        self.assertTrue(in_flight.wait(1.0))

        # While batch #1 is in flight, an urgent frame (42) and a trailing ordinary frame (9) arrive.
        f3 = server_frame(42, [3])
        f4 = server_frame(9, [4])
        started = time.monotonic()
        self.feed(uploader, (f3, False), skip=len(f1))
        self.feed(uploader, (f4, False), skip=len(f1) + len(f3))
        release.set()

        # Previously _batch_reset() wiped _batch_urgent and the trailing ordinary frame held 42 for 3s.
        self.assertTrue(urgent_sent.wait(1.0))
        self.assertLess(time.monotonic() - started, 0.5)

    def test_multi_stream_urgent_frame_bypasses_other_stream_coalescing(self):
        policy = lambda body: dict(accept()(body), batch_ms=3000, flush={"client": [99], "server": [42]})
        sent = []
        urgent_sent = threading.Event()

        def answer(body):
            sent.append((time.monotonic(), body))
            if any(r.get("message_id") == 42 for r in body["frames"]):
                urgent_sent.set()
            return policy(body)

        uploader = self.uploader(answer, answer, answer, answer)
        a1 = server_frame(9, [1])
        b1 = server_frame(9, [2])
        self.feed(uploader, (a1, False), port=50000)
        self.feed(uploader, (b1, False), port=50001)
        self.assertTrue(uploader.upload_once())
        self.assertTrue(uploader.upload_once())
        stream_a, stream_b = [link[0] for link in uploader.links.values()]

        thread = threading.Thread(target=uploader.run, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 5)
        self.addCleanup(uploader.stop.set)

        # Stream A queues an ordinary frame (coalescing for 3s); Stream B then gets an urgent frame.
        a2 = server_frame(9, [3])
        b2 = server_frame(42, [4])
        self.feed(uploader, (a2, False), port=50000, skip=len(a1))
        time.sleep(0.05)
        started = time.monotonic()
        self.feed(uploader, (b2, False), port=50001, skip=len(b1))

        # Stream B's urgent frame must go immediately without waiting for Stream A or batch_ms.
        self.assertTrue(urgent_sent.wait(1.0))
        self.assertLess(time.monotonic() - started, 0.5)
        self.assertEqual(sent[2][1]["stream_id"], stream_b)
        self.assertEqual([r["message_id"] for r in sent[2][1]["frames"]], [42])
        # Stream A's ordinary frame remains coalescing rather than flushed prematurely.
        time.sleep(0.1)
        self.assertEqual(len(sent), 3)
        self.assertNotEqual(sent[2][1]["stream_id"], stream_a)

    def test_waiting_stream_with_urgent_frame_does_not_flush_other_stream_or_spin(self):
        policy = lambda body: dict(accept()(body), batch_ms=3000, flush={"client": [], "server": [42]})
        uploader = self.uploader(refuse(503, retry="stream"), policy)
        a1 = server_frame(9, [1])
        b1 = server_frame(9, [2])
        self.feed(uploader, (a1, False), port=50000)
        self.feed(uploader, (b1, False), port=50001)
        self.assertTrue(uploader.upload_once())  # Stream A -> 503 waiting
        self.assertTrue(uploader.upload_once())  # Stream B -> 200 policy (batch_ms=3000)
        # Stream A gets an urgent frame while held back; Stream B gets an ordinary frame.
        self.feed(uploader, (server_frame(42, [3]), False), port=50000, skip=len(a1))
        self.feed(uploader, (server_frame(9, [4]), False), port=50001, skip=len(b1))
        self.assertFalse(uploader.upload_once(respect_batch=True))
        self.assertGreater(uploader._batch_wait(), 1.0)

    def test_the_interruption_goes_with_the_batch_that_gets_through(self):
        uploader = self.uploader(TimeoutError("timed out"), ConnectTimeout("x"), accept(), accept())
        uploader.log = lambda **_: None
        self.feed(uploader, (server_frame(9, [1]), False))
        sent = []
        uploader.stop.wait = lambda _delay: uploader.stop.is_set()

        def queued_wait(_delay):
            if len(uploader.server.requests) >= 3:
                uploader.stop.set()
        uploader.queued.wait = queued_wait
        uploader.run()
        stalls = uploader.server.requests[2][2]["stalls"]
        self.assertEqual([(s["failures"], s["unanswered"], s["ago"]) for s in stalls], [(1, 1, 0.0)])
        self.assertEqual(uploader.stalls, [])  # told
        self.feed(uploader, (server_frame(9, [2]), False), skip=len(server_frame(9, [1])))
        uploader.upload_once()
        self.assertNotIn("stalls", uploader.server.requests[3][2])

    def test_an_unanswered_handshake_is_tried_again_at_once_without_raising_the_limit(self):
        from stzb_warroom.api import ConnectTimeout
        uploader = self.uploader(ConnectTimeout("x"), ConnectTimeout("x"), accept())
        limits, waits, logged = [], [], []
        json_call = uploader.server.json
        uploader.server.json = lambda *a, timeout=45, **k: limits.append(timeout) or json_call(*a, **k)
        uploader.log = lambda **fields: logged.append(fields)
        self.feed(uploader, (server_frame(9, [1]), False))
        uploader.stop.wait = lambda delay: waits.append(delay) or uploader.stop.is_set()
        uploader.queued.wait = lambda _delay: uploader.stop.set()
        uploader.run()
        self.assertEqual(limits, [4, 4, 4])
        self.assertEqual(waits, [0.1])  # only the pause after the batch went
        self.assertEqual([f["event"] for f in logged], ["upload_failed", "upload_recovered"])
        self.assertEqual(logged[1]["unanswered"], 2)

    def test_sustained_unanswered_handshakes_back_off(self):
        from stzb_warroom.api import ConnectTimeout
        uploader = self.uploader(
            ConnectTimeout("x"), ConnectTimeout("x"), ConnectTimeout("x"), ConnectTimeout("x"), accept()
        )
        waits = []
        uploader.log = lambda **_: None
        self.feed(uploader, (server_frame(9, [1]), False))
        uploader.stop.wait = lambda delay: waits.append(delay) or uploader.stop.is_set()
        uploader.queued.wait = lambda _delay: uploader.stop.set()
        uploader.run()
        # First two ConnectTimeouts retry immediately; 3rd (~1s) and 4th (~2s) back off with jitter,
        # followed by the normal 0.1s post-batch pause.
        self.assertEqual(len(waits), 3)
        self.assertTrue(0.7 <= waits[0] <= 1.3, waits)
        self.assertTrue(1.5 <= waits[1] <= 2.5, waits)
        self.assertEqual(waits[2], 0.1)

    def test_sustained_timeouts_and_mixed_errors_back_off(self):
        from stzb_warroom.api import ConnectTimeout
        uploader = self.uploader(
            TimeoutError("timed out"), TimeoutError("timed out"),
            TimeoutError("timed out"), TimeoutError("timed out"),
            TimeoutError("timed out"), TimeoutError("timed out"),
            ConnectTimeout("x"), TimeoutError("timed out"),
            accept(),
        )
        waits = []
        uploader.log = lambda **_: None
        self.feed(uploader, (server_frame(9, [1]), False))
        uploader.stop.wait = lambda delay: waits.append(delay) or uploader.stop.is_set()
        uploader.queued.wait = lambda _delay: uploader.stop.set()
        uploader.run()
        # Failures 1-2: 0s; 3-6: ~0.5, ~1, ~2, ~4s; 7 (ConnectTimeout, streak=7): ~15s;
        # 8 (TimeoutError, streak=8): ~15s; followed by 0.1s post-batch pause.
        self.assertEqual(len(waits), 9, waits)
        self.assertEqual(waits[:2], [0, 0])
        self.assertTrue(0.35 <= waits[2] <= 0.65, waits)
        self.assertTrue(0.75 <= waits[3] <= 1.25, waits)
        self.assertTrue(1.5 <= waits[4] <= 2.5, waits)
        self.assertTrue(3.0 <= waits[5] <= 5.0, waits)
        self.assertTrue(11.5 <= waits[6] <= 18.5, waits)
        self.assertTrue(11.5 <= waits[7] <= 18.5, waits)
        self.assertEqual(waits[8], 0.1)

    def test_a_connection_handshake_has_its_own_short_limit(self):
        import socket
        from stzb_warroom.api import Connection, ConnectTimeout, Server
        server = Server("https://example.test")
        conn = Connection(server)._open(30)
        self.assertEqual((conn.connect_timeout, conn.timeout), (Connection.CONNECT, 30))
        real = socket.create_connection
        socket.create_connection = lambda *_a, **_k: (_ for _ in ()).throw(TimeoutError("timed out"))
        try:
            with self.assertRaises(ConnectTimeout):
                conn.connect()
        finally:
            socket.create_connection = real

    def test_a_stream_held_back_waits_alone_while_the_others_go_on(self):
        uploader = self.uploader(refuse(503, retry="stream"), accept(role=8), accept(role=7))
        self.feed(uploader, (server_frame(9, [1]), False), port=50000)
        self.feed(uploader, (server_frame(9, [2]), False), port=50001)
        waiting, other = [link[0] for link in uploader.links.values()]
        self.assertTrue(uploader.upload_once())  # the oldest stream: its token awaits approval
        self.assertTrue(uploader.upload_once())
        self.assertEqual(uploader.server.requests[1][2]["stream_id"], other)
        self.assertFalse(uploader.upload_once())  # only the held-back stream is left, not yet due
        uploader.approved.set()
        self.assertTrue(uploader.upload_once())
        self.assertEqual(uploader.server.requests[2][2]["stream_id"], waiting)
        self.assertIsNone(self.queue.batch())
        self.assertEqual(uploader.waiting, {})

    def test_a_whole_service_outage_still_waits_for_everything(self):
        uploader = self.uploader(refuse(503))
        self.feed(uploader, (server_frame(9, [1]), False))
        with self.assertRaises(HTTPError):
            uploader.upload_once()
        self.assertEqual(uploader.waiting, {})

    def test_the_queue_is_kept_only_for_its_server_and_tokens(self):
        self.queue.bind("https://a.test", ["t1"])
        self.queue.add("s", 1, {"frame": "x"})
        self.queue.add_reports(7, "s", 2, 1.0, "personal", [report(5)], id_key="item_id")
        self.assertEqual(self.queue.bind("https://a.test", ["t1", "t2"]), 0)  # a token added
        self.assertEqual(self.queue.pending(), 1)  # battle reports waiting, not rows
        self.assertEqual(self.queue.bind("https://a.test", ["t2"]), 2)  # t1 taken out
        self.assertIsNone(self.queue.batch())
        self.assertEqual(self.queue.add_reports(7, "s2", 1, 1.0, "personal", [report(5)], id_key="item_id"), 1)  # sent again
        self.assertEqual(self.queue.bind("https://b.test", ["t2"]), 1)  # another server
        self.assertEqual(self.queue.pending(), 0)

    def test_the_server_drop_list_is_applied(self):
        uploader = self.uploader(accept(drop={"client": [], "server": [9]}))
        self.feed(uploader, (server_frame(9, [1]), False))
        uploader.upload_once()
        uploader.on_packet(1.0, 1, packet(server_frame(9, [2]), 100 + len(server_frame(9, [1]))))
        self.assertIsNone(self.queue.batch())

    def test_the_games_time_sync_sets_the_clock_even_when_dropped(self):
        # 2026-11-11 players: countdowns not right on a computer whose clock is off.
        self.queue.set_extract(SAMPLE_EXTRACT)
        uploader = self.uploader(accept(drop={"client": [], "server": [0x201]}))
        offsets = []
        uploader.on_clock = offsets.append
        uploader.on_packet(1000.25, 1, packet(server_frame(0x201, [1794406887751]), 100))
        uploader.on_packet(1001.0, 1, packet(server_frame(0x201, ["x"]), 100 + len(server_frame(0x201, [1794406887751]))))
        self.assertEqual(len(offsets), 1)
        self.assertAlmostEqual(offsets[0], 1794406887.751 - 1000.25, places=3)

    def test_report_lists_the_server_wants_whole_go_as_frames_too(self):
        self.queue.set_extract(SAMPLE_EXTRACT)
        uploader = self.uploader(lambda body: dict(accept()(body), whole=[0x101]))
        self.feed(uploader, (server_frame(9, [1]), False))
        uploader.upload_once()
        first = server_frame(0x101, [report(5)])
        self.feed(uploader, (first, False), skip=len(server_frame(9, [1])))
        rows = self.queue.batch()[2]
        self.assertEqual([("frame" in row, "reports" in row) for row in rows], [(True, False), (False, True)])
        self.assertEqual(base64.b64decode(rows[0]["frame"]), first)

    def test_battle_reports_are_found_anywhere_in_a_list(self):
        self.assertEqual(
            [r["item_id"] for r in battle_reports([0, {"x": [report(5)]}, {"item_id": 1}], id_key="item_id", required_keys=("side_a", "side_b"))],
            [5],
        )
        self.assertEqual(battle_reports([report(5)]), [])

    def test_full_queue_does_not_remember_reports_that_were_not_saved(self):
        self.queue.add("other", 1, {"frame": "occupied"})
        with unittest.mock.patch("stzb_warroom.upload.MAX_QUEUED", 1):
            self.assertEqual(self.queue.add_reports(7, "stream", 1, 1.0, "personal", [report(5)], id_key="item_id"), 0)
        self.queue.drop("other")
        self.assertEqual(self.queue.add_reports(7, "stream", 1, 1.0, "personal", [report(5)], id_key="item_id"), 1)
        self.assertEqual(self.queue.batch()[2][0]["reports"], [report(5)])
        self.assertEqual(self.queue.add_reports(7, "stream", 2, 2.0, "personal", [report(5)], id_key="item_id"), 0)

    def test_report_groups_are_queued_together_or_retried_together(self):
        self.queue.add_reports(7, "stream", 1, 1.0, "alliance", [report(5)], id_key="item_id")
        self.queue.acknowledge("stream", 1)
        with unittest.mock.patch("stzb_warroom.upload.MAX_QUEUED", 1):
            self.assertEqual(self.queue.add_reports(7, "stream", 2, 2.0, "personal",
                                                     [report(5, hp=1), report(6)], id_key="item_id"), 0)
        self.assertEqual(self.queue.add_reports(7, "stream", 2, 2.0, "personal",
                                                 [report(5, hp=1), report(6)], id_key="item_id"), 2)
        self.assertEqual([r["channel"] for r in self.queue.batch()[2]], ["alliance", "personal"])

    def test_failed_report_insert_rolls_back_deduplication(self):
        self.queue.add("stream", 1, {"frame": "occupied"})
        with self.assertRaises(sqlite3.IntegrityError):
            self.queue.add_reports(7, "stream", 1, 1.0, "personal", [report(5)], id_key="item_id")
        self.queue.acknowledge("stream", 1)
        self.assertEqual(self.queue.add_reports(7, "stream", 2, 2.0, "personal", [report(5)], id_key="item_id"), 1)

    def test_full_queue_logs_without_holding_database_lock(self):
        def log(*args, **kwargs):
            acquired = self.queue.lock.acquire(blocking=False)
            if acquired:
                self.queue.lock.release()
            self.assertTrue(acquired, "logging under the queue lock can deadlock the window")
        with unittest.mock.patch("stzb_warroom.upload.MAX_QUEUED", 0), \
                unittest.mock.patch("builtins.print", side_effect=log) as printed:
            self.assertFalse(self.queue.add("stream", 1, {}))
            self.queue.full_logged = 0
            self.assertEqual(self.queue.add_reports(7, "stream", 1, 1.0, "personal", [report(5)], id_key="item_id"), 0)
            self.assertEqual(printed.call_count, 2)


class KeptConnectionTests(unittest.TestCase):
    """api.Connection against a real local HTTP/1.1 server."""

    def setUp(self):
        import http.server
        seen = self.seen = []  # (client port, path) of every request
        self.close_next = []  # paths whose answer closes the connection
        test = self

        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *_args):
                pass

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                data = json.loads(self.rfile.read(length) or b"{}")
                seen.append((self.client_address[1], self.path, self.headers.get("User-Agent")))
                code = data.get("status", 200)
                reply = json.dumps({"got": data, **({"error": "x"} if code != 200 else {})}).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(reply)))
                if self.path in test.close_next:
                    self.send_header("Connection", "close")
                    self.close_connection = True
                self.end_headers()
                self.wfile.write(reply)

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        self.server = api.Server(f"http://127.0.0.1:{self.httpd.server_address[1]}")
        self.conn = self.server.connection()
        self.addCleanup(self.conn.close)

    def test_requests_share_one_connection(self):
        for index in range(3):
            self.assertEqual(self.conn.json("/a", ["t1", "t2"], {"n": index}, compress=False)["got"], {"n": index})
        self.assertEqual(len({port for port, _path, _agent in self.seen}), 1)
        self.assertTrue(self.seen[0][2].startswith("stzb-warroom/"))  # the client's headers go along

    def test_a_connection_the_server_closed_or_left_idle_is_opened_again(self):
        self.close_next.append("/bye")
        self.conn.json("/bye", "t", {})
        self.conn.json("/a", "t", {})
        self.conn.json("/b", "t", {})
        self.conn.used_at -= api.Connection.IDLE + 1  # idle too long: not trusted
        self.conn.json("/c", "t", {})
        ports = [port for port, _path, _agent in self.seen]
        self.assertNotEqual(ports[0], ports[1])
        self.assertEqual(ports[1], ports[2])
        self.assertNotEqual(ports[2], ports[3])

    def test_a_connection_dropped_between_requests_is_retried_once_on_a_new_one(self):
        self.conn.json("/a", "t", {})
        self.conn.conn.sock.shutdown(2)  # gone without the client knowing, as after a silent close
        self.assertEqual(self.conn.json("/b", "t", {"n": 1})["got"], {"n": 1})
        self.assertEqual([path for _port, path, _agent in self.seen], ["/a", "/b"])

    def test_errors_are_http_errors_with_their_reply_and_426_tells_the_app(self):
        told = []
        self.server.outdated = lambda: told.append(True)
        with self.assertRaises(HTTPError) as caught:
            self.conn.json("/a", "t", {"status": 503})
        self.assertEqual(caught.exception.code, 503)
        self.assertEqual(json.loads(caught.exception.read())["error"], "x")
        with self.assertRaises(HTTPError):
            self.conn.json("/a", "t", {"status": 426})
        self.assertEqual(told, [True])
        self.assertEqual(self.conn.json("/a", "t", {})["got"], {})  # still usable after an error answer
        self.assertEqual(len({port for port, _path, _agent in self.seen}), 1)

    def test_an_unreachable_server_is_an_os_error(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        with self.assertRaises(OSError):
            self.conn.json("/a", "t", {}, timeout=2)

    def test_the_upload_uses_it_and_opens_it_again_after_the_network_changed(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        queue = Queue(Path(folder.name) / "queue.sqlite")
        self.addCleanup(queue.close)
        uploader = Uploader(queue, self.server, ["t"], log=lambda **_: None)
        calls = []
        uploader.http = type("Spy", (), {"json": lambda _self, *a, **k: calls.append("json") or accept()(a[2]),
                                         "close": lambda _self: calls.append("close")})()
        uploader.on_packet(1.0, 1, packet(server_frame(9, [1]), 100))
        uploader.upload_once()
        uploader.network_moved()
        uploader.on_packet(2.0, 1, packet(server_frame(9, [2]), 100 + len(server_frame(9, [1]))))
        uploader.upload_once()
        self.assertEqual(calls, ["json", "close", "json"])


class NotifyTests(unittest.TestCase):
    def test_non_object_cursor_file_is_recovered(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "cursor.json"
            for data in ("null", "[]", "42"):
                path.write_text(data)
                follower = Follower(None, "t", path)
                self.assertIsNone(follower.after)
                self.assertIsNone(follower.epoch)

    def test_render_tags_colours_and_strips_control_characters(self):
        text = render({"time": 1790000000, "tag": "敌袭", "level": "alarm", "title": "x\033[2J",
                       "body": "a\n\nb", "role": 7}, color=False)
        self.assertEqual(text, "\a" + "22:13:20 [敌袭] x[2J\n         a\n         b")

    def test_a_hidden_notice_is_not_printed(self):
        # a recall (2026-10-16 user): only the window uses the armies it names
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        follower = Follower(None, "t", Path(folder.name) / "c.json")
        with unittest.mock.patch("builtins.print") as printed:
            follower.print({"title": "撤回", "level": "info", "hidden": True})
            self.assertFalse(printed.called)
            follower.print({"title": "敌袭", "level": "info"})
            self.assertTrue(printed.called)

    def test_truncated_json_uses_the_normal_connection_error_path(self):
        server = unittest.mock.Mock()
        response = unittest.mock.MagicMock()
        response.__enter__.return_value.read.side_effect = IncompleteRead(b"partial")
        server.open.return_value = response
        with self.assertRaises(ConnectionError):
            api.Server.json(server, "/sample", "t")
        response.__exit__.assert_called_once()

    def test_invalid_notice_id_is_not_displayed_or_saved(self):
        with tempfile.TemporaryDirectory() as folder:
            server = unittest.mock.Mock()
            server.json.return_value = {"event_epoch": "e", "next_id": 10}
            path = Path(folder) / "c.json"
            shown = []
            follower = Follower(server, "t", path, show=shown.append)
            for prefix in (b"", b"id: invalid\n"):
                server.open.return_value = io.BytesIO(prefix + b"event: notify\ndata: {}\n\n")
                with self.assertRaises(ValueError):
                    follower.follow_once(threading.Event())
                self.assertEqual(json.loads(path.read_text())["after"], 10)
            self.assertEqual(shown, [])

    def test_cut_stream_reconnects_from_last_complete_notice(self):
        class Broken(io.BytesIO):
            def __iter__(self):
                yield from self.readlines()
                raise IncompleteRead(b"partial")

        stop = threading.Event()
        stop.wait = lambda delay: stop.is_set()
        server = unittest.mock.Mock()
        server.json.return_value = {"event_epoch": "e", "next_id": 10}
        server.open.side_effect = [
            Broken(b'id: 11\nevent: notify\ndata: {"title":"one"}\n\nid: 12\nevent: notify\n'),
            io.BytesIO(b'id: 12\nevent: notify\ndata: {"title":"two"}\n\n')]
        shown = []

        def show(data):
            shown.append(data["title"])
            if len(shown) == 2:
                stop.set()

        with tempfile.TemporaryDirectory() as folder:
            follower = Follower(server, "t", Path(folder) / "c.json", show=show, warn=lambda _: None)
            follower.follow(stop)
            self.assertIn("after=11", server.open.call_args.args[0])
            self.assertEqual((shown, follower.after), (["one", "two"], 12))

    def test_follower_prints_notifications_and_keeps_its_cursor(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        lines = [b"event: ready\n", b'data: {"event_epoch": "e"}\n', b"\n",
                 b"id: 12\n", b"event: notify\n", b'data: {"title": "t", "level": "info", "tag": "x"}\n', b"\n"]

        class Server:
            origin = "o"

            def json(self, path, token):
                return {"event_epoch": "e", "next_id": 10}

            def open(self, path, token, timeout):
                self.path = path
                return io.BytesIO(b"".join(lines))

        server = Server()
        follower = Follower(server, "t", Path(folder.name) / "c.json", False)
        follower.follow_once(threading.Event())
        self.assertIn("notify=1", server.path)
        self.assertEqual(json.loads((Path(folder.name) / "c.json").read_text()), {"epoch": "e", "after": 12})

    def test_a_stream_ended_at_once_is_opened_again_less_often_and_at_random(self):
        from stzb_warroom import notify
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        stop, waits = threading.Event(), []

        def wait(delay):
            waits.append(delay)
            if len(waits) >= 6:
                stop.set()
            return stop.is_set()
        stop.wait = wait

        class Server:
            def json(self, path, token):
                return {"event_epoch": "e", "next_id": 10}

            def open(self, path, token, timeout):
                return io.BytesIO(b'event: ready\ndata: {"event_epoch": "e"}\n\n')  # and ends at once

        with unittest.mock.patch.object(notify.random, "uniform", side_effect=lambda a, b: b):
            Follower(Server(), "t", Path(folder.name) / "c.json", warn=lambda _text: None).follow(stop)
        self.assertEqual(waits, [1.5, 3.0, 6.0, 12.0, 15.0, 15.0])  # 1, 2, 4, 8, 10, 10 at most half more
        for _ in range(100):
            self.assertTrue(0.25 <= notify.jittered(0.5) <= 0.75)

    def test_follower_says_when_notifications_resume(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        stop = threading.Event()
        stop.wait = lambda _delay: stop.is_set()
        opened = [refuse(403), refuse(403), b'event: ready\ndata: {"event_epoch": "e"}\n\n', refuse(403)]

        class Server:
            def json(self, path, token):
                return {"event_epoch": "e", "next_id": 10}

            def open(self, path, token, timeout):
                value = opened.pop(0)
                if not opened:
                    stop.set()
                if isinstance(value, Exception):
                    raise value
                return io.BytesIO(value)

        warned = []
        Follower(Server(), "t", Path(folder.name) / "c.json", warn=warned.append).follow(stop)
        self.assertEqual(warned, ["notifications unavailable: HTTP 403", "notifications resumed",
                                  "notifications unavailable: HTTP 403"])

    def test_follower_asks_nothing_until_the_role_is_approved(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        stop, asked, checks = threading.Event(), [], []
        stop.wait = lambda _delay: stop.is_set()

        class Server:
            def json(self, path, token):
                asked.append(path)
                stop.set()
                raise refuse(403)

        def ready():
            checks.append(1)
            return len(checks) > 2
        Follower(Server(), "t", Path(folder.name) / "c.json", warn=lambda _text: None, ready=ready).follow(stop)
        self.assertEqual((len(checks), asked), (3, ["/v1/state/events?after=latest"]))

    def test_follower_resets_bad_cursor_once_on_http_400(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        cursor_path = Path(folder.name) / "c.json"
        cursor_path.write_text(json.dumps({"epoch": "bad-epoch", "after": 99}))
        stop = threading.Event()
        stop.wait = lambda _delay: stop.is_set()
        opened_paths = []

        class Server:
            def json(self, path, token):
                return {"event_epoch": "0123456789abcdef0123456789abcdef", "next_id": 5}

            def open(self, path, token, timeout):
                opened_paths.append(path)
                if "bad-epoch" in path:
                    raise refuse(400)
                stop.set()
                return io.BytesIO(b'event: ready\ndata: {"event_epoch": "0123456789abcdef0123456789abcdef"}\n\n')

        warned = []
        Follower(Server(), "t", cursor_path, warn=warned.append).follow(stop)
        self.assertEqual(len(opened_paths), 2)
        self.assertIn("epoch=bad-epoch", opened_paths[0])
        self.assertIn("after=5", opened_paths[1])
        self.assertIn("epoch=0123456789abcdef0123456789abcdef", opened_paths[1])
        self.assertEqual(warned, [])

    def test_count_pppoe_falls_back_when_devnull_cannot_open(self):
        real_open = open

        def failing_open(file, *args, **kwargs):
            if file == os.devnull:
                raise FileNotFoundError(2, "No such file or directory", "nul")
            return real_open(file, *args, **kwargs)

        fake_res = unittest.mock.Mock(stderr=b"Packets captured: 42\n")
        with unittest.mock.patch("builtins.open", side_effect=failing_open), \
             unittest.mock.patch.object(capturemod.subprocess, "run", return_value=fake_res) as run_mock:
            self.assertEqual(capturemod.count_pppoe("dumpcap.exe", "eth0", seconds=1), 42)
        self.assertNotEqual(run_mock.call_args.kwargs.get("stdout"), capturemod.subprocess.DEVNULL)

    def test_each_role_the_server_lists_is_followed_on_its_own_cursor(self):
        # 2026-11-14: one token on two servers at once; the server lists the roles it plays now.
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        state = Path(folder.name)
        key = hashlib.sha256(b"t").hexdigest()[:8]
        (state / f"notify-{key}.json").write_text(json.dumps({"epoch": "old", "after": 40}))
        opened, closed = [], []

        class Stream:  # open, with a keepalive now and then, until its follower stops
            def __init__(self, path):
                self.path = path

            def __iter__(self):
                yield from (b"event: ready\n", b'data: {"event_epoch": "e"}\n', b"\n")
                while True:
                    time.sleep(0.005)
                    yield b": keepalive\n"

            def __enter__(self):
                return self

            def __exit__(self, *_):
                closed.append(self.path)
                return False

        class Server:
            def json(self, path, token):
                return {"event_epoch": "e", "next_id": 10}

            def open(self, path, token, timeout):
                opened.append(path)
                return Stream(path)

        def wait_for(check):
            deadline = time.monotonic() + 3
            while not check() and time.monotonic() < deadline:
                time.sleep(0.01)

        listed, stop = [UNKNOWN], threading.Event()
        runner = threading.Thread(target=follow_roles, args=(Server(), "t", state, stop, lambda _t: listed[0],
                                                             None, {"warn": lambda _t: None}, 0.01))
        runner.start()
        time.sleep(0.1)
        self.assertEqual(opened, [])  # the roles not known yet: nothing asked
        listed[0] = [7, 9]
        wait_for(lambda: len(opened) >= 2)
        self.assertCountEqual([p.rsplit("role=", 1)[1] for p in opened], ["7", "9"])
        # the current role goes on from the cursor kept before (the server resets it if it was another role's)
        self.assertIn("after=40", next(p for p in opened if p.endswith("role=7")))
        self.assertIn("after=10", next(p for p in opened if p.endswith("role=9")))
        listed[0] = [7]  # 9 no longer played: its stream stops, 7's goes on
        wait_for(lambda: closed)
        self.assertEqual([p.rsplit("role=", 1)[1] for p in closed], ["9"])
        stop.set()
        runner.join(3)
        self.assertFalse(runner.is_alive())
        wait_for(lambda: len(closed) == 2)
        self.assertEqual(len(closed), 2)
        self.assertEqual(json.loads((state / f"notify-{key}-9.json").read_text()), {"epoch": "e", "after": 10})

    def test_a_server_listing_no_roles_is_followed_as_before(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        stop = threading.Event()
        opened = []

        class Server:
            def json(self, path, token):
                opened.append(path)
                return {"event_epoch": "e", "next_id": 10}

            def open(self, path, token, timeout):
                opened.append(path)
                raise refuse(401)
        follow_roles(Server(), "t", Path(folder.name), stop, lambda _t: None, None,
                     {"warn": lambda _t: None}, 0.01)  # returns: the token was refused
        self.assertEqual(opened, ["/v1/state/events?after=latest", "/v1/state/stream?after=10&notify=1&epoch=e"])

    def test_a_role_stream_refused_stops_until_the_role_is_listed_anew(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        stop = threading.Event()
        opened, rounds = [], []
        listed = [9]

        class Server:
            def json(self, path, token):
                opened.append(path)
                raise refuse(403)

        def roles(_token):
            rounds.append(1)
            if len(rounds) == 20:
                listed.clear()  # dropped from the list, then back
            if len(rounds) == 40:
                listed.append(9)
            if len(rounds) == 60:
                stop.set()
            return list(listed)
        follow_roles(Server(), "t", Path(folder.name), stop, roles, None, {"warn": lambda _t: None}, 0.001)
        self.assertEqual(opened, ["/v1/state/events?after=latest&role=9"] * 2)

    def test_prompts_are_shown_and_answered(self):
        stop = threading.Event()
        server = FakeServer([{"id": "p1", "text": "扫码\033[2J", "ask": "验证码："}, {"ok": True},
                             lambda _body: stop.set() or {"id": "p1", "text": "扫码"}])
        shown = []
        stop.wait = lambda _delay: stop.is_set()
        follow_prompts(server, "t", stop, show=lambda text, ask: shown.append((text, ask)) or " 1234 ")
        self.assertEqual(shown, [("扫码[2J", "验证码：")])
        self.assertEqual(server.requests[1], ("/v1/client/prompt", "t", {"id": "p1", "answer": "1234"}))

    def test_an_unanswered_prompt_sends_nothing(self):
        stop = threading.Event()
        server = FakeServer([lambda _body: stop.set() or {"id": "p1", "text": "x", "ask": "y"}])
        follow_prompts(server, "t", stop, show=lambda text, ask: None)
        self.assertEqual(len(server.requests), 1)

    def test_only_a_prompt_that_asks_is_polled_fast(self):
        stop = threading.Event()
        server = FakeServer([{"id": "p1", "text": "扫码", "ask": "验证码："}, {"ok": True},
                             {"id": "sync-0", "text": "同盟战报已同步 45/2000 场", "ask": None},
                             lambda _body: stop.set() or {"id": None}])
        waits = []
        stop.wait = lambda delay: waits.append(delay) or stop.is_set()
        follow_prompts(server, "t", stop, show=lambda text, ask: "1234" if ask else None)
        self.assertEqual(waits, [2, PROMPT_EVERY, PROMPT_EVERY])

    def test_first_subscription_can_catch_up_but_reset_cannot_replay(self):
        with tempfile.TemporaryDirectory() as folder:
            paths, shown, states = [], [], []
            class Server:
                def json(self, path, token):
                    return {"event_epoch": "epoch", "next_id": 8, "recent_after": 7}
                def open(self, path, token, timeout):
                    paths.append(path)
                    return io.BytesIO(b'event: ready\ndata: {"event_epoch":"epoch"}\n\n'
                                      b'event: notify\nid: 8\ndata: {"title":"test"}\n\n')
            f = Follower(Server(), "t", Path(folder)/"cursor", role=7, show=shown.append,
                         on_stream=lambda _, role, ready: states.append((role, ready)))
            f.follow_once(threading.Event())
            self.assertEqual(states, [(7, True)])
            self.assertEqual(shown, [{"title":"test"}])
            self.assertIn("after=7", paths[0])
            f.after = f.epoch = None
            f.follow_once(threading.Event())
            self.assertIn("after=8", paths[1])

    def test_sse_refresh_event_invokes_callback(self):
        with tempfile.TemporaryDirectory() as tmp:
            stop = threading.Event()
            stream = io.BytesIO(
                b'event: ready\ndata: {"event_epoch": "e1"}\n\n'
                b'event: refresh\ndata: {"scope": "prefs"}\n\n'
            )

            class StreamServer:
                def json(self, path, token):
                    return {"event_epoch": "e1", "next_id": 1}

                def open(self, path, token, timeout=25):
                    return stream

            scopes = []
            recs = []
            follower = Follower(StreamServer(), "t", Path(tmp) / "c.json",
                                on_refresh=scopes.append, on_recommend=recs.append)
            follower.follow_once(stop)
            self.assertEqual(scopes, ["prefs"])
            self.assertEqual(recs, [])

            stream2 = io.BytesIO(
                b'event: ready\ndata: {"event_epoch": "e1"}\n\n'
                b'event: refresh\ndata: {"scope": "recommend", "role": 7, "reports": 2000, "unlocked": 5}\n\n'
            )

            class RecStreamServer(StreamServer):
                def open(self, path, token, timeout=25):
                    return stream2

            follower2 = Follower(RecStreamServer(), "t", Path(tmp) / "c2.json",
                                 on_refresh=scopes.append, on_recommend=recs.append)
            follower2.follow_once(stop)
            self.assertEqual(scopes, ["prefs", "recommend"])
            self.assertEqual(len(recs), 1)
            self.assertEqual(recs[0]["reports"], 2000)
            self.assertEqual(recs[0]["unlocked"], 5)

    def test_prompt_wake_interrupts_steady_wait(self):
        stop = threading.Event()
        wake = threading.Event()
        calls = []

        def reply(_body):
            calls.append(time.monotonic())
            if len(calls) == 1:
                threading.Timer(0.05, wake.set).start()
                return {"id": None}
            stop.set()
            return {"id": None}

        server = FakeServer([reply, reply])
        t0 = time.monotonic()
        follow_prompts(server, "t", stop, show=lambda *_a: None, wake=wake)
        self.assertEqual(len(calls), 2)
        self.assertLess(time.monotonic() - t0, 2.0)

    def test_a_prompt_the_server_drops_is_taken_down(self):
        for gone in ({"id": None, "text": None, "ask": None}, refuse(403)):
            with self.subTest(gone=gone):
                stop = threading.Event()
                server = FakeServer([{"id": "p1", "text": "x", "ask": None}, gone,
                                     lambda _body: stop.set() or {"id": None}])
                stop.wait = lambda _delay: stop.is_set()
                shown = []
                follow_prompts(server, "t", stop, show=lambda text, ask: shown.append(text))
                self.assertEqual(shown, ["x", None])

class FollowTests(unittest.TestCase):
    """The computer moves to another network: the capture moves with it."""

    def capture(self, route=("eth0", "10.0.0.1")):
        capture = Capture(lambda *_: None, dumpcap="dumpcap")
        capture.route, capture.interface, capture.hosts = route, route[0], [route[1]]
        capture.route_checked = time.monotonic() - capturemod.ROUTE_EVERY
        capture.ran = []

        def run(settle=0):
            capture.ran.append((capture.interface, list(capture.hosts)))
            if capture.interface in getattr(capture, "broken", ()):
                raise RuntimeError("dumpcap did not start capturing")
        capture._run = run
        capture.close = unittest.mock.Mock()
        return capture

    def follow(self, capture, route):
        with unittest.mock.patch.object(capturemod, "default_interface", **route):
            capture.follow()

    def test_a_new_route_restarts_dumpcap_on_its_adapter(self):
        capture = self.capture()
        with unittest.mock.patch.object(capturemod, "default_interface", return_value=("wlan0", "192.168.1.5")):
            self.assertTrue(capture.follow())
        capture.close.assert_called_once()
        self.assertEqual(capture.ran, [("wlan0", ["192.168.1.5"])])
        self.assertEqual(capture.route, ("wlan0", "192.168.1.5"))

    def test_a_game_lost_after_the_network_changed_is_told_for_a_while(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        queue = Queue(Path(folder.name) / "q.sqlite")
        self.addCleanup(queue.close)
        uploader = Uploader(queue, FakeServer([]), ["t"], log=lambda **_: None)
        now = time.monotonic()

        uploader.network_moved()  # started just now, nothing captured yet: no game was seen
        self.assertIsNone(uploader.moved_at)
        uploader.heard, uploader.heard_at = True, now - 1000
        uploader.network_moved()  # the game had long gone quiet
        self.assertIsNone(uploader.moved_at)

        uploader.heard_at = now - 10
        uploader.network_moved()
        for since, lost in ((5, False), (120, True), (2000, False)):  # too soon, told, given up
            uploader.moved_at = now - since
            uploader.heard_at = uploader.moved_at - 10
            self.assertEqual(uploader.lost_after_move(), lost, since)
        uploader.moved_at = now - 120
        uploader.heard_at = now - 5  # captured again on the new network
        self.assertFalse(uploader.lost_after_move())

    def test_the_same_route_changes_nothing_and_is_not_looked_at_every_second(self):
        capture = self.capture()
        self.follow(capture, {"return_value": ("eth0", "10.0.0.1")})
        self.assertEqual(capture.ran, [])
        with unittest.mock.patch.object(capturemod, "default_interface") as look:
            capture.follow()
        look.assert_not_called()

    def test_no_route_for_now_keeps_the_capture(self):
        capture = self.capture()
        self.follow(capture, {"side_effect": OSError("network unreachable")})
        capture.close.assert_not_called()
        self.assertEqual(capture.route, ("eth0", "10.0.0.1"))

    def test_an_adapter_dumpcap_cannot_use_goes_back_and_is_not_tried_again(self):
        capture = self.capture()
        capture.broken = ("tun0",)
        self.follow(capture, {"return_value": ("tun0", "172.16.0.2")})
        self.assertEqual(capture.ran, [("tun0", ["172.16.0.2"]), ("eth0", ["10.0.0.1"])])
        self.assertEqual(capture.interface, "eth0")
        capture.route_checked -= capturemod.ROUTE_EVERY
        self.follow(capture, {"return_value": ("tun0", "172.16.0.2")})
        self.assertEqual(len(capture.ran), 2)

    def test_an_adapter_asked_for_by_name_stays(self):
        capture = Capture(lambda *_: None, interface="eth0", dumpcap="dumpcap")
        capture.route_checked = time.monotonic() - capturemod.ROUTE_EVERY
        with unittest.mock.patch.object(capturemod, "default_interface") as look:
            capture.follow()
        look.assert_not_called()


class DialUpTests(unittest.TestCase):
    """A computer dialing its own broadband: Npcap cannot open that connection, the network card shows it in PPPoE."""

    ROUTE = (r"\\Device\\NPF_{AAAA}", "100.64.0.7")
    CARDS = [r"\\Device\\NPF_{BBBB}", r"\\Device\\NPF_{CCCC}"]

    def capture(self, opens):
        """`opens(interface, pppoe)` says whether dumpcap keeps running on that choice."""
        capture = Capture(lambda *_: None, dumpcap="dumpcap")
        capture.ran = []

        def run(timeout=15, settle=0):
            capture.ran.append((capture.interface, capture.pppoe))
            if not opens(capture.interface, capture.pppoe):
                raise RuntimeError("dumpcap stopped: Error opening adapter")
        capture._run = run
        return capture

    def test_the_route_is_used_when_it_can_be_captured_on(self):
        capture = self.capture(lambda *_: True)
        with unittest.mock.patch.object(capturemod, "network_cards") as cards:
            capture._open(self.ROUTE)
        cards.assert_not_called()
        self.assertEqual(capture.ran, [(self.ROUTE[0], False)])
        self.assertEqual(capture.hosts, ["100.64.0.7"])

    def test_a_dial_up_connection_is_read_on_every_network_card(self):
        capture = self.capture(lambda _interface, pppoe: pppoe)
        with unittest.mock.patch.object(capturemod, "network_cards", return_value=self.CARDS):
            capture._open(self.ROUTE)
        self.assertEqual(capture.interface, tuple(self.CARDS))
        self.assertTrue(capture.pppoe)
        self.assertEqual(capture.hosts, ["100.64.0.7"])  # the dial-up address, seen inside the PPPoE packets

    def test_a_card_that_cannot_be_opened_does_not_stop_the_other(self):
        capture = self.capture(lambda interface, pppoe: pppoe and interface == (self.CARDS[1],))
        with unittest.mock.patch.object(capturemod, "network_cards", return_value=self.CARDS):
            capture._open(self.ROUTE)
        self.assertEqual(capture.interface, (self.CARDS[1],))

    def test_nothing_to_capture_on_says_so_for_the_window(self):
        capture = self.capture(lambda *_: False)
        with unittest.mock.patch.object(capturemod, "network_cards", return_value=self.CARDS):
            with self.assertRaisesRegex(RuntimeError, "cannot capture on the network adapter"):
                capture._open(self.ROUTE)
        with unittest.mock.patch.object(capturemod, "network_cards", return_value=[]):
            with self.assertRaisesRegex(RuntimeError, "Error opening adapter"):
                capture._open(self.ROUTE)

    def test_a_network_change_back_to_a_working_dial_up_keeps_its_filter(self):
        capture = self.capture(lambda interface, _pppoe: interface == (self.CARDS[0],))
        capture.route, capture.hosts, capture.interface, capture.pppoe = self.ROUTE, ["100.64.0.7"], (self.CARDS[0],), True
        capture.route_checked = time.monotonic() - capturemod.ROUTE_EVERY
        capture.close = unittest.mock.Mock()
        with unittest.mock.patch.object(capturemod, "default_interface", return_value=("tun0", "172.16.0.2")), \
                unittest.mock.patch.object(capturemod, "network_cards", return_value=[]):
            self.assertTrue(capture.follow())
        self.assertEqual((capture.interface, capture.hosts, capture.pppoe), ((self.CARDS[0],), ["100.64.0.7"], True))

    def test_hardware_adapter_failure_never_falls_back_to_pppoe(self):
        capture = self.capture(lambda _interface, pppoe: pppoe)
        with unittest.mock.patch.object(capturemod, "adapter_is_hardware", return_value=True), \
                unittest.mock.patch.object(capturemod, "network_cards", return_value=self.CARDS) as cards:
            with self.assertRaisesRegex(capturemod.AdapterCaptureError, "cannot capture on the network adapter"):
                capture._open(self.ROUTE)
        cards.assert_not_called()
        self.assertFalse(capture.pppoe)

    def test_follow_propagates_hardware_adapter_failure_when_fallback_enabled(self):
        capture = self.capture(lambda interface, _pppoe: interface == self.CARDS[0])
        capture.route, capture.hosts, capture.interface, capture.pppoe = (self.CARDS[0], "192.168.1.5"), ["192.168.1.5"], self.CARDS[0], False
        capture.fallback_on_hardware_error = True
        capture.route_checked = time.monotonic() - capturemod.ROUTE_EVERY
        capture.close = unittest.mock.Mock()
        with unittest.mock.patch.object(capturemod, "default_interface", return_value=(self.ROUTE[0], "172.20.10.4")), \
                unittest.mock.patch.object(capturemod, "adapter_is_hardware", return_value=True):
            with self.assertRaises(capturemod.AdapterCaptureError):
                capture.follow()

    def test_run_capture_falls_back_to_pktmon_when_dumpcap_cannot_open_adapter(self):
        from stzb_warroom import runner as runnermod

        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        stop = threading.Event()
        events = []

        class FailingCapture:
            def __init__(self, on_packet, **_kwargs):
                self.fallback_on_hardware_error = False
                self.closed = False

            def start(self):
                raise capturemod.AdapterCaptureError("cannot capture on the network adapter: Error opening adapter")

            def close(self):
                self.closed = True

        class FakePktMon:
            def __init__(self, on_packet, state_dir=None):
                self.started = False
                self.closed = False

            def start(self):
                self.started = True

            def check(self):
                pass

            def follow(self):
                return False

            def close(self):
                self.closed = True

        def on_started(_uploader):
            events.append(("started",))
            stop.set()

        with unittest.mock.patch.object(runnermod, "Capture", FailingCapture), \
                unittest.mock.patch.object(runnermod.winpktmon, "PktMonCapture", FakePktMon):
            runnermod.run_capture(
                FakeServer([]), ["t"], Path(folder.name), stop, dumpcap="dumpcap.exe",
                started=on_started, fallback_pktmon=True,
                on_backend=lambda b, s: events.append(("backend", b, s)),
            )
        self.assertEqual(events, [
            ("backend", "pktmon", "starting"),
            ("backend", "pktmon", "running"),
            ("started",),
        ])

    def test_run_capture_falls_back_to_pktmon_on_route_change_to_usb_adapter(self):
        from stzb_warroom import runner as runnermod

        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        stop = threading.Event()
        events = []

        class MovingCapture:
            def __init__(self, on_packet, **_kwargs):
                self.fallback_on_hardware_error = False

            def start(self):
                events.append(("dumpcap_started", self.fallback_on_hardware_error))

            def check(self):
                pass

            def follow(self):
                raise capturemod.AdapterCaptureError("cannot capture on the network adapter: Error opening adapter")

            def close(self):
                events.append(("dumpcap_closed",))

        class FakePktMon:
            def __init__(self, on_packet, state_dir=None):
                pass

            def start(self):
                events.append(("pktmon_started",))

            def check(self):
                pass

            def follow(self):
                stop.set()
                return False

            def close(self):
                events.append(("pktmon_closed",))

        orig_wait = stop.wait
        calls = [0]

        def fast_wait(_timeout=None):
            calls[0] += 1
            return stop.is_set() if calls[0] > 2 else False

        stop.wait = fast_wait
        try:
            with unittest.mock.patch.object(runnermod, "Capture", MovingCapture), \
                    unittest.mock.patch.object(runnermod.winpktmon, "PktMonCapture", FakePktMon):
                runnermod.run_capture(
                    FakeServer([]), ["t"], Path(folder.name), stop, dumpcap="dumpcap.exe",
                    fallback_pktmon=True,
                    on_backend=lambda b, s: events.append(("backend", b, s)),
                )
        finally:
            stop.wait = orig_wait
        self.assertIn(("dumpcap_started", True), events)
        self.assertIn(("dumpcap_closed",), events)
        self.assertIn(("backend", "pktmon", "starting"), events)
        self.assertIn(("pktmon_started",), events)
        self.assertIn(("backend", "pktmon", "running"), events)

    def test_the_filter_looks_inside_pppoe(self):
        self.assertEqual(capturemod.capture_filter(8001, ["100.64.0.7"], pppoe=True),
                         "pppoes and tcp port 8001 and (host 100.64.0.7)")
        self.assertEqual(capturemod.capture_filter(8001, ["10.0.0.1"]), "tcp port 8001 and (host 10.0.0.1)")

    def test_pppoe_packets_are_parsed_and_other_ppp_is_not(self):
        tcp = struct.pack(">HHIIBBHHH", 50000, 8001, 7, 0, 5 << 4, 0x18, 1000, 0, 0) + b"data"
        ip = struct.pack(">BBHHHBBH4s4s", 0x45, 0, 20 + len(tcp), 1, 0, 64, 6, 0,
                         bytes([100, 64, 0, 7]), bytes([10, 0, 0, 9])) + tcp
        session = b"\x11\x00\x00\x01" + struct.pack(">H", len(ip) + 2)
        ethernet = b"\x00" * 12 + b"\x88\x64" + session
        segment = tcp_segment(1, ethernet + b"\x00\x21" + ip + b"\x00" * 6)  # with Ethernet padding
        self.assertEqual(segment[:5], ("100.64.0.7", 50000, "10.0.0.9", 8001, 7))
        self.assertEqual(segment[6], b"data")
        self.assertIsNone(tcp_segment(1, ethernet + b"\xc0\x21" + ip))  # link control, not IP
        self.assertIsNone(tcp_segment(1, ethernet))

    def test_only_real_network_cards_are_tried(self):
        for device in (r"PCI\VEN_10EC&DEV_8168\01", r"USB\VID_0BDA\00"):
            self.assertTrue(capturemod.is_hardware(device))
        for device in (r"ROOT\NET\0000", r"SWD\MSRRAS\MS_PPPOEMINIPORT", r"BTH\MS_BTHPAN\7", "", None):
            self.assertFalse(capturemod.is_hardware(device))

    def test_dumpcap_lists_and_counts_are_read(self):
        listing = "1. \\Device\\NPF_{BBBB} (以太网)\n2. \\Device\\NPF_Loopback (Adapter)\n".encode()
        with unittest.mock.patch.object(capturemod.subprocess, "run", return_value=unittest.mock.Mock(stdout=listing)):
            self.assertEqual(capturemod.listed_interfaces("dumpcap"), [r"\Device\NPF_{BBBB}", r"\Device\NPF_Loopback"])
        self.assertEqual(capturemod.adapter_guid(r"\Device\NPF_{bbbb-1}"), "{BBBB-1}")
        counted = unittest.mock.Mock(stderr=b"Capturing on 'x'\nFile: -\nPackets captured: 57\n")
        with unittest.mock.patch.object(capturemod.subprocess, "run", return_value=counted):
            self.assertEqual(capturemod.count_pppoe("dumpcap", "x"), 57)


class LocalTests(unittest.TestCase):
    def test_capture_close_waits_for_buffered_packets(self):
        capture = Capture(lambda *_: None)
        process = capture.process = unittest.mock.Mock()
        process.poll.return_value = None
        terminated = threading.Event()
        process.terminate.side_effect = terminated.set
        finished = []
        def read_buffered():
            terminated.wait(5)
            finished.append((process.stdout.close.called, process.stderr.close.called))
        reader = threading.Thread(target=read_buffered)
        capture.threads = [reader]
        reader.start()
        capture.close()
        self.assertFalse(reader.is_alive())
        self.assertEqual(finished, [(False, False)])
        process.stdout.close.assert_called_once()
        process.stderr.close.assert_called_once()

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def test_one_capture_per_state_directory(self):
        held = lock(self.folder / "capture.lock")
        self.addCleanup(held.close)
        with self.assertRaises(RuntimeError):
            lock(self.folder / "capture.lock")

    def test_the_package_carries_its_server_and_site(self):
        (self.folder / "config.json").write_text('{"server": "https://api.example", "site": "https://example"}')
        with unittest.mock.patch.dict("os.environ", {}, clear=True), \
                unittest.mock.patch.object(api.sys, "frozen", True, create=True), \
                unittest.mock.patch.object(api.sys, "executable", str(self.folder / "stzb-warroom.exe")):
            self.assertEqual((api.default_server(), api.site()), ("https://api.example", "https://example"))
            with unittest.mock.patch.dict("os.environ", {"ST_SERVER": "https://other.example"}):
                self.assertEqual(api.default_server(), "https://other.example")
        with unittest.mock.patch.dict("os.environ", {}, clear=True):
            self.assertIsNone(api.default_server())

    def test_saved_tokens_are_encrypted_and_read_back(self):
        with unittest.mock.patch.object(vault, "protect", lambda data: data[::-1]), \
                unittest.mock.patch.object(vault, "unprotect", lambda data: data[::-1]):
            self.assertEqual(vault.load(self.folder / "tokens.bin"), "")
            vault.save(self.folder / "tokens.bin", "sta_a,sta_b")
            self.assertNotIn(b"sta_a", (self.folder / "tokens.bin").read_bytes())
            self.assertEqual(vault.load(self.folder / "tokens.bin"), "sta_a,sta_b")
            vault.forget(self.folder / "tokens.bin")
            self.assertEqual(vault.load(self.folder / "tokens.bin"), "")

    @unittest.skipUnless(vault.AVAILABLE, "DPAPI is Windows only")
    def test_dpapi_round_trip(self):
        vault.save(self.folder / "tokens.bin", "sta_x")
        self.assertNotIn(b"sta_x", (self.folder / "tokens.bin").read_bytes())
        self.assertEqual(vault.load(self.folder / "tokens.bin"), "sta_x")

    @unittest.skipUnless(winsys.WINDOWS, "Windows only")
    def test_windows_helpers_answer(self):
        self.assertIn(winsys.npcap_installed(), (True, False))
        self.assertFalse(winsys.autostart())  # not a packaged exe

    def test_npcap_needs_both_the_service_and_the_library(self):
        winreg = unittest.mock.Mock()
        dll = self.folder / "System32" / "Npcap" / "wpcap.dll"
        with unittest.mock.patch.object(winsys, "WINDOWS", True), \
                unittest.mock.patch.dict("sys.modules", {"winreg": winreg}), \
                unittest.mock.patch.dict("os.environ", {"SystemRoot": str(self.folder)}):
            self.assertIs(winsys.npcap_installed(), False)  # the service is left, the library is gone
            dll.parent.mkdir(parents=True)
            dll.write_bytes(b"")
            self.assertIs(winsys.npcap_installed(), True)
            winreg.OpenKey.side_effect = OSError
            self.assertIs(winsys.npcap_installed(), False)  # the library is left, no service

    def test_dumpcap_is_looked_for_in_order(self):
        picked = self.folder / "dumpcap"
        with unittest.mock.patch.dict("os.environ", {"ST_DUMPCAP": str(self.folder / "missing")}):
            found, places = find_dumpcap([str(picked)])
            self.assertEqual(places[:2], [str(self.folder / "missing"), str(picked)])
            self.assertNotEqual(found, str(picked))
            picked.write_bytes(b"")
            self.assertEqual(find_dumpcap([str(picked)])[0], str(picked))

    def test_registry_commands_name_the_wireshark_folder(self):
        for command in (r'"C:\Program Files\Wireshark\uninstall-wireshark.exe" /S',
                        r"C:\Program Files\Wireshark\Wireshark.exe",
                        r"C:\Program Files\Wireshark\Wireshark.exe,0"):
            self.assertEqual(command_folder(command), r"C:\Program Files\Wireshark")
        self.assertEqual(command_folder(""), "")


if __name__ == "__main__":
    unittest.main()


class TlsTests(unittest.TestCase):
    def test_lets_encrypt_roots_are_added_to_the_system_ones(self):
        # a Windows store without ISRG Root X1 but with its old DST cross-sign failed with "certificate has expired"
        names = {dict(item[0] for item in cert["subject"]).get("commonName")
                 for cert in api.tls_context().get_ca_certs()}
        self.assertLessEqual({"ISRG Root X1", "ISRG Root X2"}, names)

    def test_a_given_ca_file_is_the_only_one(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "ca.pem"
            path.write_text(api.ISRG_ROOTS.split("-----END CERTIFICATE-----")[0] + "-----END CERTIFICATE-----\n")
            self.assertEqual(len(api.tls_context(str(path)).get_ca_certs()), 1)


class JoinTests(unittest.TestCase):
    CODE = "stj_" + "a" * 22
    TOKEN = "sta_" + "t" * 43

    def server(self, reply=None, error=None):
        server = api.Server("https://example.test")
        sent = []

        class Opener:
            def open(self, req, timeout=None):
                sent.append((req.full_url, req.get_method(), json.loads(req.data), req.headers))
                if error:
                    raise HTTPError(req.full_url, error[0], "x", {}, io.BytesIO(json.dumps(error[1]).encode()))
                return io.BytesIO(json.dumps(reply).encode())

        server.opener = Opener()
        return server, sent

    def test_a_426_tells_the_app_this_version_is_no_longer_served(self):
        server, _sent = self.server(error=(426, {"error": "client update required"}))
        told = []
        server.outdated = lambda: told.append(True)
        for _ in range(2):
            with self.assertRaises(HTTPError):
                server.json("/v1/client/notice-prefs", "t", {})
        self.assertEqual(told, [True, True])
        other, _sent = self.server(error=(503, {}))
        other.outdated = lambda: told.append(False)
        with self.assertRaises(HTTPError):
            other.json("/v1/client/notice-prefs", "t", {})
        self.assertEqual(told, [True, True])

    def test_a_code_is_traded_for_a_token_without_any_token(self):
        self.assertEqual(api.invite_code(f" {self.CODE} "), self.CODE)
        self.assertIsNone(api.invite_code(self.TOKEN))
        self.assertEqual(api.invite_code(f"邀请码：{self.CODE}（复制这行）"), self.CODE)
        self.assertIsNone(api.invite_code(self.CODE + "x"))  # one character too many is not cut off
        self.assertEqual(api.tokens_in(f"Token：{self.TOKEN}。"), [self.TOKEN])
        server, sent = self.server({"token": self.TOKEN, "text": "已加入"})
        server.join(None)
        self.assertEqual(sent[0][2], {"public": True})  # one click: the server picks the public code
        server, sent = self.server({"token": self.TOKEN, "text": "已加入"})
        self.assertEqual(server.join(self.CODE)["token"], self.TOKEN)
        url, method, body, headers = sent[0]
        self.assertEqual((url, method, body), ("https://example.test/v1/client/join", "POST", {"code": self.CODE}))
        self.assertNotIn("Authorization", headers)
        # the tokens already added go along, so the server can tell a code pasted twice
        server, sent = self.server({"token": self.TOKEN, "text": "已加入"})
        server.join(self.CODE, ["sta_a", "sta_b"])
        self.assertEqual(sent[0][3]["Authorization"], "Bearer sta_a,sta_b")

    def test_every_request_names_the_client_version(self):
        from stzb_warroom import __version__
        headers = dict(api.Server("https://example.test").opener.addheaders)
        self.assertEqual(headers["X-Client-Version"], __version__)
        self.assertEqual(headers["User-Agent"], f"stzb-warroom/{__version__}")

    def test_a_refusal_is_the_servers_own_words(self):
        server, _ = self.server(error=(403, {"error": "邀请码无效"}))
        with self.assertRaisesRegex(ValueError, "邀请码无效"):
            server.join(self.CODE)
        server, _ = self.server({"error": "nothing"})
        with self.assertRaises(ValueError):
            server.join(self.CODE)

    def test_the_token_goes_into_the_file_that_sets_it(self):
        from stzb_warroom.__main__ import add_to_file, token_file
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            self.assertEqual(token_file(folder), folder / "90-stzb.conf")
            (folder / "10-other.conf").write_text("PATH=/x\n")
            (folder / "50-tokens.conf").write_text("ST_SERVER=https://s\nST_CLIENT_TOKEN=sta_old\n")
            path = token_file(folder)
            self.assertEqual(path, folder / "50-tokens.conf")
            add_to_file(path, self.TOKEN)
            add_to_file(path, self.TOKEN)
            self.assertEqual(path.read_text(), f"ST_SERVER=https://s\nST_CLIENT_TOKEN=sta_old,{self.TOKEN}\n")
            if os.name != "nt":  # Windows has no such mode bits
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            add_to_file(folder / "90-stzb.conf", self.TOKEN)
            self.assertEqual((folder / "90-stzb.conf").read_text(), f"ST_CLIENT_TOKEN={self.TOKEN}\n")


class DohFallbackTests(unittest.TestCase):
    def setUp(self):
        api._doh_cache.clear()
        api._doh_queried.clear()

    def tearDown(self):
        api._doh_cache.clear()
        api._doh_queried.clear()

    def test_can_doh_skips_literals_and_reserved_domains(self):
        for host in ("", "localhost", "a.localhost", "box.local", "api.example.test", "127.0.0.1", "1.2.3.4", "::1"):
            self.assertFalse(api._can_doh(host), host)
        self.assertTrue(api._can_doh("api.example.com"))

    def test_query_doh_filters_non_global_records_and_falls_over_between_resolvers(self):
        calls = []

        class FakeResp(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *_a):
                self.close()

        class FakeOpener:
            def open(self, req, timeout=0):
                calls.append((req.full_url, timeout))
                if len(calls) == 1:
                    raise OSError("first resolver unreachable")
                body = json.dumps({
                    "Status": 0,
                    "Answer": [
                        {"type": 5, "TTL": 60, "data": "alias.example.com."},
                        {"type": 1, "TTL": 60, "data": "127.0.0.1"},
                        {"type": 1, "TTL": 60, "data": "10.0.0.1"},
                        {"type": 1, "TTL": 120, "data": "1.2.3.4"},
                        {"type": 1, "TTL": 600, "data": "1.2.3.5"},
                    ],
                }).encode()
                return FakeResp(body)

        with unittest.mock.patch.object(api, "_get_doh_opener", return_value=FakeOpener()):
            ips, ttl = api._query_doh("api.example.com")
        self.assertEqual(len(calls), 2)
        self.assertEqual(ips, ("1.2.3.4", "1.2.3.5"))
        self.assertEqual(ttl, api.DOH_TTL_MIN)  # 120 clamped up to DOH_TTL_MIN

    def test_connect_https_falls_back_to_doh_on_hijacked_dns_and_caches(self):
        import ssl

        class FakeSock:
            def __init__(self, target):
                self.target = target
                self.closed = False

            def setsockopt(self, *_a):
                pass

            def settimeout(self, _t):
                pass

            def close(self):
                self.closed = True

        class FakeContext:
            def __init__(self):
                self.wrapped = []

            def wrap_socket(self, sock, server_hostname=None):
                self.wrapped.append((sock.target, server_hostname))
                if sock.target == "api.example.com":
                    raise ssl.SSLCertVerificationError("hijacked cert")
                return sock

        dialed = []

        def fake_create(addr, timeout):
            dialed.append((addr, timeout))
            return FakeSock(addr[0])

        ctx = FakeContext()
        with unittest.mock.patch("socket.create_connection", side_effect=fake_create), \
                unittest.mock.patch.object(api, "_query_doh", return_value=(("1.2.3.4",), 600)) as queried:
            sock1 = api.connect_https("api.example.com", 443, ctx, 2, 10)
            sock2 = api.connect_https("api.example.com", 443, ctx, 2, 10)

        self.assertEqual(sock1.target, "1.2.3.4")
        self.assertEqual(sock2.target, "1.2.3.4")
        self.assertEqual(queried.call_count, 1)
        # First call tried system DNS then fell back to DoH IP; second used cache directly.
        self.assertEqual([addr[0] for addr, _ in dialed], ["api.example.com", "1.2.3.4", "1.2.3.4"])
        # TLS verification always checks the original hostname, even when dialing the IP.
        self.assertEqual(ctx.wrapped, [
            ("api.example.com", "api.example.com"),
            ("1.2.3.4", "api.example.com"),
            ("1.2.3.4", "api.example.com"),
        ])

    def test_stale_doh_cache_is_evicted_and_refreshed(self):
        class FakeSock:
            def __init__(self, target):
                self.target = target

            def setsockopt(self, *_a):
                pass

            def settimeout(self, _t):
                pass

            def close(self):
                pass

        class FakeContext:
            def wrap_socket(self, sock, server_hostname=None):
                return sock

        api.doh_remember("api.example.com", ("1.2.3.4",), 600)
        dialed = []

        def fake_create(addr, timeout):
            dialed.append(addr[0])
            if addr[0] in ("1.2.3.4", "api.example.com"):
                raise OSError("unreachable")
            return FakeSock(addr[0])

        with unittest.mock.patch("socket.create_connection", side_effect=fake_create), \
                unittest.mock.patch.object(api, "_query_doh", return_value=(("1.2.3.5",), 600)) as queried:
            sock = api.connect_https("api.example.com", 443, FakeContext(), 2, 10)

        self.assertEqual(sock.target, "1.2.3.5")
        self.assertEqual(dialed, ["1.2.3.4", "api.example.com", "1.2.3.5"])
        self.assertEqual(queried.call_count, 1)
        self.assertEqual(api.doh_cached("api.example.com"), ("1.2.3.5",))

    def test_doh_failure_preserves_original_connect_timeout(self):
        class FakeContext:
            def wrap_socket(self, sock, server_hostname=None):
                return sock

        with unittest.mock.patch("socket.create_connection", side_effect=TimeoutError("timed out")), \
                unittest.mock.patch.object(api, "_query_doh", return_value=((), 300)):
            with self.assertRaises(api.ConnectTimeout):
                api.connect_https("api.example.com", 443, FakeContext(), 2, 10)
        self.assertEqual(api.doh_cached("api.example.com"), ())

    def test_server_opener_uses_resolving_https_handler(self):
        server = api.Server("https://example.test")
        self.assertTrue(any(isinstance(h, api._ResolvingHTTPSHandler) for h in server.opener.handlers))


class LocalTransportTests(unittest.TestCase):
    def _write_fake_transport(self, folder: Path) -> Path:
        import sys
        script = folder / ("fake-transport.cmd" if sys.platform == "win32" else "fake-transport")
        py_code = folder / "fake_transport.py"
        py_code.write_text(
            "import json, sys\n"
            "from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer\n"
            "cfg = json.loads(sys.stdin.readline())\n"
            "key = cfg['ipc_key']\n"
            "class H(BaseHTTPRequestHandler):\n"
            "    def log_message(self, *a): pass\n"
            "    def _handle(self):\n"
            "        if self.headers.get('X-IPC-Key') != key:\n"
            "            self.send_response(403); self.end_headers(); return\n"
            "        length = int(self.headers.get('Content-Length') or 0)\n"
            "        body = self.rfile.read(length) if length else b''\n"
            "        detail = b'Post https://other.example/path?key=hidden: dial tcp 192.0.2.4:443'\n"
            "        if self.path == '/network':\n"
            "            self.send_response(502); self.send_header('X-Transport-Error', 'network')\n"
            "            self.end_headers(); self.wfile.write(detail); return\n"
            "        if self.path == '/cert_untrusted':\n"
            "            self.send_response(502); self.send_header('X-Transport-Error', 'cert_untrusted')\n"
            "            self.end_headers(); self.wfile.write(detail); return\n"
            "        if self.path == '/cert_time':\n"
            "            self.send_response(502); self.send_header('X-Transport-Error', 'cert_time')\n"
            "            self.end_headers(); self.wfile.write(detail); return\n"
            "        if self.path == '/ct':\n"
            "            self.send_response(504); self.send_header('X-Transport-Error', 'connect_timeout')\n"
            "            self.end_headers(); self.wfile.write(detail); return\n"
            "        if self.path == '/to':\n"
            "            self.send_response(504); self.send_header('X-Transport-Error', 'timeout')\n"
            "            self.end_headers(); self.wfile.write(detail); return\n"
            "        if self.path == '/old':\n"
            "            self.send_response(426); self.end_headers(); self.wfile.write(b'{}'); return\n"
            "        if self.path == '/v1/client/join':\n"
            "            out = json.dumps({'token': 'sta_' + 'a' * 43, 'scope': 'demo', 'text': 'ok'}).encode()\n"
            "            self.send_response(201); self.send_header('Content-Type', 'application/json')\n"
            "            self.send_header('Content-Length', str(len(out))); self.end_headers(); self.wfile.write(out); return\n"
            "        out = json.dumps({'path': self.path, 'auth': self.headers.get('Authorization', ''), 'len': len(body)}).encode()\n"
            "        self.send_response(200); self.send_header('Content-Type', 'application/json')\n"
            "        self.send_header('Content-Length', str(len(out))); self.end_headers(); self.wfile.write(out)\n"
            "    do_GET = _handle\n"
            "    do_POST = _handle\n"
            "srv = ThreadingHTTPServer(('127.0.0.1', 0), H)\n"
            "print(json.dumps({'port': srv.server_address[1], 'version': 'test'}), flush=True)\n"
            "import threading\n"
            "threading.Thread(target=srv.serve_forever, daemon=True).start()\n"
            "sys.stdin.read()\n"
            "srv.shutdown()\n",
            encoding="utf-8",
        )
        if sys.platform == "win32":
            script.write_text(f'@"{sys.executable}" "{py_code}"\r\n', encoding="utf-8")
        else:
            script.write_text(f'#!/usr/bin/env sh\nexec "{sys.executable}" "{py_code}"\n', encoding="utf-8")
            script.chmod(0o755)
        return script

    def test_reactivate_idle_transport(self):
        with tempfile.TemporaryDirectory() as tmp:
            binary = self._write_fake_transport(Path(tmp))
            with unittest.mock.patch.object(api, "_find_transport_binary", return_value=binary):
                server = api.Server("https://example.test")
            try:
                self.assertTrue(server.use_transport(binary, restart_idle=True))
                self.assertTrue(server.transport_status()["running"])
                self.assertFalse(server.use_transport(binary))
            finally:
                server._transport.close()

    def test_server_and_connection_use_local_transport_when_present(self):
        with tempfile.TemporaryDirectory() as tmp:
            binary = self._write_fake_transport(Path(tmp))
            with unittest.mock.patch.dict(os.environ, {"ST_TRANSPORT_BIN": str(binary)}):
                server = api.Server("https://example.test")
                self.addCleanup(lambda: server._transport.close() if server._transport else None)
                self.assertIsNotNone(server._transport)
                outdated = []
                server.outdated = lambda: outdated.append(True)

                with server.health(timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    self.assertEqual(json.load(resp)["path"], "/health")

                joined = server.join(None, timeout=5)
                self.assertTrue(joined["token"].startswith("sta_"))

                conn = server.connection()
                res = conn.json("/v2/capture/frames", ["sta_1", "sta_2"], {"a": 1}, compress=True, timeout=5)
                self.assertEqual(res["path"], "/v2/capture/frames")
                self.assertEqual(res["auth"], "Bearer sta_1,sta_2")
                self.assertGreater(res["len"], 0)

                for client in (server, conn):
                    for path, kind, message in (("/ct", api.ConnectTimeout, "connect timeout"),
                                                ("/to", TimeoutError, "request timed out"),
                                                ("/cert_untrusted", api.CertificateUntrustedError, "certificate untrusted"),
                                                ("/cert_time", api.CertificateTimeError, "certificate time invalid"),
                                                ("/network", ConnectionError, "connection failed")):
                        with self.assertRaises(kind) as caught:
                            client.json(path, "sta_1", timeout=5)
                        self.assertIn(message, str(caught.exception))
                with self.assertRaises(api.HTTPError):
                    conn.json("/old", "sta_1", timeout=5)
                self.assertEqual(outdated, [True])

                # Subprocess crash recovers automatically on the next request.
                server._transport._proc.terminate()
                server._transport._proc.wait(timeout=3)
                recovered = server.json("/v1/client/status", "sta_1", timeout=5)
                self.assertEqual(recovered["path"], "/v1/client/status")

    def test_binary_upload_encode_and_fallback(self):
        raw_frame = server_frame(0x101, {"k": "v"}, pad=3)
        f_row = upload.frame_row(1700000000.125, False, raw_frame)
        r_row = {"captured_at": 1700000000.5, "channel": "alliance", "reports": [report(42)]}
        blob = upload.encode_bin_batch("s1", 1, [f_row, r_row], {"timing": {"run": "r1"}})
        self.assertTrue(blob.startswith(b"STB3"))
        meta_len = struct.unpack(">I", blob[4:8])[0]
        meta = json.loads(blob[8:8 + meta_len].decode("utf-8"))
        self.assertEqual(meta["stream_id"], "s1")
        self.assertEqual(meta["start_seq"], 1)
        pos = 8 + meta_len
        count = struct.unpack(">I", blob[pos:pos + 4])[0]
        pos += 4
        self.assertEqual(count, 2)
        kind, flags, mid, pad = struct.unpack(">BBII", blob[pos:pos + 10])
        pos += 10
        self.assertEqual((kind, flags, mid, pad), (0, 0x02, 0x101, 3))
        cap_ms = struct.unpack(">q", blob[pos:pos + 8])[0]
        pos += 8
        self.assertEqual(cap_ms, 1700000000125)
        flen = struct.unpack(">I", blob[pos:pos + 4])[0]
        pos += 4
        self.assertEqual(blob[pos:pos + flen], raw_frame.rstrip(b"\0"))
        pos += flen
        self.assertEqual(blob[pos], 1)
        jlen = struct.unpack(">I", blob[pos + 1:pos + 5])[0]
        pos += 5
        self.assertEqual(json.loads(blob[pos:pos + jlen].decode("utf-8"))["reports"][0]["item_id"], 42)
        self.assertEqual(pos + jlen, len(blob))

        with tempfile.TemporaryDirectory() as tmp:
            q = Queue(Path(tmp) / "q.sqlite")
            try:
                sent = []

                class DualServer:
                    origin = "https://example.test"

                    def json(self, path, tokens, body=None, compress=False, timeout=45):
                        sent.append(("json", path, body))
                        return {"stream_id": body["stream_id"], "cursor": body["start_seq"] + len(body["frames"]) - 1,
                                "bin_upload": True}

                    def post_raw(self, path, tokens, data, content_type, compress=False, timeout=45):
                        sent.append(("raw", path, content_type, data))
                        if len(sent) == 2:
                            return {"stream_id": "s1", "cursor": 2, "bin_upload": True}
                        raise HTTPError(self.origin + path, 415, "unsupported", {}, io.BytesIO(b"{}"))

                up = Uploader(q, DualServer(), ["sta_" + "a" * 43], log=lambda **_kw: None)
                q.add("s1", 1, f_row)
                self.assertTrue(up.upload_once())
                self.assertTrue(up.bin_upload)
                self.assertEqual(sent[0][0], "json")

                q.add("s1", 2, f_row)
                self.assertTrue(up.upload_once())
                self.assertEqual(sent[1][0], "raw")
                self.assertEqual(sent[1][2], upload.BIN_CONTENT_TYPE)

                # A 415 falls back to JSON cleanly and disables binary mode.
                q.add("s1", 3, f_row)
                self.assertTrue(up.upload_once())
                self.assertEqual(sent[2][0], "raw")
                self.assertEqual(sent[3][0], "json")
            finally:
                q.close()

    def test_st_proxy_validation_ignores_system_proxy_and_connects_via_tunnel(self):
        import http.server
        import shutil
        import socket
        import ssl
        import subprocess
        import sys
        old_env = {k: os.environ.get(k) for k in ("ST_PROXY", "HTTP_PROXY", "HTTPS_PROXY")}
        try:
            os.environ.pop("ST_PROXY", None)
            os.environ["HTTP_PROXY"] = "http://127.0.0.1:9999"
            os.environ["HTTPS_PROXY"] = "http://127.0.0.1:9999"
            self.assertIsNone(api.configured_proxy())
            self.assertEqual(api.configured_proxy("http://127.0.0.1:7890"), "http://127.0.0.1:7890")
            self.assertEqual(api.configured_proxy("http://127.0.0.1"), "http://127.0.0.1")
            self.assertEqual(api.configured_proxy("http://[::1]:7890"), "http://[::1]:7890")
            self.assertEqual(api.configured_proxy("http://u:p%401@127.0.0.1:7890"), "http://u:p%401@127.0.0.1:7890")
            for bad in ("https://127.0.0.1:7890", "socks5://127.0.0.1:7890", "http://127.0.0.1:99999",
                        "http://127.0.0.1:7890/path", "http://127.0.0.1:7890?a=1", "127.0.0.1:7890",
                        "http://127.0.0.1:7890\r\nX: 1", "http://[::1:7890", "http://[bad]:8080",
                        "http://127.0.0.1:7890\x7f"):
                self.assertIsNone(api.configured_proxy(bad), bad)

            # Verify CONNECT tunnel sends Host + Proxy-Authorization and fails safely on 407.
            seen_requests = []

            def run_proxy(reply_bytes, *, stall=False):
                srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                srv.bind(("127.0.0.1", 0))
                srv.listen(1)
                port = srv.getsockname()[1]

                def serve():
                    try:
                        conn, _ = srv.accept()
                        with conn:
                            conn.settimeout(2)
                            buf = b""
                            while b"\r\n\r\n" not in buf:
                                chunk = conn.recv(4096)
                                if not chunk:
                                    break
                                buf += chunk
                            seen_requests.append(buf.decode("latin-1"))
                            if stall:
                                time.sleep(0.5)
                            else:
                                conn.sendall(reply_bytes)
                    finally:
                        srv.close()

                t = threading.Thread(target=serve, daemon=True)
                t.start()
                return port, t

            port, t = run_proxy(b"HTTP/1.1 407 Proxy Auth Required\r\n\r\n")
            with self.assertRaises(ConnectionError) as caught:
                api._dial_https_via_proxy(f"http://alice:s3cr3t@127.0.0.1:{port}", "example.test", 443,
                                          ssl.create_default_context(), 2, 2)
            t.join(timeout=2)
            self.assertNotIn("alice", str(caught.exception))
            self.assertNotIn("s3cr3t", str(caught.exception))
            self.assertIn("CONNECT example.test:443 HTTP/1.1", seen_requests[-1])
            self.assertIn("Proxy-Authorization: Basic YWxpY2U6czNjcjN0", seen_requests[-1])

            # Hung proxy during CONNECT maps to ConnectTimeout.
            stall_port, stall_t = run_proxy(b"", stall=True)
            with self.assertRaises(api.ConnectTimeout):
                api._dial_https_via_proxy(f"http://127.0.0.1:{stall_port}", "example.test", 443,
                                          ssl.create_default_context(), 0.1, 0.15)
            stall_t.join(timeout=2)

            # End-to-end 200 CONNECT -> TLS handshake -> Server.opener and Connection via explicit ST_PROXY.
            if shutil.which("openssl"):
                with tempfile.TemporaryDirectory() as tls_tmp:
                    cert = Path(tls_tmp) / "cert.pem"
                    key = Path(tls_tmp) / "key.pem"
                    subprocess.run(
                        ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                         "-keyout", str(key), "-out", str(cert), "-days", "1",
                         "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"],
                        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    )
                    tls_ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                    tls_ctx.load_cert_chain(certfile=str(cert), keyfile=str(key))

                    class OkHandler(http.server.BaseHTTPRequestHandler):
                        def do_GET(self):
                            body = json.dumps({"via": "proxy", "path": self.path}).encode()
                            self.send_response(200)
                            self.send_header("Content-Type", "application/json")
                            self.send_header("Content-Length", str(len(body)))
                            self.end_headers()
                            self.wfile.write(body)

                        def log_message(self, *_a):
                            pass

                    https_srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), OkHandler)
                    https_srv.socket = tls_ctx.wrap_socket(https_srv.socket, server_side=True)
                    https_port = https_srv.server_address[1]
                    threading.Thread(target=https_srv.serve_forever, daemon=True).start()

                    tun_hits = []
                    tun_srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                    tun_srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                    tun_srv.bind(("127.0.0.1", 0))
                    tun_srv.listen(4)
                    tun_port = tun_srv.getsockname()[1]
                    tun_stop = threading.Event()

                    def tunnel_worker(client_sock):
                        with client_sock:
                            buf = b""
                            while b"\r\n\r\n" not in buf:
                                chunk = client_sock.recv(4096)
                                if not chunk:
                                    return
                                buf += chunk
                            first = buf.split(b"\r\n", 1)[0].decode("latin-1")
                            tun_hits.append(first)
                            target = first.split()[1]
                            thost, tport = target.rsplit(":", 1)
                            up = socket.create_connection((thost, int(tport)), timeout=3)
                            with up:
                                client_sock.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")

                                def pipe(src, dst):
                                    try:
                                        while True:
                                            data = src.recv(4096)
                                            if not data:
                                                break
                                            dst.sendall(data)
                                    except OSError:
                                        pass
                                    finally:
                                        try:
                                            dst.shutdown(socket.SHUT_WR)
                                        except OSError:
                                            pass

                                t1 = threading.Thread(target=pipe, args=(client_sock, up), daemon=True)
                                t2 = threading.Thread(target=pipe, args=(up, client_sock), daemon=True)
                                t1.start()
                                t2.start()
                                t1.join(timeout=3)
                                t2.join(timeout=3)

                    def accept_loop():
                        tun_srv.settimeout(0.2)
                        while not tun_stop.is_set():
                            try:
                                c, _ = tun_srv.accept()
                            except TimeoutError:
                                continue
                            except OSError:
                                break
                            threading.Thread(target=tunnel_worker, args=(c,), daemon=True).start()

                    threading.Thread(target=accept_loop, daemon=True).start()
                    try:
                        srv = api.Server(f"https://127.0.0.1:{https_port}", ca=str(cert),
                                         proxy=f"http://127.0.0.1:{tun_port}")
                        with srv.health(timeout=5) as resp:
                            self.assertEqual(json.load(resp)["path"], "/health")
                        conn = srv.connection()
                        try:
                            got = conn.json("/v1/client/personal/recommend", "sta_" + "a" * 43, timeout=5)
                            self.assertEqual(got["path"], "/v1/client/personal/recommend")
                        finally:
                            conn.close()
                        self.assertGreaterEqual(len(tun_hits), 2)
                    finally:
                        tun_stop.set()
                        tun_srv.close()
                        https_srv.shutdown()
                        https_srv.server_close()

            # Verify _LocalTransport sends proxy_url explicitly (both non-empty and empty string).
            with tempfile.TemporaryDirectory() as tmp:
                received_cfg = Path(tmp) / "cfg.json"
                helper = Path(tmp) / "fake_transport.py"
                helper.write_text(
                    "import json, sys\n"
                    f"open({str(received_cfg)!r}, 'w', encoding='utf-8').write(sys.stdin.readline())\n"
                    "print(json.dumps({'port': 12345, 'version': '0.0.1'}), flush=True)\n"
                    "sys.stdin.read()\n",
                    encoding="utf-8",
                )
                helper.chmod(0o755)
                if sys.platform != "win32":
                    for proxy_val, expected in (("http://127.0.0.1:7890", "http://127.0.0.1:7890"), (None, "")):
                        tr = api._LocalTransport(helper, "https://api.nzery.dev", proxy_url=proxy_val)
                        orig_popen = api.subprocess.Popen
                        api.subprocess.Popen = lambda cmd, **kw: orig_popen([sys.executable, *cmd], **kw)
                        try:
                            p_num, _key = tr.ensure()
                            self.assertEqual(p_num, 12345)
                        finally:
                            api.subprocess.Popen = orig_popen
                            tr.close()
                        cfg_obj = json.loads(received_cfg.read_text(encoding="utf-8"))
                        self.assertEqual(cfg_obj["proxy_url"], expected)
        finally:
            for k, v in old_env.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
