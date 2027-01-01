"""What the window needs from Windows: start at login, a file picker, the window (Electron), Npcap, the tray icon,
bringing the window to the front.

Everything here does nothing (or says "not available") on other systems, where the window
is only used for development.
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from .privacy import redact

WINDOWS = os.name == "nt"
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_NAME = "率土战局"


def autostart_command():
    """What Windows runs at login: this exe in the background (only a packaged exe can)."""
    if not getattr(sys, "frozen", False):
        return None
    return f'"{sys.executable}" --background'


def autostart():
    """Whether this exe starts at login."""
    if not WINDOWS:
        return False
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
            return winreg.QueryValueEx(key, RUN_NAME)[0] == autostart_command()
    except OSError:
        return False


def set_autostart(enabled):
    import winreg
    command = autostart_command()
    if command is None:
        raise RuntimeError("只有打包好的 exe 才能设置开机启动")
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
        if enabled:
            winreg.SetValueEx(key, RUN_NAME, 0, winreg.REG_SZ, command)
        else:
            try:
                winreg.DeleteValue(key, RUN_NAME)
            except FileNotFoundError:
                pass


def npcap_installed():
    """True or False on Windows (the Npcap driver's service is registered and the wpcap.dll dumpcap loads
    is there: an uninstall or a broken install can leave the service alone), None elsewhere."""
    if not WINDOWS:
        return None
    import winreg
    try:
        winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Services\npcap").Close()
    except OSError:
        return False
    return (Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "Npcap" / "wpcap.dll").is_file()


def window_command():
    """How to start the window: ST_WINDOW_EXE override, [its exe] in the package, [electron, the
    electron folder] from source (ST_ELECTRON, else electron on PATH), or None."""
    override = os.environ.get("ST_WINDOW_EXE")
    if override and Path(override).is_file():
        return [override]
    exe = frozen_folder() / "window" / ("stzb-window.exe" if WINDOWS else "stzb-window")
    if exe.is_file():
        return [str(exe)]
    source = Path(__file__).resolve().parent.parent / "electron"
    electron = os.environ.get("ST_ELECTRON") or shutil.which("electron")
    if electron and (source / "main.js").is_file():
        return [electron, str(source)]
    return None


_OPENED = []  # the windows started, closed with the program
_OPENED_LOCK = threading.Lock()
_SECRET_RE = re.compile(r"([?&]k=)[^&\s\"']+|(sta_)[A-Za-z0-9_-]{8,}")
_USER_PATH_RE = re.compile(r"([A-Za-z]:\\Users\\|/home/)([^\\/]+)", re.IGNORECASE)
_NOISE_WINDOW_RE = re.compile(r"^libpng warning: iCCP:", re.IGNORECASE)
_BLOCKED_WINDOW_ENV = frozenset({
    "ELECTRON_RUN_AS_NODE",
    "ELECTRON_NO_ASAR",
    "ELECTRON_OVERRIDE_DIST_PATH",
    "ELECTRON_ENABLE_RUN_AS_NODE",
    "NODE_OPTIONS",
})
_ARCHIVE_TEMP_RE = re.compile(r"^(?:bnz\.|rar\$|7zo|temp\d+_|wz[0-9a-f]{3,})", re.IGNORECASE)
_PROFILE_LOCK_NAMES = ("lockfile", "SingletonLock", "SingletonCookie", "SingletonSocket")


def redact_path(path):
    """Replace the OS user name in a path so diagnostics never expose it."""
    return _USER_PATH_RE.sub(r"\1<user>", str(path or ""))


def _clean_window_env(base=None):
    """Strip Node/Electron override vars so stzb-window.exe never boots in Node-only mode."""
    source = os.environ if base is None else base
    return {key: value for key, value in source.items() if key.upper() not in _BLOCKED_WINDOW_ENV}


def running_from_temp(folder=None):
    """Whether the packaged program is running out of a system/archive temporary folder."""
    if folder is None:
        if not getattr(sys, "frozen", False):
            return False
        folder = frozen_folder()
    target = Path(folder)
    try:
        resolved = target.resolve()
    except OSError:
        resolved = target
    for part in resolved.parts:
        if _ARCHIVE_TEMP_RE.match(part):
            return True
    roots = []
    for candidate in (tempfile.gettempdir(), os.environ.get("TEMP"), os.environ.get("TMP")):
        if not candidate:
            continue
        try:
            roots.append(os.path.normcase(str(Path(candidate).resolve())))
        except OSError:
            roots.append(os.path.normcase(str(candidate)))
    target_norm = os.path.normcase(str(resolved))
    for root in roots:
        if target_norm == root or target_norm.startswith(root.rstrip("\\/") + os.sep):
            return True
    return False


def webview2_runtime_info():
    """Installed Microsoft Edge WebView2 Runtime metadata on Windows, or None elsewhere."""
    if not WINDOWS:
        return None
    import winreg
    channels = (
        ("stable", "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"),
        ("beta", "{2CD8A007-E189-409D-A2C8-9AF4EF3C72AA}"),
        ("dev", "{0D50BFEC-CD6A-4F9A-964C-C7416E3ACB10}"),
        ("canary", "{65C35B14-6C1D-4122-AC46-7148CC9D6497}"),
    )
    access = winreg.KEY_READ | getattr(winreg, "KEY_WOW64_32KEY", 0)
    for channel, guid in channels:
        subkey = rf"Software\Microsoft\EdgeUpdate\ClientState\{guid}"
        for scope, root in (("machine", winreg.HKEY_LOCAL_MACHINE), ("user", winreg.HKEY_CURRENT_USER)):
            try:
                with winreg.OpenKey(root, subkey, 0, access) as key:
                    eb_dir, _ = winreg.QueryValueEx(key, "EBWebView")
                    if eb_dir:
                        ver = Path(str(eb_dir)).name
                        return {"installed": True, "version": ver, "channel": channel, "scope": scope}
            except OSError:
                continue
    return {"installed": False, "version": None, "channel": None, "scope": None}


def _window_dir(folder=None):
    """Resolve the active window shell directory (honoring ST_WINDOW_EXE when folder is omitted)."""
    if folder is None:
        override = os.environ.get("ST_WINDOW_EXE")
        if override and Path(override).is_file():
            return Path(override).resolve().parent
        folder = frozen_folder()
    return Path(folder) / "window"


def window_engine(folder=None):
    """Detect whether the packaged window folder uses the native WebView2 shell or Electron."""
    window_dir = _window_dir(folder)
    meta_path = window_dir / "window.json"
    if meta_path.is_file():
        try:
            import json
            data = json.loads(meta_path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("engine") == "webview2":
                return "webview2"
        except (OSError, ValueError):
            pass
    exe_name = "stzb-window.exe" if WINDOWS else "stzb-window"
    if (window_dir / exe_name).is_file() \
            and not (window_dir / "resources").is_dir() \
            and not (window_dir / "icudtl.dat").is_file():
        return "webview2"
    return "electron"


def window_missing_files(folder=None):
    """Packaged window files missing on disk (e.g. archive temp dir cleaned or incomplete extract)."""
    if folder is None:
        override = os.environ.get("ST_WINDOW_EXE")
        if override and Path(override).is_file():
            return []
        if not getattr(sys, "frozen", False):
            return []
    window_dir = _window_dir(folder)
    exe_name = "stzb-window.exe" if WINDOWS else "stzb-window"
    if window_engine(folder) == "webview2":
        return [] if (window_dir / exe_name).is_file() else [exe_name]
    required = (
        exe_name,
        "icudtl.dat",
        "resources.pak",
        "v8_context_snapshot.bin",
        "resources/app/package.json",
        "resources/app/main.js",
    )
    missing = []
    for name in required:
        if not (window_dir / name).is_file():
            missing.append(name)
    return missing


def window_install_info(folder=None):
    """Summary of the packaged window folder for diagnostics (safe to call from source too)."""
    window_dir = _window_dir(folder)
    exe_name = "stzb-window.exe" if WINDOWS else "stzb-window"
    exe_path = window_dir / exe_name
    exists = window_dir.is_dir()
    engine = window_engine(folder)
    try:
        file_count = sum(1 for _ in window_dir.iterdir()) if exists else 0
    except OSError:
        file_count = -1
    try:
        exe_size = exe_path.stat().st_size if exe_path.is_file() else None
    except OSError:
        exe_size = None
    return {
        "exists": exists,
        "engine": engine,
        "file_count": file_count,
        "exe_size": exe_size,
        "has_bootstrap": (window_dir / "resources" / "app" / "bootstrap.js").is_file(),
        "has_loader_dll": (window_dir / "WebView2Loader.dll").is_file(),
        "webview2": webview2_runtime_info(),
        "missing": window_missing_files(folder) if (getattr(sys, "frozen", False) or exists) else [],
    }


def profile_lock_files(profile):
    """Chromium single-instance lock files currently present in `profile`."""
    root = Path(profile)
    found = []
    for name in _PROFILE_LOCK_NAMES:
        try:
            if (root / name).exists() or (root / name).is_symlink():
                found.append(name)
        except OSError:
            pass
    return found


def window_diag_paths(profile):
    """Paths for Electron boot trace and Chromium error log files next to `profile`."""
    base = Path(profile).parent
    return base / "window-boot.log", base / "window-chrome.log"


def read_window_diag_logs(profile, limit=12):
    """Read sanitized tails of Electron boot trace and Chromium error logs."""
    boot_path, chrome_path = window_diag_paths(profile)
    boot_lines = []
    chrome_lines = []
    try:
        if boot_path.is_file():
            raw = boot_path.read_text(encoding="utf-8", errors="replace").splitlines()
            boot_lines = [_sanitize_window_line(line.strip())[:240] for line in raw if line.strip()][-limit:]
    except OSError:
        pass
    try:
        if chrome_path.is_file():
            raw = chrome_path.read_text(encoding="utf-8", errors="replace").splitlines()
            cleaned = [line.strip() for line in raw if line.strip() and not _NOISE_WINDOW_RE.match(line.strip())]
            important = [line for line in cleaned if any(tag in line for tag in ("ERROR:", "FATAL:", "WARNING:", "crash", "fail", "Fail", "Exception"))]
            chosen = important[-limit:] if important else cleaned[-min(limit, 6):]
            chrome_lines = [_sanitize_window_line(redact_path(line))[:240] for line in chosen]
    except OSError:
        pass
    return boot_lines, chrome_lines


def _sanitize_window_line(text):
    return _SECRET_RE.sub(lambda m: f"{m.group(1)}***" if m.group(1) else "sta_***", redact(text))


def _drain_window_stderr(process, on_log, limit=40):
    stream = getattr(process, "stdout", None) or getattr(process, "stderr", None)
    if stream is None:
        return
    logged = 0
    last = None
    try:
        for raw in stream:
            if not on_log or logged >= limit:
                continue
            line = raw.decode("utf-8", "replace").strip()
            if not line or _NOISE_WINDOW_RE.match(line):
                continue
            clean = _sanitize_window_line(redact_path(line))[:300]
            if clean == last:
                continue
            last = clean
            logged += 1
            on_log(clean)
    except OSError:
        pass
    finally:
        try:
            stream.close()
        except OSError:
            pass


def wait_window_logs(process, timeout=0.5):
    """Give the stderr reader thread a brief chance to flush trailing lines after process exit."""
    thread = getattr(process, "_stzb_log_thread", None)
    if thread is not None and thread.is_alive():
        thread.join(timeout=timeout)


def _spawn_window(args, on_log=None):
    env = _clean_window_env()
    if on_log:
        env["ELECTRON_ENABLE_LOGGING"] = "1"
    kwargs = {"env": env}
    if on_log:
        # Merge stderr into stdout via PIPE instead of DEVNULL: Windows systems with a disabled
        # Null.sys driver raise FileNotFoundError on 'nul'.
        kwargs.update(stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    process = subprocess.Popen(args, **kwargs)
    with _OPENED_LOCK:
        _OPENED[:] = [item for item in _OPENED if item.poll() is None]
        _OPENED.append(process)
    if on_log:
        thread = threading.Thread(target=_drain_window_stderr, args=(process, on_log), name="window-stderr", daemon=True)
        try:
            process._stzb_log_thread = thread
        except (AttributeError, TypeError):
            pass
        thread.start()
    return process


def open_browser(url):
    import webbrowser
    webbrowser.open(url)


def open_window(url, profile, extra_args=(), on_log=None):
    """Show `url` in the program's own window (Electron), else in the default browser.

    `profile`: the window's data folder. Returns the Electron Popen handle, or None when
    opened in the default browser.
    """
    command = window_command()
    if command:
        diag_args = []
        if on_log:
            boot_log, chrome_log = window_diag_paths(profile)
            try:
                boot_log.parent.mkdir(parents=True, exist_ok=True)
                boot_log.unlink(missing_ok=True)
                chrome_log.unlink(missing_ok=True)
            except OSError:
                pass
            diag_args.append(f"--diag-log={boot_log}")
            if not any(str(arg).startswith("--enable-logging") for arg in extra_args):
                diag_args.extend(["--enable-logging", "--log-level=3"])
            if not any(str(arg).startswith("--log-file=") for arg in extra_args):
                diag_args.append(f"--log-file={chrome_log}")
        return _spawn_window(
            [*command, "--no-proxy-server", *diag_args, *extra_args, url, f"--profile={profile}"],
            on_log=on_log,
        )
    open_browser(url)
    return None


def open_banner(url, profile, extra_args=(), on_log=None):
    """Start the top-of-screen banners, in the window's process when it runs (Electron only: a
    browser could not show them above a game)."""
    command = window_command()
    if command:
        return _spawn_window([*command, "--no-proxy-server", *extra_args, url, f"--profile={profile}", "--banner-only"], on_log=on_log)
    return None


def _system32_exe(name):
    root = os.environ.get("SystemRoot") or r"C:\Windows"
    return os.path.join(root, "System32", name)


def _kill_process_tree(process):
    pid = getattr(process, "pid", None)
    if WINDOWS and isinstance(pid, int) and pid > 0:
        try:
            subprocess.run(
                [_system32_exe("taskkill.exe"), "/PID", str(pid), "/T", "/F"],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                timeout=3,
                check=False,
            )
            return
        except (OSError, subprocess.SubprocessError):
            pass
    try:
        process.terminate()
    except OSError:
        pass


def window_process_count():
    """Count running packaged stzb-window.exe processes on Windows (0 on other platforms/source)."""
    if not WINDOWS or not getattr(sys, "frozen", False):
        return 0
    try:
        result = subprocess.run(
            [_system32_exe("tasklist.exe"), "/FI", "IMAGENAME eq stzb-window.exe", "/FO", "CSV", "/NH"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            timeout=2,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return 0
    text = result.stdout.decode("utf-8", "replace")
    return sum(1 for line in text.splitlines() if "stzb-window.exe" in line.lower())


def cleanup_stale_windows():
    """Terminate orphaned stzb-window.exe processes left by an earlier run; returns how many were found."""
    count = window_process_count()
    if count <= 0:
        return 0
    try:
        subprocess.run(
            [_system32_exe("taskkill.exe"), "/IM", "stzb-window.exe", "/T", "/F"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            timeout=3,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        pass
    return count


def close_windows(wait=False):
    """Close the windows this program started (it is quitting, or recovering a blank window)."""
    with _OPENED_LOCK:
        processes = list(_OPENED)
        _OPENED.clear()
    for process in processes:
        if process.poll() is None:
            _kill_process_tree(process)
    if wait:
        for process in processes:
            if process.poll() is None:
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    try:
                        process.kill()
                        process.wait(timeout=1)
                    except (OSError, subprocess.TimeoutExpired):
                        pass


def relaunch(background=False):
    """Start the program again (it is quitting to run the code an update downloaded); the new
    one waits for this one to be gone, so the capture and the window are free. `background`:
    no window was open (in the tray, restarting by itself), and none opens."""
    if getattr(sys, "frozen", False):
        subprocess.Popen([sys.executable, "gui", *(["--background"] if background else []),
                          "--after", str(os.getpid())], close_fds=True)


def wait_exit(pid, timeout):
    """Wait (at most `timeout` seconds) for the process `pid` to end."""
    if WINDOWS:
        kernel32 = _api().kernel32
        handle = kernel32.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
        if handle:
            kernel32.WaitForSingleObject(handle, int(timeout * 1000))
            kernel32.CloseHandle(handle)
        return
    import time
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except OSError:
            return
        time.sleep(0.2)


def sharp():
    """Draw this process's own windows (tray icon, its menu, the file picker) at the screen's
    real scale; unaware, Windows stretches them, blurred, on a screen above 100%."""
    if not WINDOWS:
        return
    import ctypes
    user32 = ctypes.WinDLL("user32")
    try:
        user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
        if user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-2)):  # system aware
            return
    except AttributeError:  # before Windows 10 1703
        pass
    user32.SetProcessDPIAware()


def _windows(title):
    """The visible windows titled `title` that Electron (or a Chromium browser) draws."""
    import ctypes
    api = _api()
    user32, found = api.user32, []

    def visit(hwnd, _):
        name, kind = ctypes.create_unicode_buffer(256), ctypes.create_unicode_buffer(64)
        user32.GetWindowTextW(hwnd, name, len(name))
        user32.GetClassNameW(hwnd, kind, len(kind))
        if name.value == title and (kind.value.startswith("Chrome_WidgetWin") or kind.value == "StzbWarroomWindow") \
                and user32.IsWindowVisible(hwnd):
            found.append(hwnd)
        return True

    user32.EnumWindows(api.WNDENUMPROC(visit), 0)
    return found


def focus_window(title):
    """Bring the open window titled `title` (the program's window) to the front: True, or False if none."""
    if not WINDOWS:
        return False
    found = _windows(title)
    if not found:
        return False
    user32, hwnd = _api().user32, found[0]
    user32.ShowWindow(hwnd, 9 if user32.IsIconic(hwnd) else 5)  # SW_RESTORE, SW_SHOW
    user32.SetForegroundWindow(hwnd)
    return True


def let_others_focus():
    """Let the program already running bring its window to the front (only the program the
    player just started may)."""
    if WINDOWS:
        import ctypes
        ctypes.WinDLL("user32").AllowSetForegroundWindow(-1)  # ASFW_ANY


def open_folder(path):
    if WINDOWS:
        os.startfile(path)
    else:
        subprocess.Popen(["xdg-open", str(path)])


def _open_file_name_struct():
    import ctypes
    from ctypes import wintypes

    class OpenFileName(ctypes.Structure):
        _fields_ = [("lStructSize", wintypes.DWORD), ("hwndOwner", wintypes.HWND),
                    ("hInstance", wintypes.HINSTANCE), ("lpstrFilter", wintypes.LPCWSTR),
                    ("lpstrCustomFilter", wintypes.LPWSTR), ("nMaxCustFilter", wintypes.DWORD),
                    ("nFilterIndex", wintypes.DWORD), ("lpstrFile", wintypes.LPWSTR),
                    ("nMaxFile", wintypes.DWORD), ("lpstrFileTitle", wintypes.LPWSTR),
                    ("nMaxFileTitle", wintypes.DWORD), ("lpstrInitialDir", wintypes.LPCWSTR),
                    ("lpstrTitle", wintypes.LPCWSTR), ("Flags", wintypes.DWORD),
                    ("nFileOffset", wintypes.WORD), ("nFileExtension", wintypes.WORD),
                    ("lpstrDefExt", wintypes.LPCWSTR), ("lCustData", wintypes.LPARAM),
                    ("lpfnHook", ctypes.c_void_p), ("lpTemplateName", wintypes.LPCWSTR),
                    ("pvReserved", ctypes.c_void_p), ("dwReserved", wintypes.DWORD),
                    ("FlagsEx", wintypes.DWORD)]

    return OpenFileName


def pick_file(title, pattern):
    """A path chosen in Windows' open dialog, or None (cancelled, or not Windows).

    `pattern`: (description, "dumpcap.exe") of the files shown.
    """
    if not WINDOWS:
        return None
    import ctypes
    from ctypes import wintypes

    OpenFileName = _open_file_name_struct()
    buffer = ctypes.create_unicode_buffer(1024)
    description, files = pattern
    start = os.environ.get("ProgramFiles", "C:\\")
    dialog = OpenFileName(lStructSize=ctypes.sizeof(OpenFileName),
                          hwndOwner=ctypes.windll.user32.GetForegroundWindow(),
                          lpstrFilter=f"{description}\0{files}\0所有文件\0*.*\0\0",
                          lpstrFile=ctypes.cast(buffer, wintypes.LPWSTR),  # a buffer is no c_wchar_p
                          nMaxFile=len(buffer), lpstrInitialDir=start, lpstrTitle=title,
                          Flags=0x00001000 | 0x00000800 | 0x00080000 | 0x00000008)  # file/path must exist, explorer, no chdir
    comdlg32 = ctypes.WinDLL("comdlg32")
    comdlg32.GetOpenFileNameW.argtypes = [ctypes.POINTER(OpenFileName)]
    comdlg32.GetOpenFileNameW.restype = wintypes.BOOL
    if not comdlg32.GetOpenFileNameW(ctypes.byref(dialog)):
        return None
    return buffer.value or None


def save_file(title, default_name, pattern, initial_dir=None, default_ext=None):
    """A path chosen in the system's save dialog, or None when cancelled.

    Raises FileNotFoundError when no graphical file dialog is available (headless Linux).
    """
    description, files = pattern
    start = str(initial_dir) if initial_dir and Path(initial_dir).is_dir() else None
    if WINDOWS:
        import ctypes
        from ctypes import wintypes

        OpenFileName = _open_file_name_struct()
        buffer = ctypes.create_unicode_buffer(str(default_name or ""), 1024)
        dialog = OpenFileName(lStructSize=ctypes.sizeof(OpenFileName),
                              hwndOwner=ctypes.windll.user32.GetForegroundWindow(),
                              lpstrFilter=f"{description}\0{files}\0所有文件\0*.*\0\0",
                              lpstrFile=ctypes.cast(buffer, wintypes.LPWSTR),
                              nMaxFile=len(buffer), lpstrInitialDir=start, lpstrTitle=title,
                              lpstrDefExt=default_ext,
                              Flags=0x00000002 | 0x00000800 | 0x00080000 | 0x00000008)  # overwrite prompt, path exists, explorer, no chdir
        comdlg32 = ctypes.WinDLL("comdlg32")
        comdlg32.GetSaveFileNameW.argtypes = [ctypes.POINTER(OpenFileName)]
        comdlg32.GetSaveFileNameW.restype = wintypes.BOOL
        if not comdlg32.GetSaveFileNameW(ctypes.byref(dialog)):
            return None
        return buffer.value or None
    if not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        raise FileNotFoundError("no display for save dialog")
    initial = str(Path(start) / default_name) if start else str(default_name or "")
    zenity = shutil.which("zenity")
    if zenity:
        result = subprocess.run(
            [zenity, "--file-selection", "--save", "--confirm-overwrite",
             f"--title={title}", f"--filename={initial}",
             f"--file-filter={description} | {files}", "--file-filter=所有文件 | *"],
            capture_output=True, text=True, check=False,
        )
        if result.returncode == 0:
            chosen = result.stdout.strip()
            return chosen or None
        if result.returncode == 1:
            return None
        raise OSError(result.stderr.strip() or "save dialog failed")
    kdialog = shutil.which("kdialog")
    if kdialog:
        result = subprocess.run(
            [kdialog, "--getsavefilename", initial, f"{files}|{description}", "--title", title],
            capture_output=True, text=True, check=False,
        )
        if result.returncode == 0:
            chosen = result.stdout.strip()
            return chosen or None
        if result.returncode == 1:
            return None
        raise OSError(result.stderr.strip() or "save dialog failed")
    raise FileNotFoundError("no graphical save dialog available")


def system():
    """A short description of the system, for the diagnostics."""
    import platform
    return f"{platform.system()} {platform.release()} ({platform.version()}, {platform.machine()})"


def frozen_folder():
    """The folder of the exe (packaged) or of the package (source)."""
    return Path(sys.executable if getattr(sys, "frozen", False) else __file__).resolve().parent


class Tray:
    """The icon in the notification area while the program runs: a click opens the window,
    the right button offers 打开窗口 and 退出. Both callbacks run on the icon's own thread."""

    OPEN, QUIT = 1, 2

    def __init__(self, tip, on_open, on_quit, icon=None):
        """`icon`: an .ico file with the sizes the notification area may want (16 to 32 pixels)."""
        self.tip, self.on_open, self.on_quit, self.icon = tip, on_open, on_quit, icon
        self.hwnd, self.thread = None, None
        self.ready = threading.Event()

    def start(self):
        if WINDOWS:
            self.thread = threading.Thread(target=self._run, name="tray", daemon=True)
            self.thread.start()
            self.ready.wait(5)

    def close(self):
        if self.hwnd:
            _api().user32.PostMessageW(self.hwnd, 0x0010, 0, 0)  # WM_CLOSE

    def _run(self):
        try:
            self._loop()
        except Exception as exc:  # no icon is better than no program
            print(f"tray icon: {exc}", file=sys.stderr)
        finally:
            self.ready.set()

    def _loop(self):
        import ctypes
        from ctypes import wintypes
        api = _api()
        user32, shell32 = api.user32, api.shell32
        WM_DESTROY, WM_CLOSE, WM_COMMAND, WM_NULL = 0x0002, 0x0010, 0x0111, 0x0000
        WM_LBUTTONUP, WM_RBUTTONUP, CALLBACK = 0x0202, 0x0205, 0x8000 + 1  # WM_APP + 1
        NIM_ADD, NIM_DELETE, NIF_MESSAGE, NIF_ICON, NIF_TIP = 0, 2, 1, 2, 4
        taskbar_created = user32.RegisterWindowMessageW("TaskbarCreated")  # Explorer restarted

        hinstance = api.kernel32.GetModuleHandleW(None)
        # The size the notification area shows at this screen's scale (16 at 100%, 24 at 150%),
        # picked from the file rather than a 16-pixel icon stretched.
        side = user32.GetSystemMetrics(49)  # SM_CXSMICON
        icon = wintypes.HICON()
        if self.icon:
            icon = wintypes.HICON(user32.LoadImageW(None, str(self.icon), 1, side, side, 0x0010))  # IMAGE_ICON, LR_LOADFROMFILE
        if not icon.value:
            icon = wintypes.HICON(user32.LoadIconW(None, ctypes.c_void_p(32512)))  # IDI_APPLICATION
        data = api.NOTIFYICONDATAW()
        data.cbSize = ctypes.sizeof(data)
        data.uID, data.uFlags, data.uCallbackMessage = 1, NIF_MESSAGE | NIF_ICON | NIF_TIP, CALLBACK
        data.hIcon, data.szTip = icon, self.tip[:127]

        def menu():
            handle = user32.CreatePopupMenu()
            user32.AppendMenuW(handle, 0, self.OPEN, "打开窗口")
            user32.AppendMenuW(handle, 0x0800, 0, None)  # MF_SEPARATOR
            user32.AppendMenuW(handle, 0, self.QUIT, "退出")
            point = wintypes.POINT()
            user32.GetCursorPos(ctypes.byref(point))
            user32.SetForegroundWindow(self.hwnd)  # or the menu would not close on a click elsewhere
            chosen = user32.TrackPopupMenu(handle, 0x0100 | 0x0080 | 0x0002, point.x, point.y, 0, self.hwnd, None)
            user32.PostMessageW(self.hwnd, WM_NULL, 0, 0)
            user32.DestroyMenu(handle)
            return chosen

        def procedure(hwnd, message, wparam, lparam):
            if message == CALLBACK:
                if lparam == WM_LBUTTONUP:
                    self.on_open()
                elif lparam == WM_RBUTTONUP:
                    chosen = menu()
                    if chosen == self.OPEN:
                        self.on_open()
                    elif chosen == self.QUIT:
                        self.on_quit()
                return 0
            if message == taskbar_created and taskbar_created:
                shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(data))
                return 0
            if message == WM_CLOSE:
                user32.DestroyWindow(hwnd)
                return 0
            if message == WM_DESTROY:
                shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(data))
                user32.PostQuitMessage(0)
                return 0
            return user32.DefWindowProcW(hwnd, message, wparam, lparam)

        self._procedure = api.WNDPROC(procedure)  # kept alive as long as the window
        window_class = api.WNDCLASSW(lpfnWndProc=self._procedure, hInstance=hinstance, lpszClassName="stzb-warroom-tray")
        user32.RegisterClassW(ctypes.byref(window_class))
        # A hidden top-level window (not message-only, which would miss TaskbarCreated).
        self.hwnd = user32.CreateWindowExW(0, "stzb-warroom-tray", self.tip, 0, 0, 0, 0, 0,
                                           None, None, hinstance, None)
        if not self.hwnd:
            raise OSError(ctypes.get_last_error(), "CreateWindowExW failed")
        data.hWnd = self.hwnd
        shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(data))
        self.ready.set()
        message = wintypes.MSG()
        while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
            user32.TranslateMessage(ctypes.byref(message))
            user32.DispatchMessageW(ctypes.byref(message))


_API = None


def _api():
    """user32/shell32/kernel32 with the signatures the tray and the window need (64-bit safe)."""
    global _API
    if _API is not None:
        return _API
    import ctypes
    import types
    from ctypes import wintypes
    LRESULT = ctypes.c_ssize_t
    WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    class WNDCLASSW(ctypes.Structure):
        _fields_ = [("style", wintypes.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", ctypes.c_int),
                    ("cbWndExtra", ctypes.c_int), ("hInstance", wintypes.HINSTANCE), ("hIcon", wintypes.HICON),
                    ("hCursor", wintypes.HANDLE), ("hbrBackground", wintypes.HBRUSH),
                    ("lpszMenuName", wintypes.LPCWSTR), ("lpszClassName", wintypes.LPCWSTR)]

    class NOTIFYICONDATAW(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.DWORD), ("hWnd", wintypes.HWND), ("uID", wintypes.UINT),
                    ("uFlags", wintypes.UINT), ("uCallbackMessage", wintypes.UINT), ("hIcon", wintypes.HICON),
                    ("szTip", wintypes.WCHAR * 128), ("dwState", wintypes.DWORD), ("dwStateMask", wintypes.DWORD),
                    ("szInfo", wintypes.WCHAR * 256), ("uVersion", wintypes.UINT),
                    ("szInfoTitle", wintypes.WCHAR * 64), ("dwInfoFlags", wintypes.DWORD),
                    ("guidItem", ctypes.c_byte * 16), ("hBalloonIcon", wintypes.HICON)]

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    shell32 = ctypes.WinDLL("shell32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    signatures = [
        (user32.DefWindowProcW, LRESULT, [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]),
        (user32.RegisterClassW, wintypes.ATOM, [ctypes.POINTER(WNDCLASSW)]),
        (user32.CreateWindowExW, wintypes.HWND, [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
                                                 ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND,
                                                 wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID]),
        (user32.DestroyWindow, wintypes.BOOL, [wintypes.HWND]),
        (user32.PostMessageW, wintypes.BOOL, [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]),
        (user32.PostQuitMessage, None, [ctypes.c_int]),
        (user32.GetMessageW, wintypes.BOOL, [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]),
        (user32.TranslateMessage, wintypes.BOOL, [ctypes.POINTER(wintypes.MSG)]),
        (user32.DispatchMessageW, LRESULT, [ctypes.POINTER(wintypes.MSG)]),
        (user32.RegisterWindowMessageW, wintypes.UINT, [wintypes.LPCWSTR]),
        (user32.LoadIconW, wintypes.HICON, [wintypes.HINSTANCE, ctypes.c_void_p]),
        (user32.LoadImageW, wintypes.HANDLE, [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT, ctypes.c_int,
                                              ctypes.c_int, wintypes.UINT]),
        (user32.GetSystemMetrics, ctypes.c_int, [ctypes.c_int]),
        (user32.EnumWindows, wintypes.BOOL, [WNDENUMPROC, wintypes.LPARAM]),
        (user32.GetWindowTextW, ctypes.c_int, [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]),
        (user32.GetClassNameW, ctypes.c_int, [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]),
        (user32.IsWindowVisible, wintypes.BOOL, [wintypes.HWND]),
        (user32.IsIconic, wintypes.BOOL, [wintypes.HWND]),
        (user32.ShowWindow, wintypes.BOOL, [wintypes.HWND, ctypes.c_int]),
        (user32.SendMessageW, LRESULT, [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]),
        (user32.CreatePopupMenu, wintypes.HMENU, []),
        (user32.AppendMenuW, wintypes.BOOL, [wintypes.HMENU, wintypes.UINT, ctypes.c_size_t, wintypes.LPCWSTR]),
        (user32.TrackPopupMenu, wintypes.BOOL, [wintypes.HMENU, wintypes.UINT, ctypes.c_int, ctypes.c_int,
                                                ctypes.c_int, wintypes.HWND, ctypes.c_void_p]),
        (user32.DestroyMenu, wintypes.BOOL, [wintypes.HMENU]),
        (user32.GetCursorPos, wintypes.BOOL, [ctypes.POINTER(wintypes.POINT)]),
        (user32.SetForegroundWindow, wintypes.BOOL, [wintypes.HWND]),
        (shell32.Shell_NotifyIconW, wintypes.BOOL, [wintypes.DWORD, ctypes.POINTER(NOTIFYICONDATAW)]),
        (kernel32.GetModuleHandleW, wintypes.HMODULE, [wintypes.LPCWSTR]),
        (kernel32.OpenProcess, wintypes.HANDLE, [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]),
        (kernel32.WaitForSingleObject, wintypes.DWORD, [wintypes.HANDLE, wintypes.DWORD]),
        (kernel32.CloseHandle, wintypes.BOOL, [wintypes.HANDLE]),
    ]
    for function, restype, argtypes in signatures:
        function.restype, function.argtypes = restype, argtypes
    _API = types.SimpleNamespace(user32=user32, shell32=shell32, kernel32=kernel32, WNDPROC=WNDPROC, WNDENUMPROC=WNDENUMPROC,
                                 WNDCLASSW=WNDCLASSW, NOTIFYICONDATAW=NOTIFYICONDATAW)
    return _API
