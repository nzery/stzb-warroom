"""The group chat of every client online (the window's 群聊 page).

This client keeps what it got and sent, each account apart (``chat-<key>.jsonl`` in the state
folder, the newest KEEP; the key is drawn from the token and tells nothing of it): switching
accounts is like another player opening the chat, what the other account sent is someone
else's. The
chat follows ``/v1/chat/stream`` with the account the player chose on the page (else the first
whose role is approved, else the first the server lets chat: App.chat_token), asking for what
came after the newest message it got (the server keeps a week of them), and sends with
``/v1/chat/send`` naming its stream. A message is kept with its id, so one given again (what this
account sent from another computer, or a stream that broke) is not kept twice.

Everything that comes from the stream is checked before it is kept or shown: the page shows it as
text, never as markup. The zero-width joiner stays (it makes an emoji sequence one picture).

An image is a message of its own (``image``: its name on the server and its size): sent with
``/v1/chat/image``, fetched only when the page shows it (``image()``) and kept in ``chat-images`` in
the state folder (IMAGE_CACHE at most, the oldest go first), so it is downloaded once.

A message can be recalled (``/v1/chat/recall``; server 2026-11-12): one's own within the minutes the
server says in ``hello``, any by an admin. The server sends the recalled message again as a ``msg``
with ``"recalled": true`` (also, as the stream opens with ``recall=1``, those recalled while this
client was away): what this computer kept of it, its text and its image, is forgotten, and the page
shows "… 撤回了一条消息".
"""

import collections
import hashlib
import json
import os
import re
import socket
import ssl
import threading
import time
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode

from .notify import RECONNECT_FIRST, RECONNECT_MAX, STREAM_TIMEOUT, events
from .privacy import connection_message, server_error

STREAM = "/v1/chat/stream"
SEND = "/v1/chat/send"
RECALL = "/v1/chat/recall"
RECALLED_TEXT = "撤回了一条消息"
KEEP = 2000  # messages kept on this computer
FIRST = 30  # messages a page opening the chat is given; older ones when it scrolls up
MAX_TEXT = 500  # the server's limit too
IMAGE = "/v1/chat/image"
IMAGE_MAX = 1024 * 1024  # the server's limit
ANIMATED_MAX = 2 * 1024 * 1024  # a 动图 (GIF, animated WebP / PNG) is sent as it is, up to this
PREFS = "/v1/chat/prefs"
RENAME = "/v1/chat/name"
PRESENCE = "/v1/chat/presence"
WEB_LOGOUT = "/v1/chat/web-logout"
IMAGE_TYPES = {"jpg": "image/jpeg", "png": "image/png", "gif": "image/gif", "webp": "image/webp"}
IMAGE_NAME = re.compile(r"[0-9a-f]{32}\.(?:jpg|png|gif|webp)\Z")
IMAGE_CACHE = 60 * 1024 * 1024  # bytes of images kept on this computer
IMAGE_MAX_AGE = 7 * 86400  # drop cached chat images older than a week (matches server retention)
CONTROL = re.compile(r"[\x00-\x09\x0b-\x1f\x7f-\x9f​‌‎‏‪-‮⁠-⁩﻿\ud800-\udfff]")


def text_of(value, limit):
    """`value` as text to keep and show, or None when it is not one."""
    if not isinstance(value, str):
        return None
    value = CONTROL.sub("", value).strip()
    return value[:limit] if value else None


def message_of(data, mine=False):
    """A message from the server (or the file) as kept, or None when it is not one."""
    if not isinstance(data, dict):
        return None
    name, text, stamp = text_of(data.get("name"), 32), text_of(data.get("text"), MAX_TEXT * 2), data.get("time")
    if name is None or text is None or isinstance(stamp, bool) or not isinstance(stamp, (int, float)):
        return None
    message_id = data.get("id")
    # `official`: the administrator, named for the service; `level` 1-3: how much the sender plays, the
    # avatar standing out more the higher (server 2026-11-08); anything else is the plain avatar. `staff`: a
    # player the administrator made 管理员 (server 2026-11-12, sent with level 3), shown with a 管理员 tag.
    level = data.get("level")
    message = {"id": message_id if type(message_id) is int and message_id > 0 else None,
               "name": name, "text": text, "time": float(stamp), "mine": bool(mine), "official": data.get("official") is True,
               "level": level if type(level) is int and 1 <= level <= 3 else 0}
    if data.get("staff") is True:
        message["staff"] = True
    look = avatar_of(data.get("avatar"))
    if look:
        message["avatar"] = look
    if data.get("recalled") is True:
        return dict(message, text=RECALLED_TEXT, recalled=True)
    image = image_of(data.get("image"))
    if image:
        message["image"] = image
    return message


COLOR = re.compile(r"#[0-9a-fA-F]{6}\Z")
AVATAR_COLORS = ("fg", "ring", "ring2", "glow", "badge_bg", "badge_fg", "tag_bg", "tag_fg")
AVATAR_SHAPES = ("round", "square", "leaf")
AVATAR_FX = ("shine", "pulse", "float", "rainbow", "twinkle")


def avatar_of(value):
    """A special avatar the administrator gave the sender (server 2026-11-13), as kept: colours,
    shape, a corner badge, effects and a tag beside the name, drawn by the page from this data,
    so a new look needs only the server. What is not one of these, or not right, is left out;
    None when nothing is left."""
    if not isinstance(value, dict):
        return None
    look = {}
    bg = value.get("bg")
    if isinstance(bg, list) and 1 <= len(bg) <= 3 and all(isinstance(c, str) and COLOR.match(c) for c in bg):
        look["bg"] = list(bg)
    for key in AVATAR_COLORS:
        if isinstance(value.get(key), str) and COLOR.match(value[key]):
            look[key] = value[key]
    if value.get("shape") in AVATAR_SHAPES:
        look["shape"] = value["shape"]
    if value.get("badge_pos") in ("corner", "top"):
        look["badge_pos"] = value["badge_pos"]
    for key, limit in (("text", 2), ("badge", 2), ("tag", 8)):
        text = text_of(value.get(key), limit)
        if text:
            look[key] = text
    fx = value.get("fx")
    if isinstance(fx, list):
        fx = [name for name in AVATAR_FX if name in fx]
        if fx:
            look["fx"] = fx
    return look or None


def image_of(value):
    """A message's image ({"name", "w", "h"}) as kept, None when it has none (or not one right)."""
    if not isinstance(value, dict):
        return None
    name, width, height = value.get("name"), value.get("w"), value.get("h")
    if not (isinstance(name, str) and IMAGE_NAME.match(name)):
        return None
    if not all(type(v) is int and 0 < v <= 20000 for v in (width, height)):
        return None
    return {"name": name, "w": width, "h": height}


class Chat:
    """`token()`: the token to chat with now (None: no approved account yet); `changed()`: the
    window has something new to show."""

    def __init__(self, server, state_dir, token, changed=lambda: None):
        self.server, self.token, self.changed = server, token, changed
        self.dir = Path(state_dir)
        self.lock = threading.Lock()
        self.key, self.path = None, None  # the account whose messages are kept and shown
        self.messages = collections.deque(maxlen=KEEP)
        self._presence_viewing = False
        self._presence_read = 0
        self._presence_at = 0.0
        self.seq = 0
        self.scope = None  # the membership for which the server accepted this cursor
        self.after = 0  # the newest id the stream gave: what came after it is asked for
        self.state, self.name, self.online, self.error = "connecting", None, None, None
        self.admin, self.recall_seconds = False, 0  # what the server said in hello
        self.can_rename = False  # whether the server allows one-time nickname customization
        self.mention_push, self.phone = None, False  # another player's @ pushed too; a phone bound to push to
        self.pinned = None  # the note the server pins above the room's messages (hello)
        self.conn = None  # this client's stream, named when sending
        self.stream = None  # the response being read, cut when the player switches accounts
        first = token()
        if first is not None:
            self.use(first)

    # what is kept ---------------------------------------------------------------------

    @staticmethod
    def key_of(token):
        return hashlib.sha256(f"stzb-chat:{token}".encode()).hexdigest()[:16]

    def use(self, token):
        """Keep and show `token`'s messages from now on (they were another account's)."""
        key = self.key_of(token)
        with self.lock:
            if key == self.key:
                return
            if self.key is not None:  # the other account's stream and name are not this one's
                self.conn, self.name, self.online, self.admin, self.recall_seconds = None, None, None, False, 0
                self.can_rename = False
                self.mention_push, self.phone, self.pinned = None, False, None
            self.key, self.path = key, self.dir / f"chat-{key}.jsonl"
            self.messages.clear()
            self.scope = None
            self.seq = self.after = 0
            legacy = self.dir / "chat.jsonl"  # before v1.13.2 one for all: the first account used takes it
            if legacy.is_file() and not self.path.exists():
                try:
                    legacy.replace(self.path)
                except OSError:
                    pass
            self._load()
        self.changed()

    def switch(self, token):
        """The player chose `token` to chat with: show its messages now, and connect with it
        (the stream of the other account is cut, run connects again at once)."""
        self.use(token)
        with self.lock:
            stream = self.stream
            self.state, self.conn, self.online, self.error = "connecting", None, None, None
        if stream is not None:
            cut(stream)
        self.changed()

    def _load(self):
        try:
            lines = self.path.read_text(encoding="utf-8").splitlines()
        except OSError:
            return
        for line in lines[-KEEP:]:
            try:
                value = json.loads(line)
            except ValueError:
                continue
            message = message_of(value, value.get("mine") is True) if isinstance(value, dict) else None
            if message:
                # Its number kept with it: the page's "read up to" means the same after a restart.
                seq = value.get("seq")
                self.seq = seq if type(seq) is int and seq > self.seq else self.seq + 1
                self.messages.append(dict(message, seq=self.seq))
                if message["id"] and not message["mine"]:
                    self.after = max(self.after, message["id"])
        if len(lines) > KEEP + KEEP // 2:  # the file only grows between starts: cut it back
            self._rewrite()

    def _rewrite(self):
        try:
            temporary = self.path.with_suffix(".tmp")
            temporary.write_text("".join(self._line(m) for m in self.messages), encoding="utf-8")
            temporary.replace(self.path)
        except OSError:
            pass

    @staticmethod
    def _line(message):
        keys = ("seq", "id", "name", "text", "time", "mine", "official", "level") + (("image",) if message.get("image") else ()) \
            + (("staff",) if message.get("staff") else ()) \
            + (("avatar",) if message.get("avatar") else ()) \
            + (("recalled",) if message.get("recalled") else ())
        return json.dumps({key: message.get(key) for key in keys}, ensure_ascii=False) + "\n"

    def _forget(self, recalled, streamed=False):
        """A message recalled: what is kept of it goes (the file written again, its image deleted);
        one not kept is kept recalled only when it is new to this client."""
        with self.lock:
            if self.path is None:
                return
            kept = next((m for m in self.messages if m.get("id") == recalled["id"]), None)
            if kept is None and recalled["id"] <= self.after:
                return  # recalled before this client had it (it was away), or long gone from here
            if kept is not None:
                if kept.get("recalled"):
                    return
                image = kept.pop("image", None)
                kept.update(text=RECALLED_TEXT, recalled=True)
                self._rewrite()
        if kept is None:
            self._keep(recalled, streamed)
            return
        if image:
            (self.dir / "chat-images" / image["name"]).unlink(missing_ok=True)
        self.changed()

    def _keep(self, message, streamed=False):
        with self.lock:
            if self.path is None:
                return message
            if message.get("id"):
                if streamed:
                    self.after = max(self.after, message["id"])
                kept = next((m for m in self.messages if m.get("id") == message["id"]), None)
                if kept:
                    return kept
            self.seq += 1
            message = dict(message, seq=self.seq)
            self.messages.append(message)
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                with self.path.open("a", encoding="utf-8") as file:
                    file.write(self._line(message))
            except OSError:
                pass  # shown still, only not kept
        self.changed()
        return message

    # for the page ---------------------------------------------------------------------

    def _mention_names(self):
        """Recent speakers from this account's local history, independent of page size. Called under lock."""
        names = {"战局助手": None}
        for message in reversed(self.messages):
            if message.get("mine") or message.get("recalled"):
                continue
            # Only the chat nickname belongs in a mention, even for cached display names.
            name = message["name"].partition("（")[0].strip()
            if name and name != self.name and name != "群聊":
                names[name] = None
                if len(names) == 21:  # assistant plus up to 20 speakers
                    break
        return list(names)

    def view(self, after=0):
        """The chat's state, and the messages after seq `after` (the newest FIRST when 0: a page
        opening it is not handed everything kept)."""
        with self.lock:
            messages = [m for m in self.messages if m["seq"] > after] if after else list(self.messages)[-FIRST:]
            return {"account": self.key, "state": self.state, "name": self.name, "online": self.online, "error": self.error,
                    "mention_names": self._mention_names(),
                    "messages": messages, "oldest": self.messages[0]["seq"] if self.messages else None,
                    "admin": self.admin, "recall": self.recall_seconds, "can_rename": self.can_rename,
                    "mention_push": self.mention_push, "phone": self.phone, "pinned": self.pinned,
                    # those the page has already: shown recalled in place
                    "recalled": [m["seq"] for m in self.messages if m.get("recalled")]}

    def older(self, before, limit=FIRST):
        """Up to `limit` messages before seq `before`, oldest first."""
        if type(before) is not int:
            raise ValueError("bad cursor")
        with self.lock:
            return [m for m in self.messages if m["seq"] < before][-max(1, min(int(limit), 200)):]

    def send(self, text):
        text = text_of(text, MAX_TEXT + 1) if isinstance(text, str) else None
        if text is None:
            raise ValueError("消息是空的")
        if len(text) > MAX_TEXT:
            raise ValueError(f"消息太长了，最多 {MAX_TEXT} 个字")
        return self._sent(lambda token, conn: self.server.json(SEND, token, {"conn": conn, "text": text}, timeout=15))

    def send_image(self, data, kind, width, height):
        """Send an image (the page has made it small: chat.js) -> the message, as `send`."""
        if not isinstance(data, (bytes, bytearray)) or not 0 < len(data) <= ANIMATED_MAX:
            raise ValueError(f"图片太大了，动图最多 {ANIMATED_MAX // 1024 // 1024} MB")
        if kind not in IMAGE_TYPES.values():
            raise ValueError("只能发 JPG、PNG、GIF、WebP 图片")
        if not all(type(v) is int and 0 < v <= 20000 for v in (width, height)):
            raise ValueError("图片尺寸不对")

        def post(token, conn):
            path = f"{IMAGE}?{urlencode({'conn': conn, 'w': width, 'h': height})}"
            with self.server.post_bytes(path, token, bytes(data), kind, timeout=60) as response:
                return json.load(response)
        return self._sent(post)

    def _sent(self, post):
        token = self.token()  # not under self.lock: the window's lock is taken before it (view)
        with self.lock:
            conn, key = self.conn, self.key
        if token is None:
            raise ValueError("账号还没通过服务器检查，稍后再试")
        if self.key_of(token) != key:
            raise ValueError("群聊正在切换账号，稍等一下")
        if conn is None:
            raise ValueError("群聊还没连上，稍等一下")
        try:
            value = post(token, conn)
        except HTTPError as exc:
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            raise ValueError(connection_message(exc)) from None
        message = message_of(value, mine=True)
        if message is None:
            raise ValueError("服务器的回复不对")
        if self.key != key:  # switched meanwhile: it is the other account's
            return message
        return self._keep(message)

    def set_mention_push(self, on):
        """The 群聊 page's switch: another player's @ also pushed to the phone (an admin's always is)."""
        if not isinstance(on, bool):
            raise ValueError("设置不对")
        value = self._post(PREFS, {"mention_push": on})
        self._set(mention_push=value.get("mention_push") is True if isinstance(value, dict) else on,
                  phone=isinstance(value, dict) and value.get("phone") is True)
        return {"mention_push": self.mention_push}

    def rename(self, name):
        """One-time self-service group-chat nickname change; the server enforces all rules."""
        cleaned = text_of(name, 24) if isinstance(name, str) else None
        if cleaned is None:
            raise ValueError("请输入昵称")
        if not 2 <= len(cleaned) <= 12:
            raise ValueError("昵称要 2–12 个字")
        value = self._post(RENAME, {"name": cleaned})
        new_name = text_of(value.get("name"), 32) if isinstance(value, dict) else None
        if new_name is None:
            raise ValueError("服务器的回复不对")
        with self.lock:
            self.name = new_name
            self.can_rename = value.get("can_rename") is True if isinstance(value, dict) else False
            updated = False
            for message in self.messages:
                if message.get("mine") and message.get("name") != new_name:
                    message["name"] = new_name
                    updated = True
            if updated and self.path is not None:
                self._rewrite()
        self.changed()
        return {"name": new_name, "can_rename": self.can_rename}

    def web_logout(self):
        """复制群聊地址: the server makes this account a new web chat link (the old one ends) and
        returns it to copy to the clipboard -> {"ok", "link"?, "message"}."""
        value = self._post(WEB_LOGOUT, {"copy": True})
        value = value if isinstance(value, dict) else {}
        link = value.get("link") if isinstance(value.get("link"), str) else ""
        message = value.get("message") if isinstance(value.get("message"), str) else ""
        result = {"ok": value.get("ok") is True, "message": message[:200]}
        if link:
            result["link"] = link[:512]
        return result

    def report_presence(self, viewing=None, read_id=None, *, force=False):
        """Best-effort, non-blocking report of whether the chat tab is visible and the newest read id."""
        token = self.token()
        if token is None:
            return {"ok": False}
        now = time.monotonic()
        with self.lock:
            next_viewing = self._presence_viewing if not isinstance(viewing, bool) else viewing
            next_read = self._presence_read
            if type(read_id) is int and read_id > next_read:
                next_read = read_id
            changed_view = next_viewing != self._presence_viewing
            changed_read = next_read > self._presence_read
            if not force and not changed_view:
                if not changed_read or (now - self._presence_at < 8.0):
                    return {"ok": True}
            self._presence_viewing = next_viewing
            self._presence_read = next_read
            self._presence_at = now
        body = {"viewing": next_viewing}
        if next_read > 0:
            body["read_id"] = next_read

        def _send():
            try:
                self.server.json(PRESENCE, token, body, timeout=8)
            except (HTTPError, OSError, ValueError):
                pass

        threading.Thread(target=_send, name="chat-presence", daemon=True).start()
        return {"ok": True}

    def _post(self, path, body):
        token = self.token()
        if token is None:
            raise ValueError("账号还没通过服务器检查，稍后再试")
        try:
            return self.server.json(path, token, body, timeout=15)
        except HTTPError as exc:
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            raise ValueError(connection_message(exc)) from None

    def recall(self, message_id):
        """Recall a message (its id): one's own within the minutes the server allows, any by an admin."""
        if type(message_id) is not int or message_id <= 0:
            raise ValueError("这条消息不能撤回")
        token = self.token()
        if token is None:
            raise ValueError("账号还没通过服务器检查，稍后再试")
        try:
            value = self.server.json(RECALL, token, {"id": message_id}, timeout=15)
        except HTTPError as exc:
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            raise ValueError(connection_message(exc)) from None
        message = message_of(value, value.get("mine") is True) if isinstance(value, dict) else None
        if message is None or not message.get("recalled") or message["id"] != message_id:
            raise ValueError("服务器的回复不对")
        if self.key_of(token) == self.key:
            self._forget(message)
        return {"id": message_id}

    def image(self, name):
        """(bytes, content type) of a message's image: kept on this computer, else fetched from the
        server and kept; None when it is not there (gone after a week) or cannot be fetched now."""
        if not isinstance(name, str) or not IMAGE_NAME.match(name):
            return None
        kind = IMAGE_TYPES[name.rsplit(".", 1)[1]]
        folder = self.dir / "chat-images"
        path = folder / name
        try:
            data = path.read_bytes()
            os.utime(path)  # looked at: the last to go
            return data, kind
        except OSError:
            pass
        token = self.token()
        if token is None:
            return None
        try:
            with self.server.open(f"{IMAGE}/{name}", token, timeout=30) as response:
                data = response.read(ANIMATED_MAX + 1)
        except (OSError, ValueError, HTTPException):
            return None
        if not data or len(data) > ANIMATED_MAX:
            return None
        try:
            folder.mkdir(parents=True, exist_ok=True)
            temporary = folder / f".{name}.tmp"
            temporary.write_bytes(data)
            temporary.replace(path)
            self._trim_images(folder)
        except OSError:
            pass  # shown still, only not kept
        return data, kind

    @staticmethod
    def trim_images(state_dir, limit=None, max_age=None, now=None):
        """Remove expired or oversized cached chat images under `<state_dir>/chat-images`."""
        try:
            Chat._trim_images(Path(state_dir) / "chat-images", limit=limit, max_age=max_age, now=now)
        except OSError:
            pass

    @staticmethod
    def _trim_images(folder, limit=None, max_age=None, now=None):
        """Drop expired images (>IMAGE_MAX_AGE), stale temp files, and oldest files past IMAGE_CACHE."""
        folder = Path(folder)
        if not folder.is_dir():
            return
        limit = IMAGE_CACHE if limit is None else limit
        max_age = IMAGE_MAX_AGE if max_age is None else max_age
        now = time.time() if now is None else float(now)
        files = []
        for path in list(folder.iterdir()):
            try:
                if not path.is_file():
                    continue
                stat = path.stat()
                if path.name.endswith(".tmp"):
                    if now - stat.st_mtime > 600:
                        path.unlink(missing_ok=True)
                    continue
                if not IMAGE_NAME.match(path.name):
                    continue
                if max_age > 0 and now - stat.st_mtime > max_age:
                    path.unlink(missing_ok=True)
                    continue
                files.append((stat.st_mtime, stat.st_size, path))
            except OSError:
                pass
        total = sum(size for _at, size, _path in files)
        for _at, size, path in sorted(files):
            if total <= limit:
                break
            path.unlink(missing_ok=True)
            total -= size

    # the stream -----------------------------------------------------------------------

    def _set(self, **fields):
        with self.lock:
            if all(getattr(self, key) == value for key, value in fields.items()):
                return
            for key, value in fields.items():
                setattr(self, key, value)
        self.changed()

    def follow_once(self, token, stop):
        self.use(token)
        with self.lock:
            query = {"after": self.after, "recall": 1}
            if self.scope:
                query["scope"] = self.scope
        # Looked at on every line (the keep-alives too), not only on a message: a switch is not
        # left waiting for someone to speak.
        gone = Either(stop, lambda: self.token() != token)
        with self.server.open(f"{STREAM}?{urlencode(query)}", token, timeout=STREAM_TIMEOUT) as stream:
            with self.lock:
                self.stream = stream
            try:
                for kind, _id, data in events(stream, gone):
                    if self.token() != token:
                        return  # the account was removed, or another chosen
                    self._take(kind, data)
            finally:
                with self.lock:
                    if self.stream is stream:
                        self.stream = None

    def _take(self, kind, data):
        """Keep or show one event of the stream."""
        if not isinstance(data, dict):
            return
        if kind == "hello" and isinstance(data.get("conn"), str):
            recall = data.get("recall")
            resume = {}
            scope, after = data.get("scope"), data.get("after")
            if isinstance(scope, str) and re.fullmatch(r"[0-9a-f]{24}", scope) and type(after) is int and after >= 0:
                # Reconnect from the part actually received if a replay is interrupted midway.
                resume = {"scope": scope, "after": after}
            self._set(**resume, state="online", conn=data["conn"][:64], name=text_of(data.get("name"), 32),
                      online=data.get("online") if type(data.get("online")) is int else None, error=None,
                      admin=data.get("admin") is True, recall_seconds=recall if type(recall) is int and recall > 0 else 0,
                      can_rename=data.get("can_rename") is True,
                      mention_push=data["mention_push"] if isinstance(data.get("mention_push"), bool) else None,
                      phone=data.get("phone") is True, pinned=text_of(data.get("pinned"), 300) or None)
            if self._presence_viewing:
                self.report_presence(viewing=True, read_id=self._presence_read, force=True)
        elif kind == "online" and type(data.get("online")) is int:
            self._set(online=data["online"])
        # `mine`: this account's own, sent from another computer or the console (server 2026-10-31)
        elif kind == "msg" and (message := message_of(data, data.get("mine") is True)) is not None:
            if message.get("recalled"):
                if message["id"]:
                    self._forget(message, streamed=True)
            else:
                self._keep(message, streamed=True)

    def run(self, stop):
        delay = RECONNECT_FIRST
        while not stop.is_set():
            token = self.token()
            if token is None:
                self._set(state="unavailable", conn=None, online=None, error=None)
                stop.wait(5)
                continue
            wait = None
            try:
                self.follow_once(token, stop)
                delay = RECONNECT_FIRST
            except HTTPError as exc:
                # 403: not approved after all (the account check will say); 503: the chat is full.
                wait = 60 if exc.code == 403 else 30
                self._set(state="offline", conn=None, error=server_error(exc))
            except (OSError, ValueError, HTTPException) as exc:
                if self.token() == token:  # not the stream cut by a switch
                    if isinstance(exc, ssl.SSLCertVerificationError):
                        delay = min(max(delay * 2, 10), 60)
                        msg = connection_message(exc)
                    else:
                        delay = min(delay * 2, RECONNECT_MAX)
                        msg = "群聊连接中断，正在自动重连"
                    self._set(state="offline", conn=None, error=msg)
            if self.token() != token:  # another account chosen (or this one removed): connect with it now
                self._set(state="connecting", conn=None, online=None, error=None)
                delay = RECONNECT_FIRST
                continue
            # The stream ended (the server restarted): connect again.
            self._set(conn=None, **({"state": "connecting"} if self.state in ("online", "unavailable") else {}))
            self._pause(stop, wait or delay, token)

    def _pause(self, stop, seconds, token):
        """Wait `seconds` before connecting again, less when the program quits or another account is chosen."""
        end = time.monotonic() + seconds
        while not stop.is_set() and self.token() == token and time.monotonic() < end:
            stop.wait(min(1, max(0, end - time.monotonic())))


class Either:
    """A stop that is also set when `gone()` says so (notify.events looks at it on every line)."""

    def __init__(self, stop, gone):
        self.stop, self.gone = stop, gone

    def is_set(self):
        return self.stop.is_set() or self.gone()


def cut(stream):
    """End the reading of `stream` from another thread (closing it alone leaves a read blocked)."""
    try:
        stream.fp.raw._sock.shutdown(socket.SHUT_RDWR)
    except (AttributeError, OSError):
        pass
