"""The window's state and actions, apart from how they are shown (webui.py serves them).

It runs the same capture and upload as ``capture`` (runner.run_capture) and follows the
same notifications and prompts as ``notify``, for the tokens the player typed in (kept
encrypted, vault.py). Everything shown about an account (its name, role, approval, phone
binding: Bark or ntfy) comes from the server (``/v1/client/status``); phones are bound there too. So does the
notice settings page (``/v1/client/notice-prefs``): the player's choice is given to every token,
so all the accounts of this computer follow the same settings. The server keeps them: the
minute's look only reads them, and a choice is sent only when the player makes it, to a token
added here since, or again to a token it did not reach; a change made elsewhere (another
computer with the same token) is followed, not undone.

The 玩家信息 page (any player, looked up by name: union, main city, armies) is the server's too
(``/v1/client/personal/players``): asked for when the player opens it, passed to the window
as it comes, the name typed, the page's filters and page number passed along unread. So is the 推荐 page
(``/v1/client/personal/recommend``: lineups to build, read when it is opened).

The 群聊 page (chat.py) runs from the start to the end of the program, captured or not, with
the account chosen on that page, else the first whose role is approved, else the first the
server lets chat.
"""

import base64
import collections
import hashlib
import ipaddress
import json
import os
import platform
import random
import re
import sys
import threading
import time
import urllib.request
import zipfile
from datetime import datetime
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit

from . import __version__, chat, notify, relay, update as updates, upload, vault, winpktmon, winsys
from .api import ConnectTimeout, client_tokens, invite_code, packaged, site, tokens_in
from .capture import adapter_report, find_dumpcap
from .privacy import connection_message, network_error, page_content, redact, server_error
from .runner import run_capture

ACCOUNT_EVERY = 300  # steady-state seconds between two looks at the accounts' status (woken by SSE refresh)
ACCOUNT_RETRY_EVERY = 60  # faster check while any token is pending approval, awaiting a role, or offline
PREFS_EVERY = 900  # seconds between routine notice-prefs syncs (woken on save or SSE refresh)
INVALID_EVERY = 1800  # a token the server rejected (401) is looked at again this rarely, unless asked
PREFS = "/v1/client/notice-prefs"
PERSONAL = "/v1/client/personal/"
PERSONAL_PAGES = ("players", "recommend")
QUERY_SHARE = "/v1/client/query-share"
PHONE = "/v1/client/phone"
PHONE_PARTS = ("guide", "node", "rules", "sub")  # what the phone page asks for at a time
DIAGNOSTICS = "/v1/client/diagnostics"


_LAN_RENDERER_NETS = (
    ipaddress.IPv4Network("10.0.0.0/8"),
    ipaddress.IPv4Network("172.16.0.0/12"),
    ipaddress.IPv4Network("192.168.0.0/16"),
    ipaddress.IPv4Network("127.0.0.0/8"),
)


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("外置渲染服务返回异常重定向")


def normalize_lan_renderer_url(raw, own_port=None):
    """Validate an optional RFC1918/loopback IPv4 HTTP renderer base URL (empty string clears it)."""
    text = str(raw or "").strip()
    if not text:
        return ""
    if "://" not in text:
        text = "http://" + text
    parsed = urlsplit(text)
    if parsed.scheme != "http" or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("请输入局域网地址，例如 http://192.168.x.x:8080")
    if parsed.path not in ("", "/"):
        raise ValueError("请只填写局域网服务根地址（无需路径）")
    try:
        port = parsed.port
    except ValueError:
        raise ValueError("端口格式无效") from None
    if port is None or port < 1 or port > 65535:
        raise ValueError("请填写有效端口号（1-65535）")
    try:
        ip = ipaddress.ip_address(parsed.hostname or "")
    except ValueError:
        raise ValueError("仅支持局域网 IPv4 地址") from None
    if not isinstance(ip, ipaddress.IPv4Address) or not any(ip in net for net in _LAN_RENDERER_NETS):
        raise ValueError("仅支持私有局域网 IPv4 地址")
    if own_port and ip.is_loopback and port == int(own_port):
        raise ValueError("不能指向本程序自身的本地端口")
    return f"http://{ip}:{port}"
UPDATE_NOTES = "/v1/client/update-notes"
DIAGNOSTICS_MAX = 60000  # characters the server takes
LOG_FILE = "app.log"
LOG_MAX_BYTES = 256 * 1024  # rotate app.log -> app.log.1 (~512 KB total cap)
LOG_LINE_MAX = 1000
SLOW_REQUEST_SECONDS = 5.0
SLOW_EXPORT_SECONDS = 10.0
_LOG_LINE = re.compile(r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) \[(info|warn|error)\] (.*)$")
RELAYS_EVERY = 60  # seconds between two asks for the relays while none is known
RELAYS_REFRESH = 600  # and once there are some (a token approved or moved since: more relays)
NODE_RELAYS_REFRESH = 600  # refresh interval for scoped community node exits (woken immediately on phone page changes)
UPDATE_EVERY = 3600
UPDATE_JITTER = 600  # spread periodic update checks across up to 10 minutes
AUTO_RESTART_DELAY = 60  # countdown while a window is open before restarting into a downloaded update
# Once the server answers 426 (it no longer serves this version), the release is looked for this
# often until the code an update brings is downloaded; then the program restarts into it by itself.
OUTDATED_CHECK_EVERY = 600
# A computer clock this far off the game's is told in the log (the countdowns go by the game's anyway).
CLOCK_TOLD = 2
BLIND_AFTER = 60  # seconds of the phone's game flowing with no packet captured before the window says so
ADAPTER_HINT = ("当前网卡暂时无法读取。请检查 VPN 或加速器是否影响连接，"
                "使用手机热点或 USB 网卡时，可到“设置”试用 Windows 内置抓包。")
HINTS = (
    ("another process is using", "另一个程序正在上报。请从托盘退出重复运行的程序，再点“重试”。"),
    ("another capture process", "另一个程序正在上报。请从托盘退出重复运行的程序，再点“重试”。"),
    ("HTTP 401", "账号验证未通过，请到“账号”页查看哪些账号需要重新加入。"),
    ("pktmon uac cancelled", "未授予管理员权限。点“重试”，在 Windows 权限提示中选“是”。"),
    ("pktmon elevate failed: WinError 5", "请联系电脑管理员确认权限，或在“设置”里改用已安装的 Wireshark。"),
    ("pktmon not found", "当前系统没有可用的 Windows 内置抓包，请到“设置”安装 Wireshark。"),
    ("pktmon helper timed out", "等待 Windows 内置抓包超时。请先重试，仍不成功时到“设置”切换抓包方式。"),
    ("pktmon", "Windows 内置抓包未能运行。请先重试，仍不成功时到“设置”切换抓包方式。"),
    ("dumpcap not found", "请在“设置”里安装 Wireshark。已安装的可以手动选择 dumpcap.exe。"),
    ("no adapter found", "未找到正在使用的网卡。请确认这台电脑能上网，再点“重试”。"),
    ("NPF driver", "Npcap 驱动未运行。请先重启电脑，仍不行再重新安装 Wireshark 并勾选 Npcap。"),
    ("wpcap", "请检查 Wireshark 是否安装了 Npcap，安装后重启电脑。"),
    ("cannot capture on the network adapter", ADAPTER_HINT),
    ("Error opening adapter", ADAPTER_HINT),
    ("dumpcap", "Wireshark 抓包中断。请重试，若反复出现，请在“设置”检查抓包方式和 Npcap 安装。"),
    ("database or disk is full", "本机存储空间不足。请清理磁盘空间后再重试。"),
    ("database is locked", "本机数据正被占用，请稍后重试。"),
    ("Permission denied", "无法访问本机文件，请检查文件夹权限后再重试。"),
)


def tag(token):
    """What settings.json keeps to know a token again, never the token itself."""
    return hashlib.sha256(token.encode()).hexdigest()[:16]


def mask(token):
    return f"{token[:4]}…{token[-4:]}" if len(token) > 12 else "…"


def hint(error):
    return next((text for key, text in HINTS if key in error), "")


class Lines:
    """sys.stdout / sys.stderr of the window: each line goes to the log."""

    def __init__(self, log):
        self.log, self.buffer, self.lock = log, "", threading.Lock()

    def write(self, text):
        with self.lock:
            self.buffer += text
            *lines, self.buffer = self.buffer.split("\n")
        for line in lines:
            if line.strip():
                self.log(line)
        return len(text)

    def flush(self):
        pass


def expired(notice, now):
    expires = notice.get("expires")
    return isinstance(expires, (int, float)) and not isinstance(expires, bool) and expires <= now


class App:
    def __init__(self, server, state_dir, opener=None):
        self.server, self.state_dir = server, Path(state_dir)
        self.opener = opener or server.opener.open  # for the release check and its download
        self.vault_path = self.state_dir / "tokens.bin"
        self.dumpcap_path = self.state_dir / "dumpcap.txt"
        self.settings_path = self.state_dir / "settings.json"
        self.log_path = self.state_dir / LOG_FILE
        self._log_file_lock = threading.Lock()
        self._log_write_failed = False
        self.lock = threading.RLock()
        self.changed = threading.Condition(self.lock)
        self.version = 0  # bumped on every change the page should fetch
        self.notices = collections.deque(maxlen=500)
        self.banners = collections.deque(maxlen=50)  # what the top-of-screen banners show, as the server worded it
        self.banner_seq = 0
        self.logs = collections.deque(maxlen=1000)
        # Numbers the notices and log lines; the page keeps "cleared up to" across launches, so a
        # new launch numbers on from where any earlier one stopped: counting from 0 again hid every
        # notice after a restart (2026-10-16 user) until it passed the old number.
        self.seq = int(time.time() * 1000)
        self.hints = {}  # token -> {"id", "text", "time"}
        # How far the game's clock is ahead of this computer's, from server-configured time sync,
        # and when it last came; 0 and None before one.
        self.clock_offset, self.clock_synced = 0.0, None
        self.progress = {}  # token -> observed and reported milestones, this launch only
        self.recommend_progress = {}  # str(role_id) -> {"reports": int, "unlocked": int, "seq": int}
        self.accounts = {}  # token -> what /v1/client/status said, or why it could not
        self.capture = {"state": "stopped", "error": None, "hint": None, "since": None, "dumpcap": None, "backend": None}
        # Battle reports uploaded from this computer, all launches together (2026-11-13 user), and when
        # the last went: from the queue's file until a capture runs, then from its uploader.
        self.totals = upload.saved_totals(self.state_dir / "queue.sqlite")
        self.notice_prefs = {"note": None, "groups": None, "values": None, "error": None}  # as the server gave it
        # One look or save of the notice settings at a time: a minute's look still under way would
        # otherwise end after a save and put back what it read before it, or clear the save's retries.
        self.prefs_lock = threading.Lock()
        self.session = None
        self._restart_lock = threading.Lock()
        self._phone_rejected = set()  # paused until a successful account check
        self._phone_links = {}  # short-lived copy handles, per account
        self._kept_source = None  # running PktMonCapture kept across add/remove token to avoid repeat UAC prompts
        self.update = None  # a newer release: {"version", "url", "code_only", "state", "error", "notes", "silent"}
        self.update_lock = threading.Lock()  # one download at a time
        self._recheck_update = False
        self._update_caps = None
        self._transport_downloading = False
        self._transport_retry = None
        # The downloaded version the launcher could not start, so the exe's own runs: only a start changes it.
        self.load_failed = updates.load_failed(self.state_dir / "app")
        self.relaunch = False  # start again once quit (to run the code an update downloaded)
        self.window_open = lambda: False  # replaced by webui.Window.is_open when running with a window
        self.window_diag = lambda: []  # replaced by webui.Window.diag_lines when running with a window
        self.own_port = None  # replaced by webui.Window.__init__ with the local UI port
        self.auto_restart_deadline = None  # monotonic deadline while a window is open
        self.auto_restart_at = None  # wall-clock unix timestamp shown to the page for countdown
        self.auto_restart_version = None  # version currently counting down
        self.update_deferred = None  # version whose automatic restart the player postponed
        # Since when the server answers 426 (None: it serves this version): a downloaded update is then
        # started without waiting for the player (2026-11-12 user: a 1.19.1 left running for days had
        # downloaded 1.22.0 but kept running the old code, its uploads refused until restarted by hand).
        self.outdated_at = None
        self.outdated_checked = None  # when the release was last looked for since (None: not yet; not 0: monotonic
        # counts from the computer's start, so a computer up for less than OUTDATED_CHECK_EVERY never looked)
        server.outdated = self._outdated
        self.quit = threading.Event()
        self.poke = threading.Event()  # look at the accounts now
        self._prompt_wake = threading.Event()  # wake prompt check immediately on SSE refresh
        self._last_prefs_sync = None  # monotonic time of last notice-prefs sync (None: sync on next check)
        self.exit_said = {}  # (event, relay) -> when the phone exit last said it in the log
        self.exit_connected = set()  # relay hosts already logged as connected (suppress silent reconnect spam)
        self.settings = self._read_settings()
        self.updated = None  # what this version brought, in the run that shows it (_updated)
        # Only what the player added in the window; ST_CLIENT_TOKEN where there is no vault
        # (development off Windows). Nothing is saved until the player changes something.
        try:
            self.tokens = client_tokens(vault.load(self.vault_path) if vault.AVAILABLE
                                        else os.environ.get("ST_CLIENT_TOKEN", ""))
        except SystemExit:
            self.tokens = []
        self.chat = chat.Chat(server, self.state_dir, self.chat_token, self.touch)
        self._cleanup_storage()

    def _cleanup_storage(self):
        active_tr = None
        try:
            from . import api as api_mod
            active_tr = api_mod._find_transport_binary()
        except Exception:
            pass
        try:
            updates.prune_storage(self.state_dir, active_transport=active_tr)
        except OSError:
            pass
        chat.Chat.trim_images(self.state_dir)

    # state for the page -----------------------------------------------------------------

    def touch(self):
        with self.changed:
            self.version += 1
            self.changed.notify_all()

    def wait(self, version, timeout):
        """The version once it differs from `version`, or after `timeout`."""
        with self.changed:
            self.changed.wait_for(lambda: self.version != version or self.quit.is_set(), timeout)
            return self.version

    def _redact_server(self, text):
        # The configured origin may be a single-label host on a development network.
        text = redact(text)
        origin = getattr(self.server, "origin", None)
        host = urlsplit(origin).hostname if origin else None
        return text.replace(host, "[hidden]") if host and "." not in host else text

    def _read_persisted_logs(self, limit=60):
        """Read the newest `limit` redacted log entries persisted across launches."""
        loaded = collections.deque(maxlen=max(1, int(limit)))
        with self._log_file_lock:
            for path in (self.state_dir / f"{LOG_FILE}.1", self.log_path):
                try:
                    if not path.is_file():
                        continue
                    size = path.stat().st_size
                    with open(path, "rb") as handle:
                        if size > LOG_MAX_BYTES * 2:
                            handle.seek(size - LOG_MAX_BYTES * 2)
                            handle.readline()  # drop partial first line after seek
                        raw = handle.read().decode("utf-8", "replace")
                except OSError:
                    continue
                for line in raw.splitlines():
                    match = _LOG_LINE.match(line)
                    if not match:
                        continue
                    try:
                        ts = datetime.strptime(match.group(1), "%Y-%m-%d %H:%M:%S").timestamp()
                    except (ValueError, OSError, OverflowError):
                        continue
                    if ts <= 0:
                        continue
                    clean = self._redact_server(match.group(3))[:LOG_LINE_MAX]
                    loaded.append({"time": ts, "level": match.group(2), "text": clean})
        return list(loaded)

    def _append_log_file(self, ts, level, clean):
        one_line = " ".join(clean.splitlines())[:LOG_LINE_MAX]
        entry = f"{datetime.fromtimestamp(ts):%Y-%m-%d %H:%M:%S} [{level}] {one_line}\n"
        backup = self.state_dir / f"{LOG_FILE}.1"
        with self._log_file_lock:
            try:
                self.state_dir.mkdir(parents=True, exist_ok=True)
                try:
                    if self.log_path.is_file() and self.log_path.stat().st_size >= LOG_MAX_BYTES:
                        os.replace(self.log_path, backup)
                except OSError:
                    pass
                with open(self.log_path, "a", encoding="utf-8") as handle:
                    handle.write(entry)
                self._log_write_failed = False
            except OSError:
                self._log_write_failed = True

    @staticmethod
    def _request_error_kind(exc):
        if isinstance(exc, HTTPError):
            return f"HTTP {exc.code}"
        reason = exc.reason if isinstance(exc, URLError) and isinstance(exc.reason, OSError) else exc
        if isinstance(reason, ConnectTimeout):
            return "connect timed out"
        return network_error(exc)

    def _log_request_error(self, label, exc, started):
        elapsed = max(0.0, time.monotonic() - started)
        self.log(f"{label}失败：{self._request_error_kind(exc)}（{elapsed:.1f}s）", "warn")

    def _log_request_slow(self, label, started, threshold=None):
        limit = SLOW_REQUEST_SECONDS if threshold is None else threshold
        elapsed = max(0.0, time.monotonic() - started)
        if elapsed >= limit:
            self.log(f"{label}较慢（{elapsed:.1f}s）", "warn")

    def log(self, text, level="info"):
        clean = self._redact_server(text)
        lvl = level if level in ("info", "warn", "error") else "info"
        now = time.time()
        with self.lock:
            self.seq += 1
            self.logs.append({"seq": self.seq, "time": now, "text": clean, "level": lvl})
        self._append_log_file(now, lvl, clean)
        self.touch()

    def now(self):
        """The game's time (the server's times go by it): this computer's, as the game's time sync set it."""
        return time.time() + self.clock_offset

    def on_clock(self, offset):
        with self.lock:
            before, first = self.clock_offset, self.clock_synced is None
            self.clock_offset, self.clock_synced = offset, time.time()
        if abs(offset) >= CLOCK_TOLD and (first or abs(offset - before) >= CLOCK_TOLD):
            self.log(f"电脑时间比游戏{'慢' if offset > 0 else '快'}了 {abs(offset):.0f} 秒，倒计时已按游戏时间校准", "warn")
        elif abs(offset - before) >= 0.5:
            self.touch()

    def snapshot(self, notices_after=0, logs_after=0, chat_after=0):
        with self.lock:
            self._drop_expired()
            uploader = self.session and self.session.get("uploader")
            if uploader:
                self.totals = (uploader.uploaded, uploader.uploaded_at)
            stats = {"pending": uploader.queue.pending() if uploader and self.capture["state"] == "running" else None,
                     "uploaded": self.totals[0], "uploaded_at": self.totals[1],
                     "connections": uploader.connections() if uploader else 0}
            relogins = [entry for entry in (self.session or {}).get("relogin", {}).values() if entry[2]]
            capture_mode = (self.capture.get("backend")
                            if self.capture.get("state") in ("starting", "running") and self.capture.get("backend")
                            else self.capture_method()[0])
            update = dict(self.update) if self.update else None
            if update:
                if update.get("silent") and self.outdated_at is None:
                    update = None
                else:
                    update.pop("silent", None)
            if update and self.auto_restart_at is not None and self.auto_restart_version == update.get("version"):
                update["auto_restart_at"] = self.auto_restart_at
            has_live_coach = any(
                isinstance(self.accounts.get(t), dict) and self.accounts[t].get("live_coach") is True
                for t in self.tokens
            )
            settings_view = {"keep_running": self.settings["keep_running"], "phone_exit": self.settings["phone_exit"],
                             "autostart": winsys.autostart(), "autostart_available": winsys.autostart_command() is not None,
                             "dumpcap": self.find_dumpcap()[0], "dumpcap_picked": self._picked(),
                             "pktmon": bool(self.find_pktmon()), "capture_mode": capture_mode,
                             "capture_backend": self.settings.get("capture_backend", "auto"),
                             "in_temp_dir": winsys.running_from_temp(),
                             "window_missing": bool(winsys.window_missing_files()),
                             "windows": winsys.WINDOWS}
            if has_live_coach:
                settings_view["live_coach_renderer"] = self._live_coach_renderer_url()
            return {
                "version": self.version, "app_version": __version__, "site": site(),
                "relogin": {"short": relogins[0][1] if relogins else "",
                            "messages": [msg for _, _, messages in relogins for msg in messages]},
                "capture": dict(self.capture, lost=bool(uploader and uploader.lost_after_move()),
                                retrying=bool(uploader and uploader.failures + uploader.unanswered >= 2)),
                "stats": stats,
                "tokens": [self._account(token) for token in self.tokens],
                "hints": [dict(hint, token=mask(token)) for token, hint in self.hints.items()],
                "notices": [n for n in self.notices if n["seq"] > notices_after],
                "logs": [line for line in self.logs if line["seq"] > logs_after],
                "phone": self._phone_status(),
                "settings": settings_view,
                "update": update,
                "load_failed": self.load_failed,
                "updated": self._updated(),
                "notices_enabled": self.notices_enabled(),
                "notice_banner": None if self.notices_enabled() else self._notice_banner(),
                "notice_prefs": dict(self.notice_prefs),
                "chat": {**self.chat.view(chat_after), **self.chat_accounts()},
                "clock": {"offset": self.clock_offset, "synced": self.clock_synced},
                "recommend_progress": {k: dict(v) for k, v in self.recommend_progress.items()},
            }

    def _account(self, token):
        value = dict(self.accounts.get(token) or {"state": "checking"})
        if value.get("error"):
            value["error"] = redact(value["error"])
        if isinstance(value.get("bark"), dict):
            value["bark"] = self._push_view(value["bark"])
        value["token"] = mask(token)
        value["removable"] = self.removable(token)
        value["local_notify"] = self.local_notify_enabled(token)
        if self.session and value.get("state") == "ok":
            roles = self._role_ids(value)
            seen = self.session.get("activity", {})
            uploaded = max((r for r in roles if r in seen), key=seen.get, default=None)
            if uploaded is not None:
                value["uploaded_game"] = True
            if value["local_notify"] and self._status_notices_enabled(value):
                tap = self.session.get("taps", {}).get(token)
                role = uploaded or (roles[0] if roles else None)
                if tap and tap[1] in roles:
                    at, role, label, stamp, place = tap[:5]
                    wall = tap[5] if len(tap) > 5 else time.time() - (time.monotonic() - at)
                    seq = tap[6] if len(tap) > 6 else 0
                    age = time.monotonic() - at
                    value["received_tap"] = True
                    if age < 12:
                        value["tap"] = {"text": label, "at": wall, "role": role,
                                        "stamp": stamp, "place": place, **({"seq": seq} if seq else {})}
                if role is not None:
                    value["stream"] = self.session.get("streams", {}).get((token, role))
        return value

    @staticmethod
    def _push_view(binding):
        # A stable opaque value lets the window group accounts sharing a phone.
        result = dict(binding)
        address = result.pop("address", None)
        if address:
            result["binding"] = tag(address)
        if isinstance(result.get("android"), dict):
            result["android"] = {"topic": result["android"].get("topic")}
        if result.get("error"):
            result["error"] = redact(result["error"])
        return result

    def _muted_tags(self):
        saved = self.settings.get("local_notify_off")
        return {item for item in saved if isinstance(item, str)} if isinstance(saved, list) else set()

    def local_notify_enabled(self, token):
        """Whether notifications for `token` are shown on this computer (capture and phone push always stay on)."""
        with self.lock:
            return tag(token) not in self._muted_tags()

    @staticmethod
    def _status_notices_enabled(value):
        if not isinstance(value, dict):
            return False
        features = value.get("features")
        return isinstance(features, dict) and features.get("notices") is True

    def server_notices_enabled(self, token):
        with self.lock:
            value = self.accounts.get(token)
        return self._status_notices_enabled(value)

    def notices_enabled(self):
        """Whether any active account on this computer has notifications explicitly enabled.
        Defaults to False before online verification (fail-closed, matching live_coach)."""
        with self.lock:
            if not self.tokens:
                return False
            checked = [self.accounts.get(t) for t in self.tokens
                       if isinstance(self.accounts.get(t), dict)
                       and self.accounts[t].get("state") not in (None, "checking", "invalid")]
            return any(self._status_notices_enabled(v) for v in checked)

    def _notice_banner(self):
        with self.lock:
            for token in self.tokens:
                value = self.accounts.get(token)
                if isinstance(value, dict) and not self._status_notices_enabled(value):
                    text = value.get("notice_banner")
                    if isinstance(text, str) and text.strip():
                        return text.strip()
        return None

    def set_local_notify(self, index, enabled):
        """Turn desktop notifications on or off for one account on this computer only."""
        token = self._token(index)
        enabled = bool(enabled)
        token_tag = tag(token)
        if enabled:
            # Drop stale cursor files so re-enabling starts from the newest event instead of replaying muted history.
            key = hashlib.sha256(token.encode()).hexdigest()[:8]
            for path in self.state_dir.glob(f"notify-{key}*.json"):
                try:
                    path.unlink()
                except OSError:
                    pass
        with self.lock:
            muted = self._muted_tags()
            if enabled:
                muted.discard(token_tag)
            else:
                muted.add(token_tag)
                if self.session:
                    self.session.get("taps", {}).pop(token, None)
            if muted:
                self.settings["local_notify_off"] = sorted(muted)
            else:
                self.settings.pop("local_notify_off", None)
            self._write_settings()
            role = ((self.accounts.get(token) or {}).get("role") or {}).get("label") or mask(token)
        self.log(f"本机通知：已{'开启' if enabled else '关闭'} {role}"
                 + ("" if enabled else "（上报、手机中转和手机推送不受影响）"))
        self.touch()
        return {"local_notify": enabled}

    # settings ---------------------------------------------------------------------------

    def _read_settings(self):
        try:
            value = json.loads(self.settings_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            value = {}
        # phone_exit: the phone may play through this computer (relay.py). Always on since 2026-11-07
        # (the user: no switch, the phone page's steps are all a player needs); a saved "off" from
        # the switch is not kept.
        settings = {"keep_running": True, "capture_backend": "auto", **(value if isinstance(value, dict) else {})}
        if settings.get("capture_backend") not in ("auto", "dumpcap", "pktmon"):
            settings["capture_backend"] = "auto"
        settings["phone_exit"] = True
        return settings

    def set_window_safe(self, enabled):
        """Remember whether this computer needs GPU-disabled compatibility mode for the Electron window."""
        with self.lock:
            window = dict(self.settings.get("window") or {})
            if bool(window.get("safe")) == bool(enabled):
                return
            if enabled:
                window["safe"] = True
                self.settings["window"] = window
            else:
                window.pop("safe", None)
                if window:
                    self.settings["window"] = window
                else:
                    self.settings.pop("window", None)
            self._write_settings()

    def window_safe(self):
        with self.lock:
            return bool((self.settings.get("window") or {}).get("safe"))

    def set_setting(self, name, value):
        restart_capture = False
        if name == "autostart":
            winsys.set_autostart(bool(value))
        elif name == "keep_running":
            with self.lock:
                self.settings[name] = bool(value)
                self._write_settings()
        elif name == "capture_backend":
            choice = str(value or "auto").strip().lower()
            if choice not in ("auto", "dumpcap", "pktmon"):
                raise ValueError("不支持的抓包方式")
            if choice == "pktmon" and not (winsys.WINDOWS and self.find_pktmon()):
                raise ValueError("当前系统不支持 Windows 内置抓包")
            if choice == "dumpcap" and not self.find_dumpcap()[0]:
                raise ValueError("没有找到 Wireshark（dumpcap.exe），请先安装或手动选择")
            with self.lock:
                changed = self.settings.get("capture_backend", "auto") != choice
                self.settings["capture_backend"] = choice
                self._write_settings()
                restart_capture = bool(changed and self.tokens and not self.quit.is_set())
            if changed:
                labels = {"auto": "自动", "pktmon": "Windows 内置抓包", "dumpcap": "Wireshark（dumpcap）"}
                self.log(f"抓包方式已切换为：{labels[choice]}")
        else:
            raise ValueError(f"unknown setting {name}")
        self.touch()
        if restart_capture:
            threading.Thread(target=self.restart, name="switch-capture", daemon=True).start()

    def _updated(self):
        """{"version", "notes"} in the run of this version that first shows the notes kept before
        updating (a page asks for them), else None; marked shown then, so later starts say nothing."""
        kept = self.settings.get("update_notes")
        # Said once (2026-10-14 user: it was said at every start).
        if (self.updated is None and isinstance(kept, dict) and kept.get("version") == __version__
                and kept.get("notes") and not kept.get("shown")):
            self.updated = {"version": kept["version"], "notes": str(kept["notes"])}
            kept["shown"] = True
            self._write_settings()
        return self.updated

    def set_ui(self, key, value):
        """A setting of the window's page (the sound, a closed banner, …). Kept here, not in the
        page's own storage, which the program's new port at each start empties (2026-10-14 user:
        what was new was said at every start)."""
        if not isinstance(key, str) or not key or len(key) > 40 or len(json.dumps(value)) > 4000:
            raise ValueError("bad setting")
        with self.lock:
            self.settings.setdefault("ui", {})[key] = value
            self._write_settings()

    def _write_settings(self):
        self.settings_path.parent.mkdir(parents=True, exist_ok=True)
        self.settings_path.write_text(json.dumps(self.settings), encoding="utf-8")

    def _picked(self):
        try:
            return self.dumpcap_path.read_text(encoding="utf-8").strip() or None
        except OSError:
            return None

    def find_dumpcap(self):
        """(dumpcap or None, places looked at): ST_DUMPCAP, the one picked by hand, then the search."""
        picked = self._picked()
        return find_dumpcap([picked] if picked else [])

    def find_pktmon(self):
        return winpktmon.find_pktmon()

    def capture_method(self):
        """('dumpcap'|'pktmon'|'none', tool path or None, places looked at).

        Respects the player's explicit capture_backend setting ('pktmon' / 'dumpcap') when set;
        in 'auto' mode, prefers an existing working Wireshark + Npcap install (zero UAC) or an
        explicitly picked dumpcap, otherwise uses Windows' built-in PktMon.
        """
        explicit = bool(os.environ.get("ST_DUMPCAP") or self._picked())
        dumpcap, places = self.find_dumpcap()
        pref = self.settings.get("capture_backend", "auto")
        if pref == "pktmon" and winsys.WINDOWS:
            pktmon = self.find_pktmon()
            if pktmon:
                return "pktmon", pktmon, places
        if pref == "dumpcap":
            return ("dumpcap", dumpcap, places) if dumpcap else ("none", None, places)
        if explicit:
            return ("dumpcap", dumpcap, places) if dumpcap else ("none", None, places)
        if not winsys.WINDOWS:
            return ("dumpcap", dumpcap, places) if dumpcap else ("none", None, places)
        if dumpcap and winsys.npcap_installed():
            return "dumpcap", dumpcap, places
        pktmon = self.find_pktmon()
        if pktmon:
            return "pktmon", pktmon, places
        if dumpcap:
            return "dumpcap", dumpcap, places
        return "none", None, places

    def pick_dumpcap(self):
        chosen = winsys.pick_file("选择 Wireshark 文件夹里的 dumpcap.exe", ("dumpcap", "dumpcap.exe"))
        if not chosen:
            return None
        if Path(chosen).name.lower() != "dumpcap.exe":
            raise ValueError("请选择名字是 dumpcap.exe 的文件")
        self.dumpcap_path.parent.mkdir(parents=True, exist_ok=True)
        self.dumpcap_path.write_text(chosen, encoding="utf-8")
        self.log(f"以后使用 {chosen}")
        return chosen

    def forget_dumpcap(self):
        self.dumpcap_path.unlink(missing_ok=True)
        self.touch()

    # tokens -----------------------------------------------------------------------------

    def _save_tokens(self):
        if not vault.AVAILABLE:
            return
        try:
            if self.tokens:
                vault.save(self.vault_path, ",".join(self.tokens))
            else:
                vault.forget(self.vault_path)
        except OSError as exc:
            self.log(f"Token 没能保存：{exc}", "error")

    def _merge_saved(self):
        """Take in what is saved now, so adding a token never overwrites one this program has not
        seen (2026-11-09: a second program's save lost the player's first token). Under self.lock."""
        if not vault.AVAILABLE:
            return
        try:
            self.tokens = list(dict.fromkeys(self.tokens + client_tokens(vault.load(self.vault_path))))
        except SystemExit:  # nothing saved
            pass

    def join_public(self):
        """One click: request a default account directly from the server."""
        return self.add_token(None, public=True)

    def add_token(self, text, public=False):
        """Add the pasted tokens, or join with a pasted invitation code (the server gives a token).
        Returns what the server said about the joining, if any."""
        with self.lock:
            self._merge_saved()
        code = None if public else invite_code(text)
        joined = None
        if code or public:
            with self.lock:
                held = list(self.tokens)
            joined = self.server.join(code, held)
            text = joined["token"]
        try:
            new = tokens_in(text) or client_tokens(text)
        except SystemExit:
            raise ValueError("请粘贴已有的 Token 或邀请码。首次使用可直接点“一键加入”。")
        bad = [token for token in new if not token.startswith("sta_") or len(token) != 47]
        if bad:
            raise ValueError("没有识别到完整的 Token 或邀请码，请重新复制。首次使用可直接点“一键加入”。")
        with self.lock:
            added = [token for token in new if token not in self.tokens]
            if not added:
                return {"existing": True}
            self.tokens = list(dict.fromkeys(self.tokens + new))
            self._save_tokens()
            if self._chosen_prefs() is not None and added:  # given this computer's settings
                self._prefs_due(add=added)
        self.log(f"已添加 Token {', '.join(mask(token) for token in new)}")
        if joined:
            self.log(joined.get("text") or "已一键加入")
        self.restart(keep_capture=True)
        return {"joined": joined.get("text") if joined else None}

    def removable(self, token):
        """Whether the player may delete the account: a token the server no longer takes, or one
        the server says may go (it never claimed a role). A working account stays (2026-11-12
        user: new players deleted theirs to add it again, and then waited on the old one)."""
        account = self.accounts.get(token) or {}
        return account.get("state") == "invalid" or account.get("removable") is True

    def other_computer(self, token):
        """Whether this computer is one the account was added on later (the server's
        ``computer``): deleting the account here stops it on the server too."""
        computer = (self.accounts.get(token) or {}).get("computer")
        return isinstance(computer, dict) and computer.get("kind") in ("pc", "temp")

    def remove_token(self, index, restart=True):
        with self.lock:
            token = self._token(index)
            if not self.removable(token):
                raise ValueError("这个账号暂时不能删除，请在“账号”页查看当前状态。")
            stop = self.other_computer(token)
        if stop:
            # Its key stops on the server as well: nobody using this computer later can use the account.
            try:
                self.server.json("/v1/client/devices", token, {"stop": "this"}, timeout=10)
            except HTTPError as exc:
                if exc.code not in (401, 403, 404):  # already gone
                    self.log(f"服务器没停用这台电脑（HTTP {exc.code}），它会按时自动失效")
            except (OSError, ValueError) as exc:
                self.log(f"连不上服务器，没停用这台电脑（{type(exc).__name__}），它会按时自动失效")
        with self.lock:
            if token not in self.tokens:
                return
            self.tokens.remove(token)
            self.accounts.pop(token, None)
            self.progress.pop(token, None)
            self._phone_rejected.discard(token)
            self._phone_links.pop(token, None)
            self.hints.pop(token, None)
            muted = self._muted_tags()
            if tag(token) in muted:
                muted.discard(tag(token))
                if muted:
                    self.settings["local_notify_off"] = sorted(muted)
                else:
                    self.settings.pop("local_notify_off", None)
                self._write_settings()
            self._save_tokens()
        self.log(f"已删除 Token {mask(token)}")
        if restart:
            self.restart(keep_capture=True)

    def forget_temporary(self):
        """At closing: an internet cafe's account (the server's ``computer`` kind "temp") is deleted
        here and stopped there, and the local upload queue is cleared so that the computer's next
        user cannot read unsent frames or use the account."""
        with self.lock:
            temporary = [token for token in self.tokens
                         if ((self.accounts.get(token) or {}).get("computer") or {}).get("kind") == "temp"]
        removed = False
        for token in temporary:
            with self.lock:
                if token not in self.tokens:
                    continue
                index = self.tokens.index(token)
            try:
                self.remove_token(index, restart=False)
                removed = True
            except ValueError:
                pass
        if removed:
            with self.lock:
                remaining = list(self.tokens)
            queue_path = self.state_dir / "queue.sqlite"
            if queue_path.exists():
                try:
                    queue = upload.Queue(queue_path)
                    try:
                        queue.purge_for_removed(self.server.origin, remaining)
                    finally:
                        queue.close()
                except (OSError, upload.sqlite3.Error):
                    pass
            if not remaining:
                with self._log_file_lock:
                    for path in (self.log_path, self.state_dir / f"{LOG_FILE}.1"):
                        try:
                            path.unlink(missing_ok=True)
                        except OSError:
                            pass

    def stop_computer(self, index, device):
        """Another computer of the account stops (one added after this one; the server decides)."""
        if type(device) is not int:
            raise ValueError("没有这台电脑")
        token = self._token(index)
        try:
            value = self.server.json("/v1/client/devices", token, {"stop": device}, timeout=20)
        except HTTPError as exc:
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            raise ValueError(connection_message(exc)) from None
        with self.lock:
            if token in self.accounts and isinstance(value.get("computers"), list):
                self.accounts[token]["computers"] = value["computers"]
        self.log("已停用另一台电脑")
        self.touch()
        return {"text": "已停用那台电脑"}

    def _token(self, index):
        with self.lock:
            if not 0 <= index < len(self.tokens):
                raise ValueError("没有这个账号")
            return self.tokens[index]

    # the accounts' status and Bark --------------------------------------------------

    def latest_battle(self, index, role):
        """Read just the selected role's displayed time when the overview asks."""
        if type(role) is not int or not 0 < role < 2**53:
            raise ValueError("请选择角色")
        token = self._token(index)
        failed = "暂时读不到最新战报，请稍后再试"
        try:
            result = self.server.json(f"/v1/client/status?latest_battle={role}", token, timeout=10)
        except (OSError, ValueError):
            raise ValueError(failed) from None
        item = result.get("latest_battle") if isinstance(result, dict) else None
        if not isinstance(item, dict) or item.get("role") != role or "time" not in item:
            raise ValueError(failed)
        stamp = item["time"]
        if stamp is not None and (not isinstance(stamp, str) or not re.fullmatch(
                r"[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}", stamp)):
            raise ValueError(failed)
        if self._token(index) != token:
            raise ValueError("账号已变化，请重新选择")
        return {"time": stamp}

    @staticmethod
    def _role_ids(account):
        roles = account.get("roles")
        return [r["id"] for r in [account.get("role"), *(roles if isinstance(roles, list) else [])]
                if isinstance(r, dict) and type(r.get("id")) is int]

    def _milestone(self, token, bit):
        # Under self.lock. No coordinates, notice contents or role IDs in the receipt.
        done = self.progress.setdefault(token, [0, 0])
        if not done[0] & bit:
            done[0] |= bit
            self.poke.set()

    def on_activity(self, session, activity, stream_token=None):
        role, label = activity.get("role"), activity.get("tap")
        stamp = activity.get("tap_at", 0)  # Older upload replies have no timestamp.
        if type(role) is not int or role <= 0:
            return
        with self.lock:
            if session is not self.session or session["stop"].is_set():
                return
            now = time.monotonic()
            if stream_token is None:
                # Receiving a tap through another device is not proof this computer uploaded.
                seen = session.setdefault("activity", {})
                if role not in seen and len(seen) >= 128:
                    del seen[min(seen, key=seen.get)]
                seen[role] = now
            elif stream_token not in self.tokens or type(stamp) is not int or stamp <= 0:
                return
            for token, account in self.accounts.items():
                if stream_token is not None and stream_token != token:
                    continue
                if account.get("state") != "ok" or role not in self._role_ids(account):
                    continue
                if stream_token is None:
                    self._milestone(token, 1)
                if (not isinstance(label, str) or not label.strip() or type(stamp) is not int
                        or not self.local_notify_enabled(token) or not self._status_notices_enabled(account)):
                    continue
                # One slot per account. Merge the local reply and its stream echo in either order.
                taps = session.setdefault("taps", {})
                previous = taps.get(token)
                if previous and stamp and stamp <= previous[3]:
                    continue
                place = activity.get("tapped")
                if not isinstance(place, str) or not place.isascii() or not place.isdigit() or len(place) > 20:
                    place = None
                seq = session.get("tap_seq", 0) + 1
                session["tap_seq"] = seq
                taps[token] = (now, role, self._redact_server(label[:96]), stamp, place, time.time(), seq)
        self.touch()

    def on_stream(self, session, token, role, ready):
        with self.lock:
            if session is not self.session or session["stop"].is_set() or token not in self.tokens:
                return
            streams = session.setdefault("streams", {})
            if len(streams) >= 128 and (token, role) not in streams:
                streams.pop(next(iter(streams)))
            streams[token, role] = ready
        self.touch()

    def check_accounts(self, asked=False, *, due=None):
        newly_ok = phone_changed = False
        restored_tokens = []
        for token in list(self.tokens):
            if due is not None and token not in due:
                continue
            known = self.accounts.get(token) or {}
            # A rejected token stays rejected until the player acts (asked) or a long while passed.
            if (not asked and known.get("state") == "invalid"
                    and time.monotonic() - known.get("checked", 0) < INVALID_EVERY):
                continue
            try:
                with self.lock:
                    observed, sent = self.progress.get(token, (0, 0))
                pending = observed & ~sent
                path = "/v1/client/status"
                if pending:
                    path += "?progress=" + {1: "upload", 2: "notice", 3: "both"}[pending]
                try:
                    value = self.server.json(path, token, timeout=20)
                except HTTPError as exc:
                    if not pending or exc.code != 404:
                        raise
                    exc.close()
                    value = self.server.json("/v1/client/status", token, timeout=20)
                if not isinstance(value, dict) or not isinstance(value.get("approved"), bool):
                    raise ValueError("invalid account status")
                # A problem the server names comes first (a role another token holds, another
                # NetEase account): the game's data is not uploaded.
                state = "problem" if value.get("problem") else (
                    "ok" if value.get("approved") and value.get("role") else (
                        "pending" if not value.get("approved") else "no_role"))
                value = dict(value, state=state)
            except HTTPError as exc:
                value = {"state": "invalid", "checked": time.monotonic()} if exc.code == 401 else dict(
                    self.accounts.get(token) or {}, state="offline", error=server_error(exc))
            except (OSError, ValueError) as exc:
                value = dict(self.accounts.get(token) or {}, state="offline", error=connection_message(exc))
            with self.lock:
                if token in self.tokens:
                    # A new device of this account asks whether it is the player's:
                    # a desktop banner the first time, the question itself on the accounts page.
                    if value.get("confirm") and not known.get("confirm") and self._status_notices_enabled(value):
                        self._add_banner({"title": value["confirm"].get("title") or "有新设备要接手你的账号",
                                          "body": "打开本程序的“账号”页回答是不是你本人。"})
                    if value.get("state") == "ok" and known.get("state") != "ok":
                        newly_ok = True
                    was_notices_on = self._status_notices_enabled(known)
                    now_notices_on = self._status_notices_enabled(value)
                    known_features = known.get("features")
                    was_explicitly_off = isinstance(known_features, dict) and known_features.get("notices") is False
                    if (was_explicitly_off
                            and now_notices_on
                            and value.get("state") not in ("offline", "invalid")):
                        restored_tokens.append(token)
                    was_rejected = token in self._phone_rejected
                    if value["state"] == "invalid":
                        self._phone_rejected.add(token)
                    elif value["state"] != "offline":
                        self._phone_rejected.discard(token)
                    phone_changed |= (was_rejected != (token in self._phone_rejected)) or (was_notices_on != now_notices_on)
                    if value.get("state") == "ok":
                        if pending and value.pop("progress_ok", False) and token in self.progress:
                            self.progress[token][1] |= pending
                        if self.session:
                            if any(r in self.session.get("activity", {}) for r in self._role_ids(value)):
                                self._milestone(token, 1)
                            uploader = self.session.get("uploader")
                            if known.get("state") == "pending" and uploader and hasattr(uploader, "approved"):
                                uploader.approved.set()
                                uploader.queued.set()
                    self.accounts[token] = value
        if restored_tokens:
            for token in restored_tokens:
                key = hashlib.sha256(token.encode()).hexdigest()[:8]
                for path in self.state_dir.glob(f"notify-{key}*.json"):
                    try:
                        path.unlink()
                    except OSError:
                        pass
            with self.lock:
                uploader = self.session and self.session.get("uploader")
            if uploader and hasattr(uploader, "reset_policy"):
                uploader.reset_policy()
        if not self.notices_enabled():
            with self.lock:
                self.notices.clear()
                self.banners.clear()
        if newly_ok or phone_changed:
            self._wake_exits()
        self.touch()
        with self.lock:
            need_prefs = (asked or newly_ok or bool(restored_tokens)
                          or self.notice_prefs.get("values") is None
                          or bool(self._prefs_due())
                          or self._last_prefs_sync is None
                          or time.monotonic() - self._last_prefs_sync >= PREFS_EVERY)
        if need_prefs:
            self.sync_notice_prefs()

    # notice settings ----------------------------------------------------------------

    def _chosen_prefs(self):
        value = self.settings.get("notice_prefs")
        return value if isinstance(value, dict) else None

    def _prefs_due(self, add=()):
        """The tags of the tokens still to be given the player's choice (kept in settings.json)."""
        due = self.settings.get("notice_prefs_due")
        due = set(due) if isinstance(due, list) else set()
        if add and not {tag(t) for t in add} <= due:
            due |= {tag(t) for t in add}
            self.settings["notice_prefs_due"] = sorted(due)
            self._write_settings()
        return due

    def _prefs_request(self, token, body=None):
        """The server's settings page for a token (saving `body` first); ValueError says why not."""
        try:
            value = self.server.json(PREFS, token, body, timeout=20)
        except HTTPError as exc:
            if exc.code == 404:
                raise ValueError("暂时无法读取提醒设置，请稍后重试")
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            raise ValueError(connection_message(exc)) from None
        if not isinstance(value, dict) or not isinstance(value.get("values"), dict):
            raise ValueError("未能确认提醒设置，请稍后重新读取")
        return value

    def sync_notice_prefs(self):
        """Read the settings page; send the player's choice only to the tokens still due it (added
        here since, or not reached when it was made). The first token's settings are shown, and
        kept as this computer's choice: one made elsewhere is followed, not undone."""
        with self.prefs_lock:
            self._sync_notice_prefs()
        self._last_prefs_sync = time.monotonic()
        self.touch()

    def _sync_notice_prefs(self):
        with self.lock:
            chosen, due = self._chosen_prefs(), self._prefs_due()
        page, errors, left = None, [], set()  # left: the tags still due after this look
        for token in list(self.tokens):
            acct = self.accounts.get(token) or {}
            if acct.get("state") == "invalid" or not self._status_notices_enabled(acct):
                continue
            send = chosen is not None and tag(token) in due
            try:
                value = self._prefs_request(token, {"values": chosen} if send else None)
                page = page or value
            except ValueError as exc:
                errors.append(f"{mask(token)}：{redact(exc)}")
                if send:
                    left.add(tag(token))
        with self.lock:
            current = self._prefs_due()
            left |= current - due  # a token added here meanwhile is still due the choice
            if left != current:  # sent, or a token gone or no longer valid
                self.settings["notice_prefs_due"] = sorted(left)
                self._write_settings()
            if page is not None:
                self.notice_prefs = {"note": page.get("note"), "groups": page.get("groups"),
                                     "values": page["values"], "error": None}
                if not left and page["values"] != chosen:
                    self.settings["notice_prefs"] = page["values"]
                    self._write_settings()
            self.notice_prefs["error"] = "；".join(errors) or None

    def set_notice_pref(self, key, value, *, report=False):
        """The player changed one setting: saved here and given to every token."""
        with self.prefs_lock:
            values = self._set_notice_pref(key, value)
            if report:
                values = {"values": values, "partial": bool(self.notice_prefs.get("error"))}
        self.touch()
        return values

    def _set_notice_pref(self, key, value):
        with self.lock:
            values = dict(self.notice_prefs.get("values") or {})
        if not isinstance(key, str) or key not in values:
            raise ValueError("没有这个设置")
        values[key] = value
        page, errors, failed = None, [], []
        for token in list(self.tokens):
            acct = self.accounts.get(token) or {}
            if acct.get("state") == "invalid" or not self._status_notices_enabled(acct):
                continue
            try:
                page = self._prefs_request(token, {"values": values})
            except ValueError as exc:
                errors.append(f"{mask(token)}：{redact(exc)}")
                failed.append(token)
        if page is None:
            raise ValueError("没能保存：" + ("；".join(errors) or "没有可用的账号"))
        with self.lock:
            self.settings["notice_prefs"] = page["values"]
            self.settings["notice_prefs_due"] = sorted({tag(t) for t in failed})  # retried each minute
            self._write_settings()
            self.notice_prefs = {"note": page.get("note"), "groups": page.get("groups"), "values": page["values"],
                                 "error": ("有账号没保存上，稍后自动重试：" + "；".join(errors)) if errors else None}
        return page["values"]

    def _bark(self, method, path, index, body=None):
        token = self._token(index)
        try:
            with self.server.open(path, token, body if method == "POST" else None, timeout=40,
                                  method=method) as response:
                value = json.load(response)
        except HTTPError as exc:
            fallback = "请在 Bark 的服务器列表重新复制地址和 Key，再粘贴到这里。" if (
                exc.code == 400 and isinstance(body, dict) and "address" in body) else None
            raise ValueError(server_error(exc, fallback)) from None
        except OSError as exc:
            raise ValueError(connection_message(exc)) from None
        if not isinstance(value, dict) or not isinstance(value.get("bound"), bool):
            raise ValueError("未能确认手机推送状态，请重新打开“手机”页查看。")
        with self.lock:
            if token in self.accounts:
                self.accounts[token]["bark"] = value
        self.touch()
        return self._push_view(value)

    def rejoin_answer(self, index, answer):
        """Whether the new device asking for this account (/v1/client/status ``confirm``) is the
        player's: the server replaces this token with it ("yes") or turns it away ("no")."""
        if answer not in ("yes", "temp", "no"):  # "temp": yes, an internet cafe's computer
            raise ValueError("回答无效")
        token = self._token(index)
        try:
            value = self.server.json("/v1/client/rejoin", token, {"answer": answer}, timeout=20)
        except HTTPError as exc:
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            raise ValueError(connection_message(exc)) from None
        with self.lock:
            if token in self.accounts:
                self.accounts[token].pop("confirm", None)
        self.log(str(value.get("text") or "已回答"))
        self.poke.set()  # this token stops at once when it was "yes": the accounts are looked at again
        self.touch()
        return {"text": value.get("text")}

    def bark_bind(self, index, address):
        return self._bark("POST", "/v1/client/bark", index, {"address": str(address or "")})

    def ntfy_bind(self, index):
        """An Android phone: the server gives the token a topic on its ntfy server, and how to subscribe."""
        return self._bark("POST", "/v1/client/bark", index, {"kind": "ntfy"})

    def bark_copy(self, index, source_index):
        """Reuse another local token's phone push binding (Bark or ntfy) on the server."""
        target = self._token(index)
        source = self._token(source_index)
        if target == source:
            raise ValueError("请选择本机另一个账号")
        try:
            with self.server.open("/v1/client/bark", f"{target},{source}", {"copy": True},
                                  timeout=40, method="POST") as response:
                value = json.load(response)
        except HTTPError as exc:
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            raise ValueError(connection_message(exc)) from None
        with self.lock:
            if target in self.accounts:
                self.accounts[target]["bark"] = value
        self.touch()
        return self._push_view(value)

    def bark_unbind(self, index):
        return self._bark("DELETE", "/v1/client/bark", index)

    def bark_test(self, index):
        return self._bark("POST", "/v1/client/bark/test", index, {})

    # the server's pages (玩家信息) ----------------------------------------------------

    def personal(self, index, page, query=None, role=None):
        """One of the server's pages (玩家信息), as it made it. `query`: the name typed, the page's
        filters and page number ({name: text or number}), sent along as they are."""
        token = self._token(index)
        if page not in PERSONAL_PAGES:
            raise ValueError("没有这个页面")
        query = {str(key)[:20]: str(value)[:40] for key, value in (query or {}).items()
                 if isinstance(value, (str, int)) and not isinstance(value, bool)} if isinstance(query, dict) else {}
        if isinstance(role, int) and not isinstance(role, bool) and role > 0:
            query["role"] = str(role)
        path = PERSONAL + page + ("?" + urlencode(sorted(query.items())[:10]) if query else "")
        label = "配队推荐" if page == "recommend" else "玩家查询"
        started = time.monotonic()
        try:
            value = self.server.json(path, token, timeout=30)
        except HTTPError as exc:
            self._log_request_error(label, exc, started)
            if exc.code == 404:
                raise ValueError("服务器还不支持这个页面")
            if exc.code == 403:
                raise ValueError("当前账号无法查看所选角色，请在“账号”页核对绑定。若还没登录，请先在电脑上登录游戏。")
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error(label, exc, started)
            raise ValueError(connection_message(exc)) from None
        self._log_request_slow(label, started)
        if not isinstance(value, dict):
            raise ValueError("服务器的回复不对")
        return value

    def query_share(self, index, op=None):
        """Read or manage the standalone read-only mobile player-query link for this account."""
        token = self._token(index)
        if op is not None and op not in ("ensure", "reset", "revoke"):
            raise ValueError("不支持的操作")
        started = time.monotonic()
        try:
            body = {"action": op} if op is not None else None
            value = self.server.json(QUERY_SHARE, token, body, timeout=15)
        except HTTPError as exc:
            self._log_request_error("手机查询链接", exc, started)
            if exc.code == 403:
                raise ValueError("请先在电脑上登录一次游戏，再使用手机链接功能。") from None
            if exc.code == 404:
                raise ValueError("当前账号暂不支持生成手机查询链接") from None
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error("手机查询链接", exc, started)
            raise ValueError(connection_message(exc)) from None
        if not isinstance(value, dict):
            raise ValueError("服务器的回复不对")
        raw_url = value.get("url")
        safe_url = None
        if isinstance(raw_url, str) and raw_url.startswith("https://") and not any(c.isspace() or ord(c) < 32 for c in raw_url):
            if urlsplit(raw_url).netloc:
                safe_url = raw_url
        has_link = bool(value.get("has_link") and safe_url)
        created = value.get("created_at") if isinstance(value.get("created_at"), str) else None
        return {"has_link": has_link, "url": safe_url if has_link else None, "created_at": created if has_link else None}

    EXPORTS = {"players": "玩家信息.xlsx", "attendance": "考勤表.xlsx"}

    def export_players(self, index):
        return self.export(index, "players")

    def _export_initial_dir(self):
        """Default folder for the export save dialog: last user-chosen folder (never state_dir), else Desktop/Downloads/home."""
        state_resolved = self.state_dir.resolve()
        saved = self.settings.get("export_dir")
        if isinstance(saved, str) and saved.strip():
            candidate = Path(saved)
            try:
                if candidate.is_dir() and not candidate.resolve().is_relative_to(state_resolved):
                    return candidate
            except OSError:
                pass
        for folder in (Path.home() / "Desktop", Path.home() / "Downloads", Path.home()):
            if folder.is_dir():
                return folder
        return Path.home()

    def export(self, index, kind="players", role=None):
        """The 查询 page's exports: 导出玩家信息 (the enemy players of our alliance's reports this season),
        导出考勤表 (`kind` attendance: the alliance's siege attendance), letting the user choose where to
        save the workbook -> {"path", "players"} or {"cancelled": True}."""
        token = self._token(index)
        if kind not in self.EXPORTS:
            raise ValueError("不支持的导出")
        params = {}
        if kind != "players":
            params["kind"] = kind
        if isinstance(role, int) and not isinstance(role, bool) and role > 0:
            params["role"] = str(role)
        label = "导出考勤表" if kind == "attendance" else "导出玩家信息"
        started = time.monotonic()
        try:
            value = self.server.json(PERSONAL + "export" + ("?" + urlencode(sorted(params.items())) if params else ""), token, timeout=90)
        except HTTPError as exc:
            self._log_request_error(label, exc, started)
            if exc.code == 404:
                raise ValueError("服务器还不支持导出")
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error(label, exc, started)
            raise ValueError(connection_message(exc)) from None
        self._log_request_slow(label, started, SLOW_EXPORT_SECONDS)
        if not isinstance(value, dict) or not isinstance(value.get("xlsx"), str):
            raise ValueError("服务器的回复不对")
        data = base64.b64decode(value["xlsx"])
        name = "".join("_" if ch in '\\/:*?"<>|' or ord(ch) < 32 else ch
                       for ch in page_content(str(value.get("filename") or self.EXPORTS[kind])))[:120]
        if not name.lower().endswith(".xlsx"):
            name += ".xlsx"
        initial_dir = self._export_initial_dir()
        try:
            chosen = winsys.save_file("选择保存位置", name, ("Excel 工作簿", "*.xlsx"),
                                      initial_dir=initial_dir, default_ext="xlsx")
        except FileNotFoundError:
            path = initial_dir / name
            stem, number = path.stem, 1
            while path.exists():
                number += 1
                path = initial_dir / f"{stem} ({number}).xlsx"
        except OSError as exc:
            self.log(f"无法打开保存对话框：{network_error(exc)}", "warn")
            raise ValueError("无法选择保存位置，请重试。仍有问题时请在“诊断”页查看日志。") from None
        else:
            if not chosen:
                return {"cancelled": True}
            path = Path(chosen)
            if not path.suffix:
                path = path.with_suffix(".xlsx")
        try:
            path.write_bytes(data)
        except OSError as exc:
            self.log(f"导出时保存失败：{network_error(exc)}", "warn")
            raise ValueError("保存失败。请关闭已打开的同名文件，检查磁盘空间或换个文件夹再试。") from None
        try:
            if not path.parent.resolve().is_relative_to(self.state_dir.resolve()):
                with self.lock:
                    self.settings["export_dir"] = str(path.parent)
                    self._write_settings()
        except OSError:
            pass
        try:
            winsys.open_folder(path.parent)
        except OSError:
            pass
        return {"path": str(path), "players": value.get("players")}

    # the phone through this computer (relay.py) -----------------------------------

    def phone(self, index, reset=False, status=False, part=None):
        """The server's phone page for the account (nodes with QR codes, the rule, the steps), as
        it made it; `part` only some of it: "guide" the steps, "node" / "rules" / "sub" a step's
        QR code (the page asks for what it shows); `reset` asks for a new key first (the whole
        page); `status` only what the relays saw of the phone (the connect step's check).
        Nothing of it is logged."""
        token = self._token(index)
        only = "status" if status else part if part in PHONE_PARTS else None
        path = PHONE + ("/reset" if reset else f"?only={only}" if only else "")
        if only in {"node", "sub"}:
            path += "&pick=1"
        value = self._phone_ask(path, token, reset, 30)
        if only in {"node", "sub"} and value.get("candidates"):
            from .node_selection import candidates, choose
            elapsed, host = choose(candidates(value))
            value = self._phone_ask(PHONE + "?" + urlencode({"only": only, "node": host}), token, False, 15)
            value["selection"] = {"ms": round(elapsed * 1000)}
        if reset and not value.get("problem"):
            self.log("已重置手机配置，请在手机上重新扫码")
        if reset or only in {"node", "sub"}:
            self._wake_exits()
        # Only QR images and opaque handles go to the page. A reset or account
        # change must not silently make an old button copy a different link.
        page = {k: value[k] for k in ("problem", "guide", "selection", "status") if k in value}
        if isinstance(page.get("problem"), str):
            page["problem"] = redact(page["problem"])

        def image(row, field):
            item = {"qr": row.get("qr")}
            link = row.get(field)
            if isinstance(link, str) and link:
                handle = tag(link)
                links.pop(handle, None)
                links[handle] = link
                if len(links) > 12:  # keep true LRU across android_app / node / rules / sub refreshes
                    del links[next(iter(links))]
                item["copy"] = handle
            return item

        with self.lock:
            if token not in self.tokens:
                raise ValueError("没有这个账号")
            links = self._phone_links.setdefault(token, {})
            if reset:
                links.clear()
            nodes = value.get("nodes")
            if isinstance(nodes, list) and nodes and isinstance(nodes[0], dict):
                page["nodes"] = [image(nodes[0], "link")]
            if isinstance(value.get("rules"), dict):
                page["rules"] = image(value["rules"], "link")
            if isinstance(value.get("android"), dict):
                page["android"] = image(value["android"], "sub")
            if isinstance(value.get("android_app"), dict):
                raw = value["android_app"]
                item = {k: raw[k] for k in ("name", "title", "subtitle", "steps", "note", "guide_url") if k in raw}
                item.update(image(raw, "url"))
                page["android_app"] = item
        return page

    def phone_copy(self, index, handle):
        """Resolve the selected phone link only after the player clicks Copy."""
        with self.lock:
            token = self._token(index)
            if handle == "push":
                binding = self.accounts.get(token, {}).get("bark") or {}
                link = (binding.get("android") or {}).get("server")
            else:
                link = self._phone_links.get(token, {}).get(handle) if isinstance(handle, str) else None
            if not isinstance(link, str) or not link:
                raise ValueError("请刷新后再复制")
            return link

    def _live_coach_token(self, index=None):
        with self.lock:
            if index is not None:
                token = self._token(index)
                if (self.accounts.get(token) or {}).get("live_coach") is not True:
                    raise ValueError("该账号未开通该功能")
                return token
            token = next((t for t in self.tokens if (self.accounts.get(t) or {}).get("live_coach") is True), None)
        if not token:
            raise ValueError("当前账号未开通该功能")
        return token

    def open_live_coach(self, index=None, mode=None):
        """Request a short-lived launch URL for an account that has the tool enabled.
        When mode == 'mobile', also returns a single-use 6-digit pairing code for standalone mobile view."""
        token = self._live_coach_token(index)
        started = time.monotonic()
        body = {"mode": "mobile"} if mode == "mobile" else {}
        try:
            value = self.server.json("/v1/client/live-coach/open", token, body=body, timeout=15)
        except HTTPError as exc:
            if exc.code >= 500:
                self._log_request_error("打开工作台", exc, started)
            if exc.code == 404:
                raise ValueError("当前账号未开通该功能") from None
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error("打开工作台", exc, started)
            raise ValueError(connection_message(exc)) from None
        url = value.get("url") if isinstance(value, dict) else None
        parsed_url = urlsplit(url) if isinstance(url, str) else None
        if not parsed_url or parsed_url.scheme != "https" or parsed_url.path != "/live":
            raise ValueError("服务返回异常，请稍后再试")
        title = value.get("title") if isinstance(value.get("title"), str) else "工作台"
        key = value.get("key") if isinstance(value.get("key"), str) else ""
        layout = value.get("layout") if value.get("layout") in ("portrait", "classic43", "landscape") else "landscape"
        out = {"url": url, "title": title, "key": key, "layout": layout}
        if mode == "mobile":
            pair_code = value.get("pair_code") if isinstance(value.get("pair_code"), str) else ""
            pair_url = value.get("pair_url") if isinstance(value.get("pair_url"), str) else ""
            mobile_url = value.get("mobile_url") if isinstance(value.get("mobile_url"), str) else ""
            parsed_pair = urlsplit(pair_url) if pair_url else None
            parsed_mob = urlsplit(mobile_url) if mobile_url else None
            out["mode"] = "mobile"
            out["pair_code"] = pair_code
            out["pair_expires_in"] = int(value.get("pair_expires_in") or 120)
            if parsed_pair and parsed_pair.scheme == "https" and parsed_pair.path == "/live":
                out["pair_url"] = pair_url
            if parsed_mob and parsed_mob.scheme == "https" and parsed_mob.path == "/live":
                out["mobile_url"] = mobile_url
        return out

    def live_coach_remote_poll(self, index, *, rev=None, state_seq=None, wait=None, history=None, online=None):
        """Poll or long-poll (up to 25s) latest canvas playback state & authoritative queues."""
        token = self._live_coach_token(index)
        params = {}
        eff_wait = 0
        if isinstance(rev, int) and not isinstance(rev, bool):
            params["rev"] = str(rev)
        if isinstance(state_seq, int) and not isinstance(state_seq, bool):
            params["state_seq"] = str(state_seq)
        if isinstance(wait, int) and not isinstance(wait, bool):
            eff_wait = max(0, min(25, wait))
            params["wait"] = str(eff_wait)
        if history is not None:
            params["history"] = "1" if history else "0"
        if online is not None:
            params["online"] = "1" if online else "0"
        path = "/v1/client/live-coach/remote"
        if params:
            path = f"{path}?{urlencode(params)}"
        started = time.monotonic()
        try:
            value = self.server.json(path, token, timeout=max(12, eff_wait + 12))
        except HTTPError as exc:
            if exc.code >= 500:
                self._log_request_error("同步远程工作台", exc, started)
            if exc.code == 404:
                raise ValueError("当前账号未开通该功能") from None
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error("同步远程工作台", exc, started)
            raise ValueError(connection_message(exc)) from None
        if not isinstance(value, dict):
            raise ValueError("服务返回异常，请稍后再试")
        return value

    def live_coach_queue(self, index, body):
        """Direct queue mutation on server (note/promote/skip/requeue/remove_friend/goal/reset/delete_card)."""
        if not isinstance(body, dict) or not isinstance(body.get("action"), str) or not body["action"].strip():
            raise ValueError("无效的队列操作")
        token = self._live_coach_token(index)
        started = time.monotonic()
        try:
            value = self.server.json(
                "/v1/client/live-coach/queue",
                token,
                body=body,
                timeout=15,
            )
        except HTTPError as exc:
            if exc.code >= 500:
                self._log_request_error("更新工作台队列", exc, started)
            if exc.code == 404:
                raise ValueError("当前账号未开通该功能") from None
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error("更新工作台队列", exc, started)
            raise ValueError(connection_message(exc)) from None
        if not isinstance(value, dict):
            raise ValueError("服务返回异常，请稍后再试")
        return value

    def live_coach_recommend(self, index, *, card=None, top=None, wander=None, view=None, must=None, try_target=None):
        """Direct recommendation fetch on server for unified client-controlled canvas rendering."""
        token = self._live_coach_token(index)
        params = {}
        if isinstance(card, str) and card.strip():
            params["card"] = card.strip()[:64]
        if isinstance(top, int) and not isinstance(top, bool) and top in (3, 4, 5):
            params["top"] = str(top)
        if isinstance(wander, bool):
            params["wander"] = "1" if wander else "0"
        if isinstance(view, str) and view in ("roster", "gap"):
            params["view"] = view
        if isinstance(must, int) and not isinstance(must, bool) and must > 0:
            params["must"] = str(must)
        if isinstance(try_target, str) and try_target.strip():
            params["try"] = try_target.strip()[:16]
        path = "/v1/client/live-coach/recommend"
        if params:
            path = f"{path}?{urlencode(params)}"
        started = time.monotonic()
        try:
            value = self.server.json(path, token, timeout=18)
        except HTTPError as exc:
            if exc.code == 403:
                try:
                    raw_err = exc.read(16 * 1024)
                    parsed_err = json.loads(raw_err.decode("utf-8", "replace"))
                    if isinstance(parsed_err, dict) and parsed_err.get("outside_window"):
                        return parsed_err
                except Exception:
                    pass
            if exc.code >= 500:
                self._log_request_error("读取工作台配将", exc, started)
            if exc.code == 404:
                raise ValueError("当前账号未开通该功能") from None
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error("读取工作台配将", exc, started)
            raise ValueError(connection_message(exc)) from None
        if not isinstance(value, dict):
            raise ValueError("服务返回异常，请稍后再试")
        return value

    def live_coach_remote_cmd(self, index, cmd):
        """Send one remote control command to an active mobile/external canvas."""
        if not isinstance(cmd, dict) or not isinstance(cmd.get("type"), str) or not cmd.get("type").strip():
            raise ValueError("无效的操作指令")
        token = self._live_coach_token(index)
        started = time.monotonic()
        try:
            value = self.server.json(
                "/v1/client/live-coach/remote",
                token,
                body={"cmd": cmd},
                timeout=10,
            )
        except HTTPError as exc:
            if exc.code >= 500:
                self._log_request_error("发送远程指令", exc, started)
            if exc.code == 404:
                raise ValueError("当前账号未开通该功能") from None
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error("发送远程指令", exc, started)
            raise ValueError(connection_message(exc)) from None
        if not isinstance(value, dict):
            raise ValueError("服务返回异常，请稍后再试")
        return value

    def live_coach_info(self, index):
        """Fetch tool status and daily schedule for an enabled account."""
        token = self._live_coach_token(index)
        started = time.monotonic()
        try:
            value = self.server.json("/v1/client/live-coach/info", token, timeout=15)
        except HTTPError as exc:
            if exc.code >= 500:
                self._log_request_error("读取工作台", exc, started)
            if exc.code == 404:
                raise ValueError("当前账号未开通该功能") from None
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error("读取工作台", exc, started)
            raise ValueError(connection_message(exc)) from None
        if not isinstance(value, dict):
            raise ValueError("服务返回异常，请稍后再试")
        return value

    def _live_coach_renderer_url(self):
        raw = self.settings.get("live_coach_renderer")
        if isinstance(raw, str) and raw.strip():
            try:
                return normalize_lan_renderer_url(raw, own_port=self.own_port)
            except ValueError:
                pass
        env_raw = os.environ.get("ST_REMOTE_RENDERER")
        if env_raw and env_raw.strip():
            try:
                return normalize_lan_renderer_url(env_raw, own_port=self.own_port)
            except ValueError:
                pass
        return ""

    def live_coach_renderer_set(self, url):
        """Save or clear optional private-LAN external renderer base URL."""
        self._live_coach_token(None)
        clean = normalize_lan_renderer_url(url, own_port=self.own_port)
        with self.lock:
            if clean:
                self.settings["live_coach_renderer"] = clean
            else:
                self.settings.pop("live_coach_renderer", None)
            self._write_settings()
        self.touch()
        return {"url": clean}

    def _lan_renderer_request(self, base_url, path, body=None, timeout=15):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        headers = {"Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(
            f"{base_url}{path}",
            data=data,
            headers=headers,
            method="POST" if data is not None else "GET",
        )
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirectHandler())
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read(256 * 1024)
        except HTTPError as exc:
            try:
                err_data = json.loads(exc.read(16 * 1024).decode("utf-8", "replace"))
                err_msg = err_data.get("error") if isinstance(err_data, dict) else ""
            except Exception:
                err_msg = ""
            raise ValueError(err_msg or f"外置渲染服务返回错误（HTTP {exc.code}）") from None
        except (URLError, OSError, TimeoutError):
            raise ValueError("连不上局域网渲染服务，请确认已启动且在同一局域网") from None
        try:
            parsed = json.loads(raw.decode("utf-8", "replace"))
        except ValueError:
            raise ValueError("外置渲染服务返回格式异常") from None
        if not isinstance(parsed, dict):
            raise ValueError("外置渲染服务返回格式异常")
        return parsed

    def live_coach_renderer_start(self, index, layout=None, preview=None):
        """Issue a short-lived launch URL and instruct the configured LAN renderer to start directly without pairing code."""
        self._live_coach_token(index)
        with self.lock:
            base_url = self._live_coach_renderer_url()
        if not base_url:
            raise ValueError("请先配置局域网渲染服务地址")
        opened = self.open_live_coach(index)
        eff_layout = layout if layout in ("landscape", "classic43", "portrait") else (opened.get("layout") or "landscape")
        payload = {"layout": eff_layout, "open_url": opened["url"]}
        if isinstance(preview, bool):
            payload["preview"] = preview
        res = self._lan_renderer_request(base_url, "/api/start", body=payload, timeout=20)
        if res.get("ok") is False:
            raise ValueError(str(res.get("error") or "启动外置渲染失败"))
        raw_view = str(res.get("view_url") or "").strip()
        safe_view = ""
        if raw_view:
            p_base = urlsplit(base_url)
            p_view = urlsplit(raw_view)
            if (p_view.scheme == "http" and p_view.hostname == p_base.hostname and p_view.port == p_base.port
                    and p_view.path == "/view" and not p_view.query and not p_view.fragment):
                safe_view = f"{base_url}/view"
        resp_layout = res.get("layout") if res.get("layout") in ("landscape", "classic43", "portrait") else eff_layout
        raw_w = res.get("width")
        raw_h = res.get("height")
        width = int(raw_w) if isinstance(raw_w, int) and 320 <= raw_w <= 7680 else 0
        height = int(raw_h) if isinstance(raw_h, int) and 240 <= raw_h <= 4320 else 0
        return {
            "ok": True,
            "view_url": safe_view,
            "layout": resp_layout,
            "width": width,
            "height": height,
            "title": opened.get("title") or "工作台",
            "key": opened.get("key") or "",
            "output_mode": str(res.get("output_mode") or "webrtc"),
        }

    def live_coach_renderer_stop(self, index):
        """Stop the configured LAN renderer to release GPU/resources."""
        self._live_coach_token(index)
        with self.lock:
            base_url = self._live_coach_renderer_url()
        if not base_url:
            return {"ok": True}
        res = self._lan_renderer_request(base_url, "/api/stop", body={}, timeout=6)
        if res.get("ok") is False:
            raise ValueError(str(res.get("error") or "停止外置渲染失败"))
        return {"ok": True}

    def live_coach_bgm(self, op="status"):
        """Query or switch tracks on the configured private-LAN renderer's optional BGM player."""
        self._live_coach_token(None)
        with self.lock:
            base_url = self._live_coach_renderer_url()
        if not base_url:
            return {"available": False}
        action = str(op or "status").strip().lower()
        if action not in ("status", "next", "prev", "toggle"):
            raise ValueError("不支持的音乐操作")
        path = "/api/bgm" if action == "status" else f"/api/bgm/{action}"
        body = None if action == "status" else {}
        try:
            res = self._lan_renderer_request(base_url, path, body=body, timeout=4)
        except ValueError:
            if action == "status":
                return {"available": False}
            raise
        if res.get("ok") is False:
            if action == "status":
                return {"available": False}
            raise ValueError(str(res.get("error") or "切换音乐失败"))
        count = int(res.get("count") or 0) if isinstance(res.get("count"), int) else 0
        return {
            "available": True,
            "playing": bool(res.get("playing")),
            "paused": bool(res.get("paused")),
            "title": str(res.get("current_title") or res.get("current") or "").strip(),
            "count": count,
        }

    def live_coach_window(self, index, live_start, live_end):
        """Save self-service daily time window for an enabled account."""
        token = self._live_coach_token(index)
        started = time.monotonic()
        try:
            value = self.server.json(
                "/v1/client/live-coach/window",
                token,
                body={"live_start": str(live_start or "").strip(), "live_end": str(live_end or "").strip()},
                timeout=15,
            )
        except HTTPError as exc:
            if exc.code >= 500:
                self._log_request_error("保存工作台设置", exc, started)
            if exc.code == 404:
                raise ValueError("当前账号未开通该功能") from None
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error("保存工作台设置", exc, started)
            raise ValueError(connection_message(exc)) from None
        if not isinstance(value, dict):
            raise ValueError("服务返回异常，请稍后再试")
        return value

    def _wake_exits(self):
        with self.lock:
            wake = (self.session or {}).get("exits_wake")
        if wake is not None:
            wake.set()

    def _phone_ask(self, path, token, post, timeout):
        """The server's answer (a dict) to one phone page request; ValueError says why not."""
        started = time.monotonic()
        try:
            with self.server.open(path, token, {} if post else None,
                                  timeout=timeout, method="POST" if post else "GET") as response:
                value = json.load(response)
        except HTTPError as exc:
            if exc.code >= 500:
                self._log_request_error("手机配置", exc, started)
            if exc.code == 404:
                raise ValueError("服务器还不支持用手机玩")
            raise ValueError(server_error(exc)) from None
        except OSError as exc:
            self._log_request_error("手机配置", exc, started)
            raise ValueError(connection_message(exc)) from None
        if not isinstance(value, dict):
            raise ValueError("服务器的回复不对")
        return value

    def _phone_status(self):
        session = self.session
        exits = list((session or {}).get("exits") or [])
        exits.extend(running for _, running in ((session or {}).get("node_exits") or {}).values())
        uploader = (session or {}).get("uploader")
        enroll = bool(session and self.settings["phone_exit"] and not exits and session.get("phone_enroll"))
        return {"enabled": self.settings["phone_exit"], "running": session is not None,
                "blind": bool(uploader and time.monotonic() - uploader.heard_at >= BLIND_AFTER
                              and any(e.moving_for() >= BLIND_AFTER for e in exits)),
                "waiting": bool(session and self.settings["phone_exit"] and not exits and not enroll),
                "enroll": enroll,
                "exits": [{"state": e.state, "since": e.since,
                           "pipes": e.open_pipes} for e in exits]}

    def _start_exits(self, session):
        """The exits of this capture session: relays are fetched only for accounts whose server
        status explicitly enables real-time notices/phone features."""
        mine = session["exits_run"] = object()  # an older run (the exit turned off and on) ends
        wake = session["exits_wake"] = threading.Event()

        def live():
            return not session["stop"].is_set() and self.settings["phone_exit"] and session["exits_run"] is mine

        def eligible():
            return [t for t in session["tokens"] if t not in self._phone_rejected
                    and (self.accounts.get(t) or {}).get("state") != "invalid"
                    and self._status_notices_enabled(self.accounts.get(t))]

        def run():
            last_problem, last_problem_at = None, -3600.0
            while live():
                wake.clear()
                problem = "暂时没有可用的手机线路"
                wanted, errors, relay_state = {}, [], {}
                with self.lock:
                    tokens = eligible()
                try:
                    origins = relay.relays_of(self.server, tokens, wanted, errors, relay_state) if tokens else []
                except ConnectionError as exc:
                    origins, problem = [], f"暂时连不上服务器（{exc}）"
                enroll = bool(not origins and not wanted and not errors and relay_state.get("enroll"))
                pending = bool(not origins and not wanted and not errors and relay_state.get("pending"))
                with self.lock:
                    if not live() or tokens != eligible():
                        continue  # the session or its valid accounts changed during a slow request
                    self._phone_rejected.update(tokens[i] for i in relay_state.get("rejected", ()))
                    active = eligible()
                    misses = session["scoped_misses"] = session.get("scoped_misses", 0) + 1 if errors else 0
                    exits = session.get("exits") or []
                    closing = exits if not active else []
                    exits = session["exits"] = relay.update_legacy_exits(exits, active) if active else []
                    known = {e.origin for e in exits}
                    new = [o for o in origins if o.rstrip("/") not in known]
                    node_exits = session.setdefault("node_exits", {})
                    relay.sync_scoped(node_exits, relay.kept_scoped(node_exits, wanted, misses), self._exit_log)
                    session["phone_enroll"] = enroll and not exits and not node_exits
                    if new and active:
                        session["exits"] = exits + relay.start(new, active, log=self._exit_log)
                        session["phone_enroll"] = False
                        if not exits:
                            self.log("手机经本机连接游戏：已开启")
                for exit_ in closing:  # socket shutdown can block, keep it outside the window lock
                    exit_.close()
                if not active or origins or exits or wanted or enroll or pending:
                    last_problem = None
                elif live():
                    key = "unreachable" if problem.startswith("暂时连不上服务器") else problem
                    now = time.monotonic()
                    if key != last_problem or now - last_problem_at >= 600:
                        self.log(f"手机经本机连接游戏：{problem}，稍后再试", "warn")
                        last_problem, last_problem_at = key, now
                self.touch()
                wait_for = (INVALID_EVERY if not active else NODE_RELAYS_REFRESH if session.get("node_exits")
                            else RELAYS_REFRESH if session.get("exits") or enroll
                            else RELAYS_EVERY)
                deadline = time.monotonic() + wait_for
                while live():
                    remaining = deadline - time.monotonic()
                    if remaining <= 0 or wake.wait(min(remaining, 1.0)):
                        break
            self.touch()

        threading.Thread(target=run, name="relays", daemon=True).start()
        self.touch()

    def _stop_exits(self, session):
        with self.lock:
            session["exits_run"] = None
            wake = session.get("exits_wake")
            if wake is not None:
                wake.set()
            relay.sync_scoped(session.get("node_exits", {}), {})
            exits, session["exits"] = session.get("exits") or [], []
            self.exit_connected.clear()
        for exit_ in exits:
            exit_.close()
        self.touch()

    def _exit_log(self, **fields):
        """The exits' events in the window's log: what the player can act on, once per change."""
        event, host = fields.get("event"), (fields.get("relay") or "").removeprefix("https://")
        text = {
            "relay_connected": ("info", "手机中转：已连接"),
            "relay_refused": ("warn", "手机中转：暂时无法连接，请稍后再试"),
            "relay_busy": ("warn", "一条手机线路已由另一台电脑接入，本机会自动重试"),
            "relay_unreachable": ("warn", "手机中转：暂时连不上，稍后重试"),
            "pipe_open": ("info", "手机的一条游戏连接经本机转出"),
            "open_refused": ("warn", f"手机中转要本机连的目标不对，已拒绝（{fields.get('reason')}）"),
            "pipe_failed": ("warn", "手机中转：数据通道没建立起来"),
        }.get(event)
        if event == "game_check" and not fields.get("ok"):
            text = ("warn", "拦下一条不是游戏的手机连接，这个目标 10 分钟内不再连")
        if text is None:
            return
        key = (event, host)
        now = time.monotonic()
        with self.lock:
            if event == "relay_connected":
                if host in self.exit_connected:
                    return  # silent reconnect after transient drop: keep recent logs clean
                self.exit_connected.add(host)
            elif event in ("relay_unreachable", "relay_refused", "relay_busy"):
                self.exit_connected.discard(host)
                if now - self.exit_said.get(key, -3600) < 600:
                    return  # retried every few minutes: said once in ten
            self.exit_said[key] = now
        self.log(text[1], text[0])
        self.touch()

    # notifications and prompts ------------------------------------------------------

    def _drop_expired(self):
        """Notices past the time the server gave them (``expires``) are no longer shown."""
        now = self.now()
        if any(expired(n, now) for n in self.notices):
            kept = [n for n in self.notices if not expired(n, now)]
            self.notices.clear()
            self.notices.extend(kept)

    def notice_for(self, token):
        return lambda notice: self.on_notice(notice, token=token)

    def on_notice(self, notice, token=None):
        if token is not None and not self.local_notify_enabled(token):
            return
        if expired(notice, self.now()):
            return
        with self.lock:
            self.seq += 1
            self.notices.append(dict(notice, seq=self.seq, time=notice.get("time") or self.now()))
            if (token in self.tokens and not notice.get("hidden") and
                    notice.get("category") in ("incoming", "garrison")):
                self._milestone(token, 2)
            if isinstance(notice.get("banner"), dict):
                self._add_banner(notice["banner"], notice.get("expires"))
        self.touch()

    def _add_banner(self, banner, expires=None, test=False):
        self.banner_seq += 1
        self.banners.append({"seq": self.banner_seq, "title": str(banner.get("title") or ""),
                             "body": str(banner.get("body") or ""), "expires": expires, "test": test,
                             "added": time.monotonic()})

    def banner_test(self):
        """A banner the player asked to see, that goes nowhere else."""
        if not self.notices_enabled():
            return False
        with self.lock:
            self._add_banner({"title": "【测试】桌面弹窗", "body": "通知会这样从屏幕顶部弹出，5 秒后自动消失。"}, test=True)
        self.touch()
        return True

    def banners_after(self, after, timeout=0):
        """{"on", "after", "items"}: the banners after `after`, waiting up to `timeout` seconds for one.
        The first ask (a negative `after`) gets no old ones, only a test just asked for: the window
        takes seconds to start, and it may be why it started."""
        deadline = time.monotonic() + timeout
        while True:
            version = self.version
            allowed = self.notices_enabled()
            with self.lock:
                on = allowed and (self.settings.get("ui") or {}).get("desktop") is True
                if not on:
                    items = []
                elif after < 0:
                    items = [b for b in self.banners if b["test"] and time.monotonic() - b["added"] < 30]
                else:
                    items = [b for b in self.banners if b["seq"] > after]
                newest = self.banner_seq
            left = deadline - time.monotonic()
            if items or not on or after < 0 or left <= 0 or self.quit.is_set():
                return {"on": on, "after": newest, "clock": self.clock_offset,
                        "items": [{key: b[key] for key in ("seq", "title", "body", "expires")} for b in items]}
            self.wait(version, left)

    def notify_ready(self, token):
        """Whether the token's notifications can be asked: once the account check found its role
        approved (before, the server refuses them with 403 every minute). When the check cannot
        reach the server, the stream is tried and reports its own problem."""
        def ready():
            if not self.local_notify_enabled(token):
                return False
            with self.lock:
                value = self.accounts.get(token)
            if value is None or not self._status_notices_enabled(value):
                return False
            return value.get("state") in ("offline", "invalid") or bool(value.get("approved") and value.get("role"))
        return ready

    def notify_roles(self, token):
        """The role keys whose notifications to follow for the token: what the server listed (its current
        role and any other it plays now, 2026-11-14), None from a server that lists none (the current one
        only), notify.UNKNOWN until the account check has answered."""
        if not self.local_notify_enabled(token):
            return []
        with self.lock:
            value = self.accounts.get(token)
        if value is None or value.get("state") == "checking":
            return notify.UNKNOWN
        if not self._status_notices_enabled(value):
            return []
        roles = value.get("roles")
        if not isinstance(roles, list):
            return None
        return [r.get("id") for r in roles if isinstance(r, dict)]

    def on_relogin(self, session, states):
        if not isinstance(states, list):
            return
        with self.lock:
            if self.session is not session or session["stop"].is_set():
                return
            known = session.setdefault("relogin", {})
            changed = False
            for state in states:
                if not isinstance(state, dict):
                    continue
                owner, revision = state.get("owner"), state.get("revision")
                short, messages = state.get("short"), state.get("messages")
                if not (isinstance(owner, str) and 0 < len(owner) <= 64 and type(revision) is int
                        and isinstance(short, str) and isinstance(messages, list)
                        and all(isinstance(msg, str) for msg in messages)):
                    continue
                old = known.get(owner)
                if old and old[0] >= revision:
                    continue
                entry = (revision, short[:16], [msg[:512] for msg in messages])
                known[owner] = entry
                changed |= (old[1:] if old else ("", [])) != entry[1:]
            if changed:
                self.touch()

    def prompt_for(self, token):
        def show(text, ask):  # only hints now; nothing is ever asked
            with self.lock:
                if text is None:  # the server says the problem is over
                    self.hints.pop(token, None)
                else:
                    self.hints[token] = {"id": f"{mask(token)}:{time.time()}", "text": redact(text), "time": time.time()}
            if text is not None:
                self.log("服务器提示：" + (redact(text).splitlines() or [""])[0])
            self.touch()
            return None
        return show

    def _chat_tokens(self):
        """The tokens that may chat: approved, or let chat by the server (``chat`` in its status:
        one not bound to a role yet too). Under self.lock."""
        accounts = [self.accounts.get(token) or {} for token in self.tokens]
        return [token for token, value in zip(self.tokens, accounts)
                if value.get("state") == "ok" or (value.get("chat") is True and value.get("state") != "invalid")]

    def chat_token(self):
        """The token the chat uses: the one the player chose on the 群聊 page (settings.json keeps
        its tag) while it is valid, else the first one whose role is approved (sticky-pinned once
        approved so transient offline/502/503 hiccups never bounce onto another account on the same
        computer), else the first the server lets chat, else None."""
        with self.lock:
            able = self._chat_tokens()
            chosen = self.settings.get("chat_account")
            if chosen:
                sticky = next((token for token in self.tokens if tag(token) == chosen), None)
                if sticky is not None:
                    st = (self.accounts.get(sticky) or {}).get("state")
                    if sticky in able or st in (None, "checking", "offline"):
                        return sticky
            picked = next((token for token in able if (self.accounts.get(token) or {}).get("state") == "ok"),
                          able[0] if able else None)
            if not chosen and picked is not None and (self.accounts.get(picked) or {}).get("state") == "ok":
                self.settings["chat_account"] = tag(picked)
                self._write_settings()
            return picked

    def chat_accounts(self):
        """For the page: the accounts the chat may use (their indexes) and the one it uses."""
        using = self.chat_token()
        with self.lock:
            able = set(self._chat_tokens())
            return {"choices": [index for index, token in enumerate(self.tokens) if token in able],
                    "using": self.tokens.index(using) if using in self.tokens else None}

    def use_chat(self, index):
        """Chat with the account `index` from now on (2026-10-31 user: to test with another
        account without removing one); its messages are shown instead."""
        token = self._token(index)
        with self.lock:
            if token not in self._chat_tokens():
                raise ValueError("这个账号还不能群聊：服务器确认后才能用")
            self.settings["chat_account"] = tag(token)
            self._write_settings()
        self.chat.switch(token)
        self.touch()

    # capture ------------------------------------------------------------------------

    def _close_kept_source(self):
        with self.lock:
            kept, self._kept_source = self._kept_source, None
        if kept is not None:
            try:
                kept.close()
            except Exception:
                pass

    def start(self):
        discard = None
        no_tokens = False
        with self.lock:
            if self.quit.is_set():
                discard, self._kept_source = self._kept_source, None
                session = None
            elif self.session is not None:
                return
            elif not self.tokens:
                discard, self._kept_source = self._kept_source, None
                session = None
                no_tokens = True
            else:
                method, tool, places = self.capture_method()
                kept, self._kept_source = self._kept_source, None
                if method == "none":
                    discard = kept
                    self.log("没有找到抓包组件，找过：" + "；".join(places), "error")
                    self.capture.update(state="error", error="dumpcap not found",
                                        hint=hint("dumpcap not found"), since=None, dumpcap=None, backend=None,
                                        reusing=False)
                    session = None
                else:
                    reused = kept if (method == "pktmon" and kept is not None and kept.alive()) else None
                    if kept is not None and kept is not reused:
                        discard = kept
                    stop = threading.Event()
                    session = self.session = {
                        "stop": stop, "uploader": None, "tokens": list(self.tokens), "exits": [],
                        "keep_capture": False,
                    }
                    dumpcap = tool if method == "dumpcap" else None
                    self.capture.update(state="starting", error=None, hint=None, since=time.time(),
                                        dumpcap=dumpcap, backend=method, reusing=reused is not None)
                    self.hints.clear()
                    session["thread"] = threading.Thread(
                        target=self._capture, args=(session, dumpcap, method, reused), name="capture", daemon=True
                    )
                    session["thread"].start()
        if discard is not None:
            try:
                discard.close()
            except Exception:
                pass
        if self.quit.is_set():
            return
        if session is None:
            if no_tokens:
                raise ValueError("请先到“账号”页点“一键加入”")
            self.touch()
            return
        notify.start(self.server, session["tokens"], self.state_dir, stop, prompt_for=self.prompt_for,
                     ready_for=self.notify_ready, roles_for=self.notify_roles, show_for=self.notice_for,
                     on_relogin=lambda states: self.on_relogin(session, states),
                     on_stream=lambda t, r, ready: self.on_stream(session, t, r, ready),
                     on_tap=lambda t, data: self.on_activity(session, data, t),
                     on_disabled=self.poke.set,
                     on_refresh=self._on_sse_refresh,
                     on_recommend=self._on_sse_recommend,
                     prompt_wake=self._prompt_wake,
                     warn=lambda text: self.log(text, "warn"))
        if self.settings["phone_exit"]:
            self._start_exits(session)  # the phone's connections are reported by this capture
        self.touch()

    def _capture(self, session, dumpcap, backend="dumpcap", reused_source=None):
        def started(uploader):
            uploader.on_role = self.poke.set  # check_accounts now, not at the next minute
            uploader.on_clock = self.on_clock
            uploader.on_activity = lambda value: self.on_activity(session, value)
            uploader.on_relogin = lambda states: self.on_relogin(session, states)
            with self.lock:
                session["uploader"] = uploader
                if session is self.session:
                    self.capture["state"] = "running"
                    self.capture["reusing"] = False
            self.log("开始上报")

        def keep_source(src):
            if not isinstance(src, winpktmon.PktMonCapture):
                return False
            with self.lock:
                if not session.get("keep_capture") or self.quit.is_set():
                    return False
                old, self._kept_source = self._kept_source, src
            if old is not None and old is not src:
                try:
                    old.close()
                except Exception:
                    pass
            return True

        def on_backend(new_backend, new_state):
            with self.lock:
                if session is self.session:
                    self.capture["backend"] = new_backend
                    if new_backend == "pktmon":
                        self.capture["dumpcap"] = None
                    self.capture["state"] = new_state
                    self.capture["reusing"] = False
            if new_backend == "pktmon" and new_state == "starting":
                self.log("当前上网网卡无法用 Wireshark 抓包，已自动切换到 Windows 内置抓包（如弹出系统权限提示请点“是”）", "warn")
            self.touch()

        error = None
        try:
            extra = {}
            if backend == "pktmon":
                extra["backend"] = backend
                extra["keep_source"] = keep_source
                if reused_source is not None:
                    extra["source"] = reused_source
            elif (winsys.WINDOWS and self.settings.get("capture_backend", "auto") == "auto"
                  and not os.environ.get("ST_DUMPCAP") and not self._picked() and self.find_pktmon()):
                extra["fallback_pktmon"] = True
                extra["on_backend"] = on_backend
                extra["keep_source"] = keep_source
            run_capture(self.server, session["tokens"], self.state_dir, session["stop"], dumpcap=dumpcap,
                        started=started, **extra)
        except Exception as exc:
            error = redact(exc) or type(exc).__name__
        finally:
            session["stop"].set()  # also stop notifications when setup failed before capture began
            self._stop_exits(session)
        with self.lock:
            if session is self.session:
                self.session = None
                self.capture.update(state="error" if error else "stopped", error=error,
                                    hint=hint(error) if error else None, since=None, reusing=False)
        if error:
            self.log("上报停止：" + error, "error")
            if "HTTP 401" in error:
                self.poke.set()
        else:
            self.log("已停止上报")
        self.touch()

    def stop(self, wait=False, timeout=40, keep_capture=False):
        discard = None
        with self.lock:
            session = self.session
            if session is None:
                if not keep_capture:
                    discard, self._kept_source = self._kept_source, None
            else:
                session["keep_capture"] = bool(keep_capture)
                session["stop"].set()
                self.capture["state"] = "stopping"
        if discard is not None:
            try:
                discard.close()
            except Exception:
                pass
        if session is None:
            return
        self.touch()
        if wait:
            session["thread"].join(timeout=timeout)

    def restart(self, keep_capture=False):
        with self._restart_lock:
            with self.lock:
                has_tokens = bool(self.tokens)
            reuse = bool(keep_capture and has_tokens and not self.quit.is_set())
            self.stop(wait=True, keep_capture=reuse)
            self.poke.set()
            with self.lock:
                should_start = bool(self.tokens) and not self.quit.is_set()
            if should_start:
                try:
                    self.start()
                except ValueError:
                    self._close_kept_source()
            else:
                self._close_kept_source()
            self.touch()

    # release check, diagnostics -----------------------------------------------------

    def _account_caps_sig(self):
        with self.lock:
            checked = [self.accounts.get(t) for t in self.tokens if isinstance(self.accounts.get(t), dict)]
            approved = sum(1 for a in checked if a.get("approved") and a.get("role"))
            notices = any(self._status_notices_enabled(a) for a in checked if a.get("approved") and a.get("role"))
            extra = any(a.get("live_coach") is True for a in checked if a.get("approved"))
            return (approved, notices, extra)

    def _fetch_update_notes(self, version):
        """Ask the server for release notes tailored to this computer's tokens, or None to fall back."""
        with self.lock:
            tokens = [t for t in self.tokens
                      if (self.accounts.get(t) or {}).get("state") != "invalid"]
        if not tokens or not getattr(self, "server", None):
            return None
        try:
            data = self.server.json(f"{UPDATE_NOTES}?{urlencode({'v': str(version)})}", tokens, timeout=8)
        except Exception:
            return None
        if not isinstance(data, dict) or data.get("configured") is not True:
            return None
        text = str(data.get("notes") or "").strip()[:updates.NOTES_LIMIT]
        return {"silent": bool(data.get("silent")), "notes": text}

    def check_update(self, *, manual=False):
        """Look for a newer release. When only its code is needed it is downloaded right away
        (in the background) and runs from the next start; otherwise the player downloads it."""
        with self.lock:
            self._recheck_update = False
        release = updates.latest(self.opener)
        newer = updates.newer(release)
        ver = release["version"]
        policy = self._fetch_update_notes(ver) if (newer or ver == __version__) else None
        if policy is not None:
            effective_notes = policy["notes"]
            silent = policy["silent"]
        else:
            effective_notes = release.get("notes") or ""
            silent = False
        update = None
        if newer:
            code_only = updates.code_only(release)
            unverified = not code_only and updates.runtime_unknown(release) and ver != self.load_failed
            state = ("ready" if code_only and updates.installed(release) else
                     "downloading" if code_only else
                     "unverified" if unverified else "available")
            update = {"version": ver, "url": release["url"], "code_only": code_only,
                      "state": state, "error": None,
                      "notes": effective_notes, "silent": silent}
        with self.lock:
            forced = self.outdated_at is not None
            busy = bool(self.update and update and self.update["version"] == update["version"] and (
                self.update["state"] == "downloading"
                or (update["state"] == "unverified" and self.update["state"] in ("ready", "available"))
            ))
            keep_meta = bool(busy and update and update["state"] == "unverified" and policy is None)
            if busy:
                if not keep_meta:
                    self.update["notes"] = effective_notes
                    self.update["silent"] = silent
            else:
                self.update = update
            self._update_caps = self._account_caps_sig()
            # Kept, so the first start of that version says what it brought (``updated``); also when this
            # already is the newest version and nothing was kept for it (updated by a version before this one).
            kept = self.settings.get("update_notes")
            kept = kept if isinstance(kept, dict) else {}
            target = None if keep_meta else (update or (release if ver == __version__ else None))
            if target:
                if silent and policy is not None:
                    desired = {"version": target["version"], "notes": "", "silent": True, "shown": True}
                    if kept != desired:
                        self.settings["update_notes"] = desired
                        self._write_settings()
                elif effective_notes:
                    same_ver = kept.get("version") == target["version"]
                    was_silent = same_ver and kept.get("silent") is True and not kept.get("notes")
                    unshown_changed = same_ver and not kept.get("shown") and kept.get("notes") != effective_notes
                    if not same_ver or was_silent or unshown_changed:
                        self.settings["update_notes"] = {"version": target["version"], "notes": effective_notes}
                        self._write_settings()
        hide_update = bool(update and update.get("silent") and not forced)
        result = {"latest": __version__, "newer": False} if hide_update else {"latest": ver, "newer": newer}
        if update and update["state"] == "downloading" and not busy:
            threading.Thread(target=self._download_update, args=(release,), name="update", daemon=True).start()
        elif not busy:
            if update and update["state"] == "ready":
                self.poke.set()
            message = self._check_transport(release, manual=manual and (not newer or hide_update))
            if message:
                result["repair"] = message
        self.touch()
        return result

    def _check_transport(self, release, *, manual=False):
        if not updates.transport_required(release):
            return
        sha = release["transport"]["exe_sha256"]
        with self.lock:
            if self._transport_downloading:
                return "正在修复网络组件，请稍后查看诊断"
            if not manual and self._transport_retry and self._transport_retry[0] == sha and time.monotonic() < self._transport_retry[1]:
                return
            self._transport_downloading = True
        if manual:
            return self._download_transport(release)
        threading.Thread(target=self._download_transport, args=(release,), name="transport-update", daemon=True).start()

    def _download_transport(self, release):
        exe_sha = release["transport"]["exe_sha256"].lower()
        try:
            with self.update_lock:
                active = self.server.transport_binary()
                path = updates.install_transport(release, self.opener, keep_active=active)
            if path and active == path and self.server.transport_status()["running"]:
                return
            if not path or not self.server.use_transport(path, restart_idle=True):
                raise ValueError("网络组件未能启用")
            updates.clear_transport_failed()
            with self.lock:
                self._transport_retry = None
                self.outdated_at = self.outdated_checked = None
            self.poke.set()
            self.log("网络组件已更新并启用")
            return "网络组件已修复并启用"
        except (OSError, ValueError, zipfile.BadZipFile) as exc:
            with self.lock:
                self._transport_retry = (exe_sha, time.monotonic() + 600)
            updates.mark_transport_failed(exe_sha, str(exc))
            self.log(f"更新网络组件失败：{exc}", "warn")
            return "网络组件修复失败，请重新下载完整包并解压到新文件夹运行，或联系管理员"
        finally:
            with self.lock:
                self._transport_downloading = False

    def _download_update(self, release):
        with self.update_lock:
            try:
                updates.install(release, self.opener)
                state, error = "ready", None
                self.log(f"新版本 {release['version']} 已下载，重启程序后生效")
            except (OSError, ValueError, zipfile.BadZipFile) as exc:
                state, error = "failed", redact(exc)
                self.log(f"下载新版本失败：{exc}", "warn")
        with self.lock:
            if self.update and self.update["version"] == release["version"]:
                self.update.update(state=state, error=error)
        if state == "ready":
            self.poke.set()
        self.touch()
        if state == "ready":
            self._check_transport(release)

    def restart_for_update(self):
        """Quit and start again, running the code the update downloaded."""
        with self.lock:
            if not (self.update and self.update["state"] == "ready"):
                raise ValueError("新版本还没有下载好")
            self.auto_restart_deadline = None
            self.auto_restart_at = None
            self.auto_restart_version = None
            self.relaunch = True

    def defer_update(self):
        """Postpone automatic restart for the currently downloaded update version."""
        with self.lock:
            version = (self.update or {}).get("version")
            if not version:
                return {"deferred": None}
            self.update_deferred = version
            self.auto_restart_deadline = None
            self.auto_restart_at = None
            self.auto_restart_version = None
        self.log(f"已暂缓自动重启，可随时点击“立即重启”切换到 {version}")
        self.touch()
        return {"deferred": version}

    def _needs_uac_capture(self):
        """Whether restarting would trigger a Windows UAC prompt for built-in PktMon capture."""
        if not self.tokens or winpktmon.is_admin():
            return False
        backend = self.capture.get("backend")
        if backend is None:
            backend = self.capture_method()[0]
        return backend == "pktmon"

    def _auto_restart_update(self):
        """Restart into a downloaded code-only update automatically when safe to do so:
        immediately while running in the tray (no window open), or after a short countdown
        while a window is open (giving the player a chance to defer). Skipped when restarting
        would pop a Windows UAC prompt (non-admin PktMon capture), when deferred for this
        version, or when the launcher already failed to start this version."""
        trigger = None
        started = None
        changed = False
        with self.lock:
            update = self.update
            eligible = (
                bool(update)
                and update.get("state") == "ready"
                and update.get("version") != self.load_failed
                and update.get("version") != self.update_deferred
                and not self._needs_uac_capture()
            )
            if not eligible:
                if self.auto_restart_deadline is not None:
                    self.auto_restart_deadline = None
                    self.auto_restart_at = None
                    self.auto_restart_version = None
                    changed = True
            else:
                version = update["version"]
                silent_wait = bool(update.get("silent") and self.outdated_at is None)
                if not self.window_open():
                    self.relaunch = True
                    self.auto_restart_deadline = None
                    self.auto_restart_at = None
                    self.auto_restart_version = None
                    trigger = version
                elif silent_wait:
                    if self.auto_restart_deadline is not None:
                        self.auto_restart_deadline = None
                        self.auto_restart_at = None
                        self.auto_restart_version = None
                        changed = True
                else:
                    now_mono = time.monotonic()
                    if self.auto_restart_version != version or self.auto_restart_deadline is None:
                        self.auto_restart_deadline = now_mono + AUTO_RESTART_DELAY
                        self.auto_restart_at = time.time() + AUTO_RESTART_DELAY
                        self.auto_restart_version = version
                        started = version
                        changed = True
                    elif now_mono >= self.auto_restart_deadline:
                        self.relaunch = True
                        self.auto_restart_deadline = None
                        self.auto_restart_at = None
                        self.auto_restart_version = None
                        trigger = version
        if started:
            self.log(f"新版本 {started} 已下载，将在 {AUTO_RESTART_DELAY} 秒后自动重启生效")
        if changed:
            self.touch()
        if trigger:
            self.log(f"自动重启，换到新版本 {trigger}")
            threading.Thread(target=self.shutdown, name="restart", daemon=True).start()
            return True
        return False

    def _outdated(self):
        """The server answered 426: it no longer serves this version."""
        with self.lock:
            if self.outdated_at is not None:
                return
            self.outdated_at = time.monotonic()
        self.log("连接异常，正在检查更新和网络组件", "warn")
        self.poke.set()

    def _update_outdated(self):
        """While the server refuses this version: restart into a downloaded update (True), or look for
        one now and then. A full package (new runtime) is left to the player, as is a version the
        launcher could not start (restarting into it would only start this one again)."""
        with self.lock:
            update = self.update
            if update and update["state"] == "ready" and update["version"] != self.load_failed:
                self.relaunch = True
                version = update["version"]
            else:
                version = None
        if version:
            self.log(f"自动重启，换到新版本 {version}")
            threading.Thread(target=self.shutdown, name="restart", daemon=True).start()
            return True
        if not (update and update["state"] in ("downloading", "available")) and \
                (self.outdated_checked is None or time.monotonic() - self.outdated_checked >= OUTDATED_CHECK_EVERY):
            self.outdated_checked = time.monotonic()
            try:
                self.check_update()
            except ValueError:
                pass
        return False

    def diagnostics(self, reason=None):
        """Text to send to the maintainer: no token, no device key."""
        with self.lock:
            snapshot = self.snapshot()
        reach = "?"
        try:
            health_fn = getattr(self.server, "health", None)
            ctx = (health_fn(timeout=10) if callable(health_fn)
                   else self.server.opener.open(self.server.origin + "/health", timeout=10))
            with ctx as response:
                reach = f"HTTP {response.status}"
        except OSError as exc:
            reach = network_error(exc)
        mode = snapshot["capture"].get("backend") or snapshot["settings"].get("capture_mode")
        mode_text = {"pktmon": "Windows 内置（PktMon）", "dumpcap": "Wireshark（dumpcap）"}.get(mode, "无")
        pktmon_line = []
        uploader = (self.session or {}).get("uploader")
        source = getattr(uploader, "source", None) if uploader else None
        if source is not None and hasattr(source, "snapshot_stats"):
            st = source.snapshot_stats()
            if st:
                pktmon_line = [f"PktMon：事件 {st.get('events', 0)}（类型 {st.get('types', {})}），"
                               f"TCP8001 {st.get('tcp', 0)}，去重 {st.get('dedup', 0)}，"
                               f"截断 {st.get('truncated', 0)}，丢弃 {st.get('dropped', 0)}"]
        folder_str = winsys.redact_path(winsys.frozen_folder())
        non_ascii = "（含非ASCII路径）" if not folder_str.isascii() else ""
        if snapshot["settings"].get("in_temp_dir"):
            location_line = f"运行位置：临时目录（疑似未解压直接在压缩包内运行） {folder_str}{non_ascii}"
        else:
            location_line = f"运行位置：{folder_str}{non_ascii}"
        pkg = packaged()
        pkg_line = []
        if getattr(sys, "frozen", False) or pkg:
            pkg_line = [f"打包版本：内置 {pkg.get('version') or '-'} / 热更新 {updates.running() or '无'} / runtime {pkg.get('runtime') or '-'}"]
        admin_text = "是" if winpktmon.is_admin() else "否"
        dumpcap_path = winsys.redact_path(snapshot["settings"]["dumpcap"]) if snapshot["settings"]["dumpcap"] else "没有找到"
        tr_status = self.server.transport_status() if hasattr(self.server, "transport_status") else {}
        tr_failed = updates.transport_failed()
        if tr_status.get("active"):
            tr_line = f"网络组件：已启用（运行中：{'是' if tr_status.get('running') else '待启动'}）"
        else:
            tr_err = tr_status.get("error") or (tr_failed.get("error") if tr_failed else None)
            tr_line = f"网络组件：未启用{f'（{self._redact_server(tr_err)}）' if tr_err else ''}"
        lines = [f"率土战局 {__version__}  {datetime.now():%Y-%m-%d %H:%M:%S}",
                 *([f"触发：{reason}"] if reason else []),
                 f"系统：{winsys.system()}  Python {platform.python_version()}；管理员权限：{admin_text}",
                 location_line,
                 *pkg_line,
                 # what a capture problem needs comes first: pasted in the group chat, only 500 characters arrive
                 *adapter_report(snapshot["settings"]["dumpcap"]),
                 f"抓包方式：{mode_text}",
                 *pktmon_line,
                 f"dumpcap：{dumpcap_path}；Npcap：{ {True: '已安装', False: '未安装', None: '-'}[winsys.npcap_installed()]}",
                 *([f"更新：新版本 {self.load_failed} 没能启动，用的是自带的 {__version__}"] if self.load_failed else []),
                 f"上报：{snapshot['capture']['state']} {self._redact_server(snapshot['capture']['error'] or '')}".rstrip(),
                 f"服务器：{reach}",
                 tr_line,
                 "电脑时间：" + (f"比游戏{'慢' if snapshot['clock']['offset'] > 0 else '快'} {abs(snapshot['clock']['offset']):.1f} 秒（倒计时按游戏时间）"
                                if snapshot["clock"]["synced"] else "还没收到游戏的时间同步"),
                 f"统计：已上传战报 {snapshot['stats']['uploaded']} 份，"
                 f"待上传 {'-' if snapshot['stats']['pending'] is None else snapshot['stats']['pending']}，"
                 f"连接 {snapshot['stats']['connections']}",
                 *([
                     "手机经本机：" + ("开" if snapshot["phone"]["enabled"] else "关")
                     + ("；尚未开通" if snapshot["phone"].get("enroll") else "")
                     + "".join(f"；{e['state']}（{e['pipes']} 条）" for e in snapshot["phone"]["exits"])
                 ] if snapshot.get("notices_enabled") else [])]
        for number, account in enumerate(snapshot["tokens"], 1):
            role = (account.get("role") or {}).get("label") or "-"
            bark = account.get("bark") or {}
            waits = (account.get("pending") or {}).get("label")
            lines.append(f"账号 {number}：{account['state']}{f'（{waits}）' if waits else ''} {role}；手机推送 {({'ntfy': '已绑定安卓', 'bark': '已绑定 iPhone'}.get(bark.get('kind'), '已绑定')) if bark.get('bound') else '未绑定'}"
                         + (f"（{bark['error']}）" if bark.get("error") else ""))
        try:
            lines.extend(self.window_diag() or ())
        except Exception:
            pass
        lines.append("最近日志：")
        recent_logs = ([] if self._log_write_failed else self._read_persisted_logs(60)) or snapshot["logs"][-60:]
        today = datetime.now().date()
        for line in recent_logs:
            try:
                dt = datetime.fromtimestamp(line["time"])
                stamp = f"{dt:%H:%M:%S}" if dt.date() == today else f"{dt:%m-%d %H:%M:%S}"
            except (ValueError, OSError, OverflowError, TypeError):
                stamp = "--:--:--"
            lines.append(f"  {stamp} {line['text']}")
        return self._redact_server("\n".join(lines))

    def send_diagnostics(self, reason=None):
        """Send the diagnostics to the administrator -> {"id"}; ValueError says why not.

        Any of the computer's tokens will do: a token the server refuses is no reason not to send.
        """
        with self.lock:
            tokens = list(self.tokens)
        if not tokens:
            raise ValueError("还没有 Token，请用“复制诊断信息”私下发给管理员")
        text = self.diagnostics(reason=reason or "用户手动发送")
        if len(text) > DIAGNOSTICS_MAX:
            text = text[:DIAGNOSTICS_MAX]
        for token in tokens:
            try:
                value = self.server.json(DIAGNOSTICS, token, {"text": text}, timeout=30)
            except HTTPError as exc:
                if exc.code == 401:
                    continue
                fallback = "诊断未能发送，请用“复制诊断信息”私下发给管理员"
                raise ValueError(server_error(exc, fallback)) from None
            except OSError as exc:
                raise ValueError(f"{connection_message(exc)}。请复制诊断信息，粘贴发给管理员") from None
            if not isinstance(value, dict) or "id" not in value:
                raise ValueError("服务器的回复不对，请复制诊断信息，粘贴发给管理员")
            self.log(f"诊断信息已发送给管理员（编号 {value['id']}）")
            return {"id": value["id"]}
        raise ValueError("暂无可用的账号，请用“复制诊断信息”私下发给管理员")

    # background work ----------------------------------------------------------------

    def _on_sse_refresh(self, scope):
        """Wake background polling immediately when the server pushes a refresh hint over SSE."""
        kind = str(scope or "all")
        if kind in ("prefs", "all"):
            self._last_prefs_sync = None
        if kind in ("prompt", "all"):
            self._prompt_wake.set()
        if kind in ("status", "prefs", "all"):
            self.poke.set()
        if kind in ("phone", "all"):
            self._wake_exits()

    def _on_sse_recommend(self, data):
        """Record live unlock progress pushed over SSE so the recommend page updates automatically."""
        if not isinstance(data, dict):
            return
        try:
            role = int(data.get("role") or 0)
            reports = int(data.get("reports"))
            unlocked = int(data.get("unlocked"))
        except (TypeError, ValueError):
            return
        if role <= 0 or reports < 0 or unlocked < 1:
            return
        with self.lock:
            self.seq += 1
            self.recommend_progress[str(role)] = {
                "reports": reports,
                "unlocked": unlocked,
                "seq": self.seq,
            }
        self.touch()

    def _account_interval(self, token):
        account = self.accounts.get(token) or {}
        if account.get("state") == "pending":
            pending = account.get("pending")
            delay = pending.get("refresh_seconds") if isinstance(pending, dict) else None
            if type(delay) is int:
                return max(15, min(ACCOUNT_RETRY_EVERY, delay))
        if account.get("state") in (None, "pending", "no_role", "offline"):
            return ACCOUNT_RETRY_EVERY
        return ACCOUNT_EVERY

    def run_background(self):
        """A pending computer should not speed up polling of all the other accounts."""
        checked = {}
        next_update = 0
        while not self.quit.is_set():
            now = time.monotonic()
            asked = self.poke.is_set()
            if asked:
                self.poke.clear()
            with self.lock:
                due = {t for t in self.tokens if asked or t not in checked
                       or now - checked[t] >= self._account_interval(t)}
                checked = {t: now if t in due else checked[t] for t in self.tokens}
            if due:
                self.check_accounts(asked, due=due)
                caps = self._account_caps_sig()
                with self.lock:
                    if self.update and self._update_caps is not None and caps != self._update_caps:
                        self._recheck_update = True
            if self.outdated_at is not None and self._update_outdated():
                return
            if now >= next_update or self._recheck_update:
                if now >= next_update:
                    next_update = now + UPDATE_EVERY + random.uniform(0, UPDATE_JITTER)
                try:
                    self.check_update()
                except ValueError:
                    pass
            if self._auto_restart_update():
                return
            self.poke.wait(1)

    def begin(self):
        """At launch: the background work, and the capture when it can start."""
        sys.stdout = sys.stderr = Lines(self.log)
        self.log(f"程序 {__version__} 已启动")
        if os.environ.get("ST_PROXY", "").strip() and not getattr(self.server, "proxy_url", None):
            self.log("环境变量 ST_PROXY 格式无效，已忽略并改用直连（需使用 http://host:port 格式）", "warn")
        if self.load_failed:
            self.log(f"下载的新版本 {self.load_failed} 在这台电脑上没能启动，现在用的是程序自带的 {__version__}；"
                     "请下载完整安装包", "warn")
        threading.Thread(target=self.run_background, name="background", daemon=True).start()
        threading.Thread(target=self.chat.run, args=(self.quit,), name="chat", daemon=True).start()
        if self.tokens:
            self.start()

    def shutdown(self):
        # dumpcap is gone within a second; an upload still under way is kept in the queue for next time.
        self.quit.set()
        self.stop(wait=True, timeout=5)
        self._close_kept_source()
        if not self.relaunch:
            self.forget_temporary()
        self.poke.set()
        self.touch()
