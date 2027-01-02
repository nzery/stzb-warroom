"""The window: a page served on this computer only, shown in the program's own window (Electron).

The server listens on 127.0.0.1 at a random port, and answers only a page that presents
the key it was opened with (a cookie set from ``/?k=<key>``) and names it as its host, so
neither other sites in a browser nor other computers can use it. The page polls
``/api/state`` when ``/api/events`` (server-sent events) says something changed, and does
everything through ``POST /api/action``.

One window per computer: a second start finds the first through ``window.json`` in the
state folder and asks it to show its window; a second start of a newer version (code an update
downloaded) asks it to quit instead and takes its place. Showing it (a start, the tray icon) brings an
open window to the front, and opens one only when none is open or opening. When the last page
closes (it says so as it goes, else its events stream breaks), the program stays running by
default. The player can disable this, except when started at login (``--background``). On Windows an icon
in the notification area shows the window again or quits.
"""

import hmac
import json
import os
import secrets
import shutil
import sys
import threading
import time
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import ProxyHandler, Request, build_opener

# Fixed types for the page's own files. Not mimetypes: on Windows it reads the
# registry, and some installed software maps .js to text/plain, so the script was
# served as text and (with nosniff) the window stayed on "正在连接…" forever.
STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".ico": "image/x-icon",
    ".webp": "image/webp",
}

from . import __version__, winsys
from .app import App
from .privacy import connection_message, page_content, redact
from .runner import lock
from .update import version

UI = Path(__file__).resolve().parent / "ui"
TITLE = "工作台"  # the page's <title>, which names the window; plain so it passes for office software (2026-10-29 user)
OPENING = 35  # seconds a window may take to open (Electron cold start) before another is opened
WINDOW_READY_TIMEOUT = 35  # seconds to wait for Electron cold start before retrying in safe mode / browser
WINDOW_RETRY_TIMEOUT = 20  # seconds to wait for safe-mode retry (files already warm in OS cache)
WINDOW_PROGRESS_GRACE = 10  # extra seconds granted once Electron starts fetching local page assets
WINDOW_UAC_GRACE = 25  # extra seconds while PktMon's UAC elevation prompt may hold the desktop
WINDOW_ZERO_EXIT_GRACE = 6  # seconds to wait for an existing window after single-instance exit 0
WINDOW_POLL_STEP = 0.25
WINDOW_EXIT_NO_WEBVIEW2 = 10  # native WebView2 shell exit code when WebView2 Runtime is missing
SAFE_WINDOW_ARGS = (
    "--disable-gpu",
    "--disable-gpu-compositing",
    "--disable-http-cache",
    "--enable-logging=stderr",
    "--v=0",
)
WINDOW_CACHE_DIRS = ("Cache", "Code Cache", "GPUCache", "GrShaderCache", "ShaderCache", "DawnCache")
BANNER_POLL = 20  # seconds a banner request waits for a notice before answering "nothing"
BANNER_QUIET = 30  # seconds without a banner request before its window is taken to be gone
BANNER_RETRY = 60  # seconds between tries to start the banner window
CLOSED_AFTER = 3  # seconds without any page open before the program ends (a reload comes back sooner)
KEEP_ALIVE = 2  # seconds between writes to a quiet events stream, which find a page that is gone
FIRST_STARTING = 20  # seconds a second start waits for the first one's window to be up
TAKE_OVER = 30  # seconds an older program asked to quit (for this newer start) may take to go
COOKIE = "stzb_key"
MAX_BODY = 3000 * 1024  # an action's body: a chat image in base64 is the largest (a 动图 of 2 MB)


class Handler(BaseHTTPRequestHandler):
    server_version = "stzb"
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    # checks -------------------------------------------------------------------------

    def host_ok(self):
        return self.headers.get("Host") in self.server.hosts

    def key_ok(self):
        jar = cookies.SimpleCookie(self.headers.get("Cookie", ""))
        value = jar[COOKIE].value if COOKIE in jar else ""
        return hmac.compare_digest(value.encode(), self.server.key.encode())

    def send(self, status, body, kind="application/json; charset=utf-8", headers=(), *, clipboard=False):
        if isinstance(body, (dict, list)):
            body = json.dumps(body if clipboard else page_content(body), ensure_ascii=False).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    # routes -------------------------------------------------------------------------

    def do_GET(self):
        if not self.host_ok():
            return self.send(403, {"error": "forbidden"})
        url = urlsplit(self.path)
        if url.path in ("/", "/banner"):
            if url.path == "/":
                self.server.note_http_progress("/?k" if "k" in parse_qs(url.query) else "/")
            key = parse_qs(url.query).get("k", [""])[0]
            if key and hmac.compare_digest(key.encode(), self.server.key.encode()):
                cookie = f"{COOKIE}={self.server.key}; Path=/; HttpOnly; SameSite=Strict"
                # The notices' small window keeps its mode (main.js).
                location = url.path + ("?mini=1" if parse_qs(url.query).get("mini") == ["1"] else "")
                return self.send(303, b"", headers=(("Location", location), ("Set-Cookie", cookie)))
            if not self.key_ok():
                return self.send(403, "请双击 stzb-warroom.exe 打开窗口。", "text/plain; charset=utf-8")
            return self.static("index.html" if url.path == "/" else "banner.html")
        if url.path.startswith("/ui/"):
            if url.path == "/ui/app.js":
                self.server.note_http_progress("/ui/app.js")
            return self.static(url.path[4:])
        if not self.key_ok():
            return self.send(403, {"error": "forbidden"})
        if url.path == "/api/state":
            self.server.note_http_progress("/api/state")
            query = parse_qs(url.query)
            try:
                numbers = [int(query.get(name, ["0"])[0] or 0) for name in ("n", "l", "c")]
            except ValueError:
                return self.send(400, {"error": "bad cursor"})
            return self.send(200, self.server.app.snapshot(*numbers))
        if url.path == "/api/events":
            raw_page = parse_qs(url.query).get("page", [""])[0]
            page = raw_page[:32] if raw_page else secrets.token_hex(8)
            return self.events(page)
        if url.path == "/api/banners":
            try:
                after = int(parse_qs(url.query).get("after", ["-1"])[0])
            except ValueError:
                return self.send(400, {"error": "bad cursor"})
            self.server.banner_asked()
            value = self.server.app.banners_after(after, BANNER_POLL)
            self.server.banner_asked(value["on"])
            return self.send(200, value)
        if url.path.startswith("/api/chat-image/"):  # a chat message's image (chat.py Chat.image)
            found = self.server.app.chat.image(url.path.rsplit("/", 1)[-1])
            if found is None:
                return self.send(404, {"error": "图片已过期或暂时打不开"})
            data, kind = found
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "private, max-age=604800, immutable")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
            self.end_headers()
            self.wfile.write(data)
            return
        if url.path == "/api/ping":
            return self.send(200, {"ok": True})
        if url.path == "/api/ui":  # the page's settings, read as it loads
            return self.send(200, dict(self.server.app.settings.get("ui") or {}))
        self.send(404, {"error": "not found"})

    def static(self, name):
        path = (UI / name).resolve()
        if UI not in path.parents or not path.is_file():
            return self.send(404, {"error": "not found"})
        kind = STATIC_TYPES.get(path.suffix.lower(), "application/octet-stream")
        headers = (("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob: https:; "
                    "style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"),)
        self.send(200, path.read_bytes(), kind, headers)

    def events(self, page):
        """`change` whenever the state changes, a comment every KEEP_ALIVE seconds otherwise."""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        app, version = self.server.app, -1
        self.server.page_open(page)
        try:
            while not app.quit.is_set():
                current = app.wait(version, KEEP_ALIVE)  # a closed page shows when a write fails
                if current != version:
                    version = current
                    self.wfile.write(f"event: change\ndata: {version}\n\n".encode())
                else:
                    self.wfile.write(b": keep-alive\n\n")
                self.wfile.flush()
        except OSError:
            pass
        finally:
            self.server.page_gone(page)
            self.close_connection = True

    def do_POST(self):
        if not (self.host_ok() and self.key_ok()):
            return self.send(403, {"error": "forbidden"})
        if self.headers.get("Origin") not in self.server.origins or \
                not self.headers.get("Content-Type", "").startswith("application/json"):
            return self.send(403, {"error": "forbidden"})
        if urlsplit(self.path).path != "/api/action":
            return self.send(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length)) if 0 < length <= MAX_BODY else None
        except ValueError:
            body = None
        if not isinstance(body, dict):
            return self.send(400, {"error": "bad request"})
        try:
            result = self.server.act(body.get("action"), body)
        except json.JSONDecodeError:
            return self.send(500, {"error": "未能读到完整回复，请确认当前状态后再试。"})
        except (ValueError, RuntimeError) as exc:
            return self.send(400, {"error": redact(exc)})
        except PermissionError:
            return self.send(500, {"error": "没有权限读写本机文件，请检查文件夹权限后再试。"})
        except OSError as exc:
            if exc.errno == 28:
                return self.send(500, {"error": "本机磁盘空间不足，请清理空间后重试。"})
            return self.send(500, {"error": connection_message(exc)})
        except Exception as exc:  # an answer, not a dropped connection the page shows as "Failed to fetch"
            self.server.app.log(f"{body.get('action')} 出错：{type(exc).__name__}: {exc}", "error")
            return self.send(500, {"error": "操作未完成，请在“诊断”页查看运行日志。"})
        self.send(200, {"ok": True, "result": result}, clipboard=body.get("action") == "phone_copy")


class Window(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, app):
        super().__init__(("127.0.0.1", 0), Handler)
        self.app = app
        self.key = secrets.token_urlsafe(24)
        port = self.server_address[1]
        if hasattr(app, "own_port"):
            app.own_port = port
        self.hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        self.origins = {f"http://{host}" for host in self.hosts}
        self.url = f"http://127.0.0.1:{port}/?k={self.key}"
        self.open_pages, self.seen_page, self.alone_since = set(), False, None
        self.count_lock = threading.Lock()
        self.opener, self.opened_at = None, None  # opener(): opens a window on the page
        self.show_lock = threading.Lock()
        self.banner_opener, self.banner_seen, self.banner_tried = None, None, None
        self._window_attempt = 0
        self._safe_window = bool(app.window_safe()) if hasattr(app, "window_safe") else False
        self._browser_fallback = False
        self._browser_fallback_no_wv2 = False
        self._window_diag_sent = False
        self._window_http_stage = None
        self._window_http_at = None
        self._window_profile = None
        self._last_exit_code = None
        self._last_http_stage = None
        self._window_diag = {"stale_cleaned": 0, "attempts": [], "boot_tail": [], "chrome_tail": [], "auto_reason": None}

    def handle_error(self, request, client_address):
        # Closing a timed-out Electron window or browser tab resets loopback sockets (WinError 10054).
        if isinstance(sys.exc_info()[1], (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)

    @staticmethod
    def _clear_window_cache(profile):
        root = Path(profile)
        for name in WINDOW_CACHE_DIRS:
            shutil.rmtree(root / name, ignore_errors=True)

    def note_http_progress(self, stage):
        """Record that the local window has started loading pages/scripts from 127.0.0.1."""
        with self.count_lock:
            self._window_http_stage = stage
            self._window_http_at = time.monotonic()

    def banner_asked(self, on=True):
        """The banner window asked for notices; told they are off, it closes."""
        with self.count_lock:
            self.banner_seen = time.monotonic() if on else None
            if not on:
                self.banner_tried = None

    def keep_banner(self):
        """Start the banner window when the player wants banners and none is asking for them: after
        the player turned them on, at a start in the background (no window), or if it ended."""
        if (not self.banner_opener or not self.app.notices_enabled()
                or (self.app.settings.get("ui") or {}).get("desktop") is not True):
            return
        now = time.monotonic()
        with self.count_lock:
            # Never race a second Electron process against a cold-starting main window on the same
            # userData profile (otherwise both compete for Chromium's SingletonLock / GPUCache).
            if self.opened_at is not None and not self.open_pages and now - self.opened_at < OPENING:
                return
            if self.banner_seen is not None and now - self.banner_seen < BANNER_QUIET:
                return
            if self.banner_tried is not None and now - self.banner_tried < BANNER_RETRY:
                return
            self.banner_tried = now
        try:
            self.banner_opener()
        except OSError as exc:
            self.app.log(f"桌面弹窗没有启动：{exc}", "warn")

    def page_open(self, page):
        with self.count_lock:
            if len(self.open_pages) < 64 or page in self.open_pages:
                self.open_pages.add(page)
            self.seen_page, self.alone_since, self.opened_at = True, None, None

    @staticmethod
    def _format_exit(code, stage=None):
        if code == 0:
            return "退出码 0（可能已有残留窗口进程）"
        if code == WINDOW_EXIT_NO_WEBVIEW2:
            return "退出码 10（系统未安装 Microsoft Edge WebView2 运行时）"
        if code is None:
            detail = f"已请求 {stage}" if stage else "未收到本地请求"
            return f"未响应/白屏超时（{detail}）"
        if code < 0 or code > 0xFFFF:
            return f"退出码 {code} (0x{code & 0xFFFFFFFF:08X})"
        return f"退出码 {code}"

    def _pktmon_starting(self):
        with self.app.lock:
            capture = self.app.capture
            return capture.get("backend") == "pktmon" and capture.get("state") == "starting"

    def _wait_window_ready(self, process, attempt, timeout):
        """Wait up to `timeout` s for a page to connect, extending briefly while local assets
        load or PktMon UAC is pending, and returning early on abnormal Electron exit."""
        started = time.monotonic()
        base_deadline = started + timeout
        progress_grace = min(WINDOW_PROGRESS_GRACE, timeout)
        uac_grace = min(WINDOW_UAC_GRACE, timeout * 2)
        zero_grace = min(WINDOW_ZERO_EXIT_GRACE, timeout)
        zero_exited_at = None
        self._last_exit_code = None
        self._last_http_stage = None
        while not self.app.quit.is_set():
            with self.count_lock:
                if self.open_pages:
                    return True, None
                if self._window_attempt != attempt:
                    return True, None  # superseded by a newer show()
                http_at = self._window_http_at
                stage = self._window_http_stage if (http_at is not None and http_at >= started) else None
            code = process.poll() if process is not None else None
            if code is not None and code != 0:
                self._last_exit_code, self._last_http_stage = code, stage
                return False, self._format_exit(code, stage)
            now = time.monotonic()
            deadline = base_deadline
            if stage is not None and http_at is not None:
                deadline = max(deadline, min(started + timeout + progress_grace, http_at + progress_grace))
            if self._pktmon_starting():
                deadline = max(deadline, started + timeout + uac_grace)
            if code == 0:
                if zero_exited_at is None:
                    zero_exited_at = now
                zero_deadline = zero_exited_at + zero_grace
                if stage is not None and http_at is not None:
                    # An existing window already started loading local assets after single-instance handoff.
                    zero_deadline = max(zero_deadline, min(deadline, http_at + progress_grace))
                if now >= zero_deadline:
                    self._last_exit_code, self._last_http_stage = 0, stage
                    return False, self._format_exit(0, stage)
            remaining = deadline - now
            if remaining <= 0:
                self._last_exit_code, self._last_http_stage = code, stage
                return False, self._format_exit(code, stage)
            time.sleep(min(WINDOW_POLL_STEP, remaining))
        return True, None

    def _record_window_attempt(self, profile, mode, started_at, reason, code, stage, process=None):
        if process is not None:
            winsys.wait_window_logs(process, timeout=0.5)
        boot_tail, chrome_tail = winsys.read_window_diag_logs(profile)
        entry = {
            "mode": mode,
            "elapsed": round(max(0.0, time.monotonic() - started_at), 1),
            "reason": reason,
            "code": code,
            "stage": stage or "未收到本地请求",
            "procs": winsys.window_process_count(),
            "locks": winsys.profile_lock_files(profile),
        }
        with self.count_lock:
            self._window_diag["attempts"] = (self._window_diag["attempts"] + [entry])[-6:]
            if boot_tail:
                self._window_diag["boot_tail"] = boot_tail
            if chrome_tail:
                self._window_diag["chrome_tail"] = chrome_tail

    def diag_lines(self):
        """Detailed window environment & recovery lines appended to diagnostics."""
        with self.count_lock:
            mode = "浏览器回退" if self._browser_fallback else ("兼容模式" if self._safe_window else "普通模式")
            profile = self._window_profile
            stale_cleaned = self._window_diag["stale_cleaned"]
            attempts = list(self._window_diag["attempts"])
            boot_tail = list(self._window_diag["boot_tail"])
            chrome_tail = list(self._window_diag["chrome_tail"])
        if profile is not None:
            live_boot, live_chrome = winsys.read_window_diag_logs(profile, limit=16)
            if live_boot:
                boot_tail = live_boot
            if live_chrome and not chrome_tail:
                chrome_tail = live_chrome
        info = winsys.window_install_info()
        desktop = (self.app.settings.get("ui") or {}).get("desktop") is True
        saved_safe = bool(self.app.window_safe()) if hasattr(self.app, "window_safe") else False
        locks = winsys.profile_lock_files(profile) if profile else []
        dir_text = f"存在({info['file_count']}项)" if info["exists"] else "不存在"
        exe_text = f"{info['exe_size'] // 1024}KB" if isinstance(info["exe_size"], int) else "无"
        engine = info.get("engine") or "electron"
        wv2 = info.get("webview2")
        if isinstance(wv2, dict):
            if wv2.get("installed"):
                wv2_text = f"{wv2.get('version') or '?'}({wv2.get('channel') or 'stable'}/{wv2.get('scope') or '?'})"
            else:
                wv2_text = "未安装"
        else:
            wv2_text = "非Windows"
        extra_shell = f"热更新入口={'有' if info['has_bootstrap'] else '无'}" if engine == "electron" \
            else f"LoaderDLL={'有' if info.get('has_loader_dll') else '直连系统'}"
        lines = [
            f"窗口状态：{mode}；引擎={engine}；系统WebView2={wv2_text}；兼容记忆={'是' if saved_safe else '否'}；"
            f"桌面弹窗={'开' if desktop else '关'}；"
            f"当前窗口进程={winsys.window_process_count()}（启动清理={stale_cleaned}）；"
            f"目录={dir_text}/exe={exe_text}/{extra_shell}；"
            f"缺失={'、'.join(info['missing']) or '无'}；锁文件={'、'.join(locks) or '无'}"
        ]
        if attempts or boot_tail or chrome_tail:
            lines.append("窗口诊断：")
            for idx, item in enumerate(attempts, 1):
                lock_text = "、".join(item["locks"]) or "无"
                lines.append(
                    f"  尝试 {idx}（{item['mode']}，{item['elapsed']:.1f}s）：{item['reason']}；"
                    f"HTTP={item['stage']}；窗口进程={item['procs']}；锁文件={lock_text}"
                )
            if boot_tail:
                lines.append("  启动追踪：" + " -> ".join(boot_tail[-14:]))
            elif attempts:
                lines.append("  启动追踪：无（进程未进入启动日志，或为旧完整包）")
            if chrome_tail:
                for line in chrome_tail[-6:]:
                    lines.append(f"  内核日志：{line}")
        return lines

    def _auto_report_window_issue(self, reason=None):
        """Send diagnostics once per launch when the Electron window failed to render."""
        with self.count_lock:
            if self._window_diag_sent:
                return
            self._window_diag_sent = True
            self._window_diag["auto_reason"] = reason
        with self.app.lock:
            has_tokens = bool(self.app.tokens)
        if not has_tokens:
            return

        def send():
            try:
                try:
                    self.app.send_diagnostics(reason=f"自动上报（{reason}）" if reason else "自动上报（窗口异常）")
                except TypeError:
                    self.app.send_diagnostics()
            except Exception:
                pass

        threading.Thread(target=send, name="window-diag", daemon=True).start()

    def _open_with_recovery(self, profile, *, launcher=None, browser=None, close_all=None):
        """Open Electron and recover automatically if the renderer fails to initialize (blank screen):
        1) Retry once with GPU disabled; 2) Fall back to the system default browser."""
        launcher = launcher or winsys.open_window
        browser = browser or winsys.open_browser
        close_all = close_all or winsys.close_windows
        with self.count_lock:
            self._window_attempt += 1
            attempt = self._window_attempt
            use_browser = self._browser_fallback
            use_safe = self._safe_window
            self._window_http_stage = None
            self._window_http_at = None
            self._window_profile = Path(profile)
        if use_browser:
            browser(self.url)
            return
        missing = winsys.window_missing_files()
        if missing:
            in_temp = winsys.running_from_temp()
            cause = "可能程序未解压直接运行导致文件被清理" if in_temp else "可能压缩包未完整解压或文件被安全软件误删，请重新解压完整包"
            self.app.log(
                f"内置窗口缺少必要文件（{'、'.join(missing)}），{cause}，已改用系统默认浏览器打开",
                "warn",
            )
            with self.count_lock:
                self._browser_fallback = True
                self.opened_at = None
            browser(self.url)
            if not in_temp:
                self._auto_report_window_issue(f"窗口缺少必要文件：{'、'.join(missing)}")
            return
        on_log = lambda line: self.app.log(f"窗口输出：{line}", "warn")
        extra = SAFE_WINDOW_ARGS if use_safe else ()
        first_started = time.monotonic()
        try:
            process = launcher(self.url, profile, extra_args=extra, on_log=on_log)
        except OSError as exc:
            self.app.log(f"内置窗口启动失败（{exc}），已改用系统默认浏览器打开", "warn")
            with self.count_lock:
                self._browser_fallback = True
                self.opened_at = None
            browser(self.url)
            self._auto_report_window_issue(f"窗口启动失败：{exc}")
            return
        if process is None:
            return  # launcher already fell back to the system browser

        def watch():
            # Cold-starting Electron (even with remembered safe mode) still needs the full cold-start timeout.
            first_timeout = WINDOW_READY_TIMEOUT
            ok, reason = self._wait_window_ready(process, attempt, first_timeout)
            if ok:
                return
            first_code = self._last_exit_code
            first_stage = self._last_http_stage
            first_reason = reason
            self._record_window_attempt(
                profile, "兼容" if use_safe else "普通", first_started, reason, first_code, first_stage, process
            )
            if first_code == WINDOW_EXIT_NO_WEBVIEW2:
                self.app.log(
                    "系统未安装 Microsoft Edge WebView2 运行时，已改用系统默认浏览器打开（安装官方 WebView2 运行时后可恢复内置窗口）",
                    "warn",
                )
                close_all(wait=True)
                with self.count_lock:
                    if self._window_attempt != attempt or self.open_pages or self.app.quit.is_set():
                        return
                    self._browser_fallback = True
                    self._browser_fallback_no_wv2 = True
                    self.opened_at = None
                browser(self.url)
                self._auto_report_window_issue("回退浏览器，原因：系统缺少 WebView2 运行时")
                return
            if not use_safe:
                self.app.log(f"内置窗口未能正常显示（{reason}），正在尝试兼容模式重新打开", "warn")
                close_all(wait=True)
                cleaned = winsys.cleanup_stale_windows()
                if cleaned:
                    self.app.log(f"已清理 {cleaned} 个残留窗口进程", "warn")
                self._clear_window_cache(profile)
                with self.count_lock:
                    if self._window_attempt != attempt or self.open_pages or self.app.quit.is_set():
                        return
                    self.opened_at = time.monotonic()
                    self._window_http_stage = None
                    self._window_http_at = None
                retry_started = time.monotonic()
                try:
                    retry_proc = launcher(self.url, profile, extra_args=SAFE_WINDOW_ARGS, on_log=on_log)
                except OSError as exc:
                    retry_proc, reason = None, str(exc)
                    self._record_window_attempt(profile, "兼容", retry_started, reason, None, None)
                else:
                    if retry_proc is None:
                        return
                    retry_timeout = min(WINDOW_RETRY_TIMEOUT, WINDOW_READY_TIMEOUT)
                    ok2, reason = self._wait_window_ready(retry_proc, attempt, retry_timeout)
                    if ok2:
                        # Do not permanently disable GPU when the first failure was only a stale
                        # single-instance process (exit 0) rather than a GPU/render failure.
                        if first_code != 0:
                            with self.count_lock:
                                if self.open_pages:
                                    self._safe_window = True
                            if hasattr(self.app, "set_window_safe"):
                                self.app.set_window_safe(True)
                        self.app.log("已以兼容模式打开窗口")
                        self._auto_report_window_issue(f"兼容模式恢复，首次失败：{first_reason}")
                        return
                    self._record_window_attempt(
                        profile, "兼容", retry_started, reason, self._last_exit_code, self._last_http_stage, retry_proc
                    )
            self.app.log(f"内置窗口未能正常显示（{reason}），已改用系统默认浏览器打开", "warn")
            close_all(wait=True)
            winsys.cleanup_stale_windows()
            with self.count_lock:
                if self._window_attempt != attempt or self.open_pages or self.app.quit.is_set():
                    return
                self._browser_fallback = True
                self.opened_at = None
            browser(self.url)
            self._auto_report_window_issue(f"回退浏览器，原因：{reason}")

        threading.Thread(target=watch, name="window-watch", daemon=True).start()

    def show(self):
        """Bring the window to the front, or open one if none is open or on its way."""
        with self.show_lock:
            with self.count_lock:
                open_now = bool(self.open_pages)
            # Only a page of this program counts: a window left by an earlier run shows nothing.
            if open_now and winsys.focus_window(TITLE):
                return "front"
            with self.count_lock:
                if self.opened_at is not None and time.monotonic() - self.opened_at < OPENING:
                    return "opening"  # a click while the window starts must not open a second window
                self.opened_at = time.monotonic()
            self.opener()
            return "opened"

    def page_gone(self, page):
        """A page closed (it said so, or its events stream broke); said twice is fine."""
        empty = False
        with self.count_lock:
            if page in self.open_pages:
                self.open_pages.discard(page)
                if not self.open_pages:
                    self.alone_since = time.monotonic()
                    empty = True
        if empty and getattr(self.app, "chat", None) is not None:
            self.app.chat.report_presence(viewing=False, force=True)

    def closed(self):
        """Whether the last page has been gone a while (not merely reloading)."""
        with self.count_lock:
            return self.seen_page and not self.open_pages and self.alone_since is not None and \
                time.monotonic() - self.alone_since > CLOSED_AFTER

    def is_open(self):
        """Whether a window is open, opening, or only just closed (not yet settled in tray)."""
        with self.count_lock:
            if self.open_pages:
                return True
            if self.opened_at is not None and time.monotonic() - self.opened_at < OPENING:
                return True
            if self.seen_page and self.alone_since is not None and time.monotonic() - self.alone_since <= CLOSED_AFTER:
                return True
            return False

    def act(self, action, body):
        app = self.app
        index = body.get("index")
        if action in ("remove_token", "chat_use", "bark_bind", "ntfy_bind", "bark_copy", "bark_unbind", "bark_test", "set_local_notify", "personal", "query_share", "latest_battle", "export_players", "export", "phone", "phone_status", "phone_copy", "rejoin_answer", "stop_computer", "live_coach_info", "live_coach_window", "live_coach_remote_poll", "live_coach_remote_cmd", "live_coach_queue", "live_coach_recommend", "live_coach_renderer_start", "live_coach_renderer_stop") and type(index) is not int:
            raise ValueError("没有这个账号")
        if action == "live_coach_open" and index is not None and type(index) is not int:
            raise ValueError("没有这个账号")
        if action == "bark_copy" and type(body.get("source")) is not int:
            raise ValueError("没有这个账号")
        actions = {
            "start": app.start,
            "restart_capture": app.restart,  # a capture that saw nothing after a network change
            "quit": lambda: threading.Thread(target=self.quit, daemon=True).start(),
            "show": self.show,
            "closing": lambda: self.page_gone(str(body.get("page") or "")),
            "add_token": lambda: app.add_token(body.get("token") or ""),
            "join_public": app.join_public,
            "remove_token": lambda: app.remove_token(int(index)),
            "refresh_accounts": app.poke.set,
            "latest_battle": lambda: app.latest_battle(index, body.get("role")),
            "bark_bind": lambda: app.bark_bind(int(index), body.get("address")),
            "ntfy_bind": lambda: app.ntfy_bind(int(index)),
            "bark_copy": lambda: app.bark_copy(int(index), int(body.get("source"))),
            "bark_unbind": lambda: app.bark_unbind(int(index)),
            "bark_test": lambda: app.bark_test(int(index)),
            "set_local_notify": lambda: app.set_local_notify(int(index), body.get("enabled")),
            "rejoin_answer": lambda: app.rejoin_answer(int(index), body.get("answer")),
            "stop_computer": lambda: app.stop_computer(int(index), body.get("device")),
            "set_setting": lambda: app.set_setting(body.get("name"), body.get("value")),
            "banner_test": app.banner_test,
            "set_ui": lambda: app.set_ui(body.get("key"), body.get("value")),
            "set_notice_pref": lambda: app.set_notice_pref(body.get("key"), body.get("value"), report=True),
            "personal": lambda: app.personal(int(index), body.get("page"), body.get("query"), body.get("role")),
            "query_share": lambda: app.query_share(int(index), body.get("op")),
            "export_players": lambda: app.export_players(int(index)),
            "export": lambda: app.export(int(index), body.get("kind"), body.get("role")),
            "phone": lambda: app.phone(int(index), reset=body.get("reset") is True, part=body.get("part")),
            "phone_status": lambda: app.phone(int(index), status=True),
            "phone_copy": lambda: app.phone_copy(index, body.get("handle")),
            "live_coach_open": lambda: app.open_live_coach(int(index) if index is not None else None, mode=body.get("mode")),
            "live_coach_info": lambda: app.live_coach_info(int(index)),
            "live_coach_window": lambda: app.live_coach_window(int(index), body.get("live_start"), body.get("live_end")),
            "live_coach_remote_poll": lambda: app.live_coach_remote_poll(
                int(index),
                rev=body.get("rev") if type(body.get("rev")) is int else None,
                state_seq=body.get("state_seq") if type(body.get("state_seq")) is int else None,
                wait=body.get("wait") if type(body.get("wait")) is int else None,
                history=body.get("history") if body.get("history") is not None else None,
                online=body.get("online") if body.get("online") is not None else None,
            ),
            "live_coach_remote_cmd": lambda: app.live_coach_remote_cmd(int(index), body.get("cmd")),
            "live_coach_queue": lambda: app.live_coach_queue(int(index), body.get("body")),
            "live_coach_recommend": lambda: app.live_coach_recommend(
                int(index),
                card=body.get("card") if isinstance(body.get("card"), str) else None,
                top=body.get("top") if type(body.get("top")) is int else None,
                wander=body.get("wander") if isinstance(body.get("wander"), bool) else None,
                view=body.get("view") if isinstance(body.get("view"), str) else None,
                must=body.get("must") if type(body.get("must")) is int else None,
                try_target=body.get("try_target") if isinstance(body.get("try_target"), str) else None,
            ),
            "live_coach_renderer_set": lambda: app.live_coach_renderer_set(body.get("url")),
            "live_coach_renderer_start": lambda: app.live_coach_renderer_start(
                int(index),
                layout=body.get("layout"),
                preview=body.get("preview") if isinstance(body.get("preview"), bool) else None,
            ),
            "live_coach_renderer_stop": lambda: app.live_coach_renderer_stop(int(index)),
            "live_coach_bgm": lambda: app.live_coach_bgm(body.get("op")),
            "chat_send": lambda: app.chat.send(body.get("text")),
            "chat_image": lambda: app.chat.send_image(image_data(body.get("data")), body.get("type"), body.get("w"), body.get("h")),
            "chat_older": lambda: app.chat.older(body.get("before")),
            "chat_recall": lambda: app.chat.recall(body.get("id")),
            "chat_rename": lambda: app.chat.rename(body.get("name")),
            "chat_mention_push": lambda: app.chat.set_mention_push(body.get("on")),
            "chat_presence": lambda: app.chat.report_presence(body.get("viewing"), body.get("read_id")),
            "chat_web_logout": app.chat.web_logout,
            "chat_use": lambda: app.use_chat(int(index)),
            "pick_dumpcap": app.pick_dumpcap,
            "forget_dumpcap": app.forget_dumpcap,
            "check_update": lambda: app.check_update(manual=True),
            "restart_for_update": lambda: self.restart_for_update(),
            "defer_update": app.defer_update,
            "diagnostics": app.diagnostics,
            "send_diagnostics": app.send_diagnostics,
            "open_installer": lambda: open_installer(app.opener),
        }
        if not isinstance(action, str) or action not in actions:
            raise ValueError("unknown action")
        return actions[action]()

    def restart_for_update(self):
        self.app.restart_for_update()
        threading.Thread(target=self.quit, daemon=True).start()

    def quit(self):
        self.app.shutdown()
        self.shutdown()


def image_data(value):
    """The page's image (base64) as bytes; ValueError when it is not."""
    import base64
    import binascii
    if not isinstance(value, str):
        raise ValueError("图片不对")
    try:
        return base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("图片不对") from None


def open_installer(opener):
    """Run a Wireshark installer shipped next to the exe, else open the download link the website gives."""
    installer = next(iter(sorted(winsys.frozen_folder().glob("Wireshark-*.exe"), reverse=True)), None)
    if installer is not None and winsys.WINDOWS:
        import os
        os.startfile(installer)
        return "installer"
    import webbrowser
    from .update import wireshark_url
    if not webbrowser.open(wireshark_url(opener)):
        raise ValueError("未能打开下载页，请检查默认浏览器后重试。")
    return "download"


def running_window(state_dir):
    """The URL of a window already running for this state folder, or None."""
    try:
        value = json.loads((Path(state_dir) / "window.json").read_text())
        url = value["url"]
        request = Request(url.split("/?")[0] + "/api/ping", headers={"Cookie": f"{COOKIE}={value['key']}"})
        with build_opener(ProxyHandler({})).open(request, timeout=3) as response:
            return url if response.status == 200 else None
    except (OSError, ValueError, KeyError):
        return None


def ask(state_dir, action):
    """Ask the program already running to do `action`: True if it did."""
    try:
        value = json.loads((Path(state_dir) / "window.json").read_text())
        origin = value["url"].split("/?")[0]
        request = Request(origin + "/api/action", data=json.dumps({"action": action}).encode(),
                          headers={"Cookie": f"{COOKIE}={value['key']}", "Origin": origin,
                                   "Content-Type": "application/json"})
        with build_opener(ProxyHandler({})).open(request, timeout=5) as response:
            return response.status == 200
    except (OSError, ValueError, KeyError):
        return False


def ask_to_show(state_dir):
    """Ask the program already running to show its window: True if it did."""
    winsys.let_others_focus()  # this start is what the player clicked, so it may give the front away
    return ask(state_dir, "show")


def running_version(state_dir):
    """The version of the program already running, or None when none answers (or it does not say)."""
    try:
        value = json.loads((Path(state_dir) / "window.json").read_text())
        origin = value["url"].split("/?")[0]
        far = 10 ** 15  # past every notice, log line and chat message: only the version is wanted
        request = Request(f"{origin}/api/state?n={far}&l={far}&c={far}", headers={"Cookie": f"{COOKIE}={value['key']}"})
        with build_opener(ProxyHandler({})).open(request, timeout=5) as response:
            return str(json.load(response)["app_version"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def take_over(state_dir):
    """When the program already running is older than this one, ask it to quit: True if it was.
    A player who closed only the window (the program stays in the tray) and started it again
    after an update downloaded its code would otherwise get the old version's window back
    (2026-11-11 user: "updated and restarted, still the old version")."""
    running = running_version(state_dir)
    if running is None or not version(__version__) > version(running):
        return False
    return ask(state_dir, "quit")


def gone(state_dir, held=None):
    """Wait (at most TAKE_OVER seconds) for the program asked to quit to be gone -> the window
    lock (`held`, when this start already has it), or None if it is still there."""
    deadline = time.monotonic() + TAKE_OVER
    while True:
        if held is None:
            try:
                held = lock(Path(state_dir) / "window.lock")
            except RuntimeError:
                pass
        if held is not None and not running_window(state_dir):
            return held
        if time.monotonic() >= deadline:
            if held is not None:
                held.close()
            return None
        time.sleep(0.5)


def show_running(state_dir, show, wait=0):
    """Bring up the window of the program already running, which may still be starting (`wait`
    seconds): False when no window answered."""
    deadline = time.monotonic() + wait
    while True:
        url = running_window(state_dir)
        if url:
            if not ask_to_show(state_dir):
                show(url, state_dir / "window")
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.5)


def main(server, state_dir, background=False, show=None, after=None):
    """Run the window until it is closed (or quit), one program per state folder: a second start
    only brings up the first one's window, unless it is a newer version (then the first quits). `show(url, profile)` opens the page.
    `after`: the process this one restarts (for an update), which must be gone first."""
    fallback_show = show or winsys.open_window
    state_dir = Path(state_dir)
    if after:
        winsys.wait_exit(after, timeout=30)
    # window.json alone let two run: it is written seconds after the start (a double click, or a
    # click during the start at login) and a busy first one can miss the ping. Two programs would
    # also overwrite each other's saved tokens.
    try:
        held = lock(state_dir / "window.lock")
    except RuntimeError:
        held = None
    stay = False
    if held is None or running_window(state_dir):  # running_window: a version from before this lock
        taken = gone(state_dir, held) if take_over(state_dir) else None
        if taken is None:
            if held is not None:
                held.close()
            if not background:
                show_running(state_dir, fallback_show, FIRST_STARTING if held is None else 0)
            return
        # It ran in the tray: so does this one, its window closed or not.
        held, stay = taken, True
    try:
        run(server, state_dir, background, show, stay)
    finally:
        held.close()


def write_private(path, text):
    """Write `text` readable by this user only (the window's key is in it)."""
    handle = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.chmod(path, 0o600)  # one made earlier with the default permissions
    except OSError:
        pass
    with os.fdopen(handle, "w", encoding="utf-8") as file:
        file.write(text)


def run(server, state_dir, background, show, stay=False):
    """The program itself, once it is the only one."""
    winsys.sharp()
    app = App(server, state_dir)
    window = Window(app)
    app.window_open = window.is_open
    app.window_diag = window.diag_lines
    profile = state_dir / "window"
    stale = winsys.cleanup_stale_windows()
    if stale:
        window._window_diag["stale_cleaned"] = stale
        app.log(f"启动前清理了 {stale} 个残留窗口进程", "warn")
    window.opener = (lambda: window._open_with_recovery(profile)) if show is None else (lambda: show(window.url, profile))
    def open_banner_window():
        if not app.notices_enabled():
            return None
        with window.count_lock:
            # Native WebView2 shell draws top banners directly with Win32 GDI+ (independent of WebView2),
            # so banners still work when the main window fell back specifically due to missing WebView2
            # (never when stzb-window.exe itself failed to launch or files are missing).
            if window._browser_fallback and not (
                window._browser_fallback_no_wv2 and winsys.window_engine() == "webview2"
            ):
                return None
            extra = SAFE_WINDOW_ARGS if window._safe_window else ()
        return winsys.open_banner(
            window.url, profile, extra_args=extra, on_log=lambda line: app.log(f"桌面弹窗输出：{line}", "warn"))

    window.banner_opener = open_banner_window
    state_dir.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(state_dir / "browser", ignore_errors=True)  # Edge's data, from before the window was Electron
    marker = state_dir / "window.json"
    write_private(marker, json.dumps({"url": window.url, "key": window.key}))
    threading.Thread(target=window.serve_forever, name="window", daemon=True).start()
    app.begin()
    tray = winsys.Tray(TITLE, on_open=window.show, icon=UI / "icon.ico",
                       on_quit=lambda: threading.Thread(target=window.quit, daemon=True).start())
    tray.start()
    if not background:
        window.show()
    try:
        while not app.quit.wait(1):
            window.keep_banner()
            # Started at login it stays, as does a player's choice to keep it running.
            if window.closed() and not (background or stay or app.settings["keep_running"]):
                window.quit()
    except KeyboardInterrupt:
        window.quit()
    finally:
        hidden = window.closed() or not window.seen_page  # a restart keeps the window shut
        tray.close()
        winsys.close_windows()
        marker.unlink(missing_ok=True)
    sys.stdout, sys.stderr = sys.__stdout__, sys.__stderr__
    if app.relaunch:
        winsys.relaunch(background=hidden)
