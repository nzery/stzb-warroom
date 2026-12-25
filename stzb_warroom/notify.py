"""Print the server's notifications in this terminal, and what the server asks it to show.

For each token it follows ``/v1/state/stream?notify=1`` (only notifications, already
filtered and tagged by the server) and remembers its cursor in a small file, so a restart
neither repeats nor loses one; the first start begins at the newest. It also prints the
server's prompts (``/v1/client/prompt``, e.g. why nothing is uploaded) and
sends back the line typed when a prompt asks for one.
"""

import hashlib
import json
import os
import random
import re
import ssl
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode

from .privacy import network_error, page_content

GAME_TZ = timezone(timedelta(hours=8))  # the game's and the players' clock
STYLES = {"alarm": ("\033[1;97;41m", "\033[1;31m"), "warn": ("\033[1;30;43m", "\033[33m"),
          "info": ("\033[1;36m", "")}
RESET = "\033[0m"
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]")  # no escape sequences from game text
LOCK = threading.Lock()


def plain(value):
    return page_content(CONTROL.sub("", str(value or "")))


def render(notice, color):
    """14:03:21 [敌袭] title, then the body lines indented; coloured by level."""
    level = notice.get("level") if notice.get("level") in STYLES else "info"
    tag_style, text_style = STYLES[level] if color else ("", "")
    reset = RESET if color else ""
    stamp = notice.get("time") if isinstance(notice.get("time"), (int, float)) else time.time()
    clock = datetime.fromtimestamp(stamp, GAME_TZ).strftime("%H:%M:%S")
    title = plain(notice.get("title"))
    lines = [f"{clock} {tag_style}[{plain(notice.get('tag') or '通知')}]{reset} {text_style}{title}{reset}"]
    lines += [f"{' ' * 9}{text_style}{line.strip()}{reset}" for line in plain(notice.get("body")).splitlines()
              if line.strip()]
    return ("\a" if level == "alarm" else "") + "\n".join(lines)


# The server sends a keep-alive regularly on its event streams: a stream silent this long
# (seconds) is dead (a lossy line in the evening), dropped and opened again at once, not after a minute.
STREAM_TIMEOUT = 35
PROMPT_EVERY = 300  # steady-state prompt poll interval (seconds); woken immediately by SSE refresh
RECONNECT_FIRST, RECONNECT_MAX = 0.5, 10  # seconds before opening a stream again, doubling on failures
STREAM_LASTED = 60  # a stream open this long (seconds) ended normally: the next wait starts small again


def jittered(delay):
    """`delay` give or take half: the computers a server restart cut off do not all come back at once."""
    return delay * random.uniform(0.5, 1.5)


def events(stream, stop):
    """(kind, id, data) of each server-sent event."""
    kind, event_id, data = None, None, []
    for raw in stream:
        if stop.is_set():
            return
        line = raw.decode("utf-8").rstrip("\r\n")
        if not line:
            if kind and data:
                yield kind, event_id, json.loads("\n".join(data))
            kind, event_id, data = None, None, []
        elif line.startswith("event: "):
            kind = line[7:]
        elif line.startswith("id: "):
            event_id = line[4:]
        elif line.startswith("data: "):
            data.append(line[6:])


def say(text):
    with LOCK:
        print(plain(text), file=sys.stderr, flush=True)


def ask_terminal(text, ask):
    """A prompt in the terminal: its text, then the line typed when it asks for one."""
    if text is None:  # the prompt is over; what was printed stays
        return None
    say(text)
    return input(plain(ask)) if ask else None


class Follower:
    """One token's notifications; its cursor {"epoch", "after"} kept in `path`. `role` (a role key the
    server listed in /v1/client/status ``roles``): that role's notifications, though another may be the
    token's current one (one NetEase account on two servers at once); None: the token's current role.
    `seed`: a cursor file read when `path` has none yet (the one kept before roles were followed apart).

    `show(notice)` displays one (default: printed, coloured when `color`); `warn(text)` reports
    a problem with the stream, and that it is over once the stream opens again (default: stderr).
    `ready()`: whether the server said the token has an approved role (the window's account
    check); until then the stream is not asked, it would only be refused (403). None: always ask.
    """

    def __init__(self, server, token, path, color=False, show=None, warn=say, ready=None, role=None,
                 seed=None, on_disabled=None, on_refresh=None, on_recommend=None, on_stream=None, on_tap=None):
        self.server, self.token, self.path, self.color = server, token, Path(path), color
        self.show, self.warn, self.ready, self.role = show or self.print, warn, ready, role
        self.on_disabled = on_disabled
        self.on_refresh = on_refresh
        self.on_recommend = on_recommend
        self.on_stream = on_stream
        self.on_tap = on_tap
        self.problem = None  # the last problem reported, until the stream opens again
        self.rejected = False  # the token was refused (401)
        value = {}
        for source in (self.path, seed):
            if source is None:
                continue
            try:
                value = json.loads(Path(source).read_text())
                break
            except (OSError, ValueError):
                value = {}
        if not isinstance(value, dict):
            value = {}
        self.epoch, self.after = value.get("epoch"), value.get("after")
        self.first = not value and not self.path.exists()

    def print(self, notice):
        if notice.get("hidden"):  # a recall: only the window uses what it names
            return
        with LOCK:
            print(render(notice, self.color), flush=True)

    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps({"epoch": self.epoch, "after": self.after}))
        temporary.replace(self.path)

    def follow_once(self, stop):
        role = {"role": self.role} if self.role is not None else {}
        if self.after is None:
            latest = self.server.json("/v1/state/events?" + urlencode({"after": "latest", **role}), self.token)
            self.epoch, self.after = latest.get("event_epoch"), int(latest.get("next_id") or 0)
            recent = latest.get("recent_after")
            if self.first and type(recent) is int and 0 <= recent < self.after:
                self.after = recent
            self.first = False
            self.save()
        query = urlencode({"after": self.after, "notify": 1, **({"epoch": self.epoch} if self.epoch else {}), **role})
        with self.server.open("/v1/state/stream?" + query, self.token, timeout=STREAM_TIMEOUT) as stream:
            for kind, event_id, data in events(stream, stop):
                if not isinstance(data, dict):
                    raise ValueError("invalid notification data")
                if kind in ("notify", "cursor") and event_id is None:
                    raise ValueError("missing notification cursor")
                if kind == "ready":
                    self.epoch = data.get("event_epoch")
                    if self.on_stream and not stop.is_set():
                        self.on_stream(self.token, self.role, True)
                    if self.problem:  # the problem's line would otherwise stay the last word
                        self.warn("notifications resumed")
                        self.problem = None
                elif kind == "tap":  # Live status only: do not advance the cursor or create a notice.
                    if (self.on_tap and not stop.is_set() and event_id is None
                            and (self.role is None or data.get("role") == self.role)):
                        self.on_tap(self.token, data)
                elif kind == "notify":
                    cursor = int(event_id)
                    self.show(data)
                    self.after = cursor
                    self.save()
                elif kind == "cursor":  # read past other events: a reconnect need not rescan them
                    self.after = int(event_id)
                    self.save()
                elif kind == "reset":  # the event log was rebuilt: start from its newest event
                    self.after = self.epoch = None
                    return
                elif kind == "refresh":  # server nudges the client to re-read status/prefs/prompts now
                    scope = data.get("scope") if isinstance(data, dict) else None
                    if scope == "recommend" and self.on_recommend and isinstance(data, dict):
                        try:
                            self.on_recommend(data)
                        except Exception:
                            pass
                    if self.on_refresh:
                        try:
                            self.on_refresh(scope)
                        except Exception:
                            pass
                elif kind == "unavailable":
                    raise ConnectionError("no game login captured for this token yet")

    def follow(self, stop):
        delay = RECONNECT_FIRST
        reset_on_400 = False
        while not stop.is_set():
            if self.ready and not self.ready():
                stop.wait(5)
                continue
            opened = time.monotonic()
            try:
                self.follow_once(stop)
                reset_on_400 = False
                # A stream the server ends at once again and again (restarting, overloaded) is
                # opened again less and less often too.
                lasted = time.monotonic() - opened >= STREAM_LASTED
                delay = RECONNECT_FIRST if lasted else min(delay * 2, RECONNECT_MAX)
            except HTTPError as exc:
                if exc.code == 401:
                    self.warn("a token was rejected (HTTP 401); its notifications stop")
                    self.rejected = True
                    return
                if exc.code == 403:
                    code = None
                    try:
                        payload = json.loads((exc.read() or b"{}").decode("utf-8", errors="replace"))
                        if isinstance(payload, dict):
                            code = payload.get("code")
                    except (OSError, ValueError, HTTPException):
                        pass
                    if code == "notices_disabled":
                        self.problem = None
                        if self.on_disabled:
                            try:
                                self.on_disabled()
                            except Exception:
                                pass
                        if self.role is not None:
                            return
                        stop.wait(60)
                        continue
                    if self.role is not None:  # no longer played: start() follows it again if it is
                        return
                if exc.code == 400 and (self.after is not None or self.epoch is not None) and not reset_on_400:
                    # Drop a stale/corrupt local cursor once so the stream can re-sync from latest.
                    self.after = self.epoch = None
                    reset_on_400 = True
                    continue
                # 403: the token has no approved role yet.
                summary, delay = f"HTTP {exc.code}", 60 if exc.code == 403 else 10
                if summary != self.problem:
                    self.warn(f"notifications unavailable: {summary}")
                    self.problem = summary
            except (OSError, ValueError, HTTPException) as exc:
                if isinstance(exc, ssl.SSLCertVerificationError):
                    delay = min(max(delay * 2, 10), 60)
                else:
                    delay = min(delay * 2, RECONNECT_MAX)
                summary = network_error(exc)
                if summary != self.problem:
                    self.warn(f"notifications interrupted: {summary}")
                    self.problem = summary
            finally:
                if self.on_stream and not stop.is_set():
                    self.on_stream(self.token, self.role, False)
            stop.wait(jittered(delay))


def _wait_stop_or_wake(stop, wake, seconds):
    """Wait up to `seconds`, returning early when `stop` or `wake` is set."""
    if wake is None:
        stop.wait(seconds)
        return
    deadline = time.monotonic() + seconds
    while not stop.is_set():
        if wake.is_set():
            wake.clear()
            return
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return
        wake.wait(min(remaining, 1.0))


def follow_prompts(server, token, stop, show=ask_terminal, on_relogin=None, wake=None):
    """Show the server's prompt when it changes; answer it when it asks.

    `show(text, ask)` displays a prompt and, when `ask` is set, returns the answer;
    `show(None, None)` when the server no longer has it (the problem is over).
    """
    shown, start = None, True
    while not stop.is_set():
        try:
            query = (["start=1"] if start else []) + (["relogin=1"] if on_relogin else [])
            value = server.json("/v1/client/prompt" + ("?" + "&".join(query) if query else ""), token)
            if on_relogin and "relogin" in value:
                on_relogin(value["relogin"])
            start = False
        except HTTPError as exc:
            if exc.code in (401, 404):
                return
            if exc.code != 403:  # 403: no prompt, and the token not approved yet
                _wait_stop_or_wake(stop, wake, 60)
                continue
            value, start = {}, False
        except (OSError, ValueError, HTTPException):
            _wait_stop_or_wake(stop, wake, 30)
            continue
        prompt_id = value.get("id") if isinstance(value.get("id"), str) else None
        if shown and not prompt_id:
            show(None, None)
        if prompt_id and prompt_id != shown:
            answer = show(plain(value.get("text")), plain(value.get("ask")))
            if value.get("ask") and answer is not None and not stop.is_set():
                try:
                    server.json("/v1/client/prompt", token, {"id": prompt_id, "answer": answer.strip()})
                except (OSError, ValueError, HTTPException):
                    pass
        shown = prompt_id
        # Every 2 s only while the server asks for an answer. A prompt that only tells (an alliance short of
        # reports, a capture hint) stays up for hours: steady-state polling uses PROMPT_EVERY and is woken
        # immediately by SSE refresh events.
        _wait_stop_or_wake(stop, wake, 2 if prompt_id and value.get("ask") else PROMPT_EVERY)


UNKNOWN = object()  # roles_for: the token's roles not known yet
ROLES_EVERY = 5  # seconds between two looks at the roles to follow (the window checks the server every minute)


def follow_roles(server, token, state_dir, stop, roles_for, ready, options, every=ROLES_EVERY):
    """Follow each role `roles_for(token)` lists (the server's ``roles``: the token's current role and
    any other it plays now), one Follower each, started and stopped as the list changes; when it is
    None (a server without ``roles``), the token's current role only, as before. UNKNOWN: waits."""
    key = hashlib.sha256(token.encode()).hexdigest()[:8]
    legacy = Path(state_dir) / f"notify-{key}.json"
    running = {}  # role key (None: the current one) -> (its stop, its thread)
    try:
        while not stop.is_set():
            roles = roles_for(token)
            if roles is not UNKNOWN:
                wanted = [None] if roles is None else [r for r in roles if type(r) is int and r > 0][:8]
                if any(follower.rejected for _own, follower in running.values()):
                    return  # the token was refused (401): its notifications stop, as with one follower
                # A follower stopped (403: the role no longer played) stays until the list drops the role:
                # it starts again only when listed anew, not every few seconds meanwhile.
                for role in [r for r in running if r not in wanted]:
                    running.pop(role)[0].set()
                for index, role in enumerate(wanted):
                    if role in running:
                        continue
                    path = legacy if role is None else Path(state_dir) / f"notify-{key}-{role}.json"
                    follower = Follower(server, token, path, ready=ready, role=role,
                                        seed=legacy if role is not None and index == 0 else None, **options)
                    own = threading.Event()
                    running[role] = (own, follower)
                    threading.Thread(target=follower.follow, args=(own,), daemon=True).start()
            stop.wait(every)
    finally:
        for own, _follower in running.values():
            own.set()


def start(server, tokens, state_dir, stop, prompt_for=lambda _token: ask_terminal, ready_for=lambda _token: None,
          roles_for=lambda _token: None, on_relogin=None, show_for=None, prompt_wake=None, **options):
    """Follow every token's notifications and prompts until `stop`; the notification threads.

    `prompt_for(token)`: follow_prompts's `show` for that token; `ready_for(token)`: its
    Follower's `ready`; `roles_for(token)`: the roles to follow (follow_roles); `show_for(token)`:
    per-token `show` callback. The prompts are asked from the start: they say why a token's capture
    is not uploaded before it is approved. `options`: Follower's color, show and warn.
    """
    threads = []
    for token in tokens:
        token_options = {**options, "show": show_for(token)} if show_for else options
        threads.append(threading.Thread(target=follow_roles, daemon=True, args=(
            server, token, state_dir, stop, roles_for, ready_for(token), token_options)))
        threading.Thread(target=follow_prompts, args=(server, token, stop, prompt_for(token), on_relogin, prompt_wake),
                         daemon=True).start()
    for thread in threads:
        thread.start()
    return threads


def run(server, tokens, state_dir, color=None):
    color = sys.stdout.isatty() and not os.environ.get("NO_COLOR") if color is None else color
    stop = threading.Event()
    say(f"正在接收服务器通知（{len(tokens)} 个 Token），Ctrl+C 退出")
    threads = start(server, tokens, state_dir, stop, color=color)
    try:
        while any(thread.is_alive() for thread in threads):
            time.sleep(0.5)
    except KeyboardInterrupt:
        stop.set()
        return
    raise SystemExit(1)  # every token was rejected
