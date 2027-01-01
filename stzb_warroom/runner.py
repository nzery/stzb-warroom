"""The capture-and-upload loop shared by the command line and the window."""

import os
import threading
from pathlib import Path

from . import winpktmon, winsys
from .capture import AdapterCaptureError, Capture, find_dumpcap
from .upload import Queue, Uploader


def state_dir():
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local"
    else:
        base = os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state"
    return Path(base) / "stzb-warroom"


def lock(path):
    """One process per lock file (the capture's, the window's); the OS releases it if the process dies."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if os.name != "nt":
        try:
            os.chmod(path.parent, 0o700)
        except OSError:
            pass
    handle = path.open("a+b")
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        raise RuntimeError(f"another process is using {path.parent}")
    return handle


def _is_adapter_open_error(exc):
    if isinstance(exc, AdapterCaptureError):
        return True
    text = str(exc)
    return "cannot capture on the network adapter" in text or "Error opening adapter" in text


def run_capture(server, tokens, folder, stop, interface=None, all_hosts=False, dumpcap=None, started=None,
                backend=None, source=None, keep_source=None, fallback_pktmon=False, on_backend=None):
    """Capture and upload until `stop` is set; RuntimeError when the capture or the upload fails.

    `started(uploader)` runs once capture is active. When `source` is provided (e.g. a running
    elevated PktMon helper reused across token changes), its callback is rebound instead of
    restarting the capture subprocess. When `keep_source(source)` returns True on stop and the
    source is still healthy, it is paused and handed back to the caller rather than closed.
    When `fallback_pktmon` is True and dumpcap cannot open the active network adapter (e.g. phone
    USB tethering not bound to Npcap), capture automatically switches to Windows PktMon.
    """
    folder = Path(folder)
    reused = source is not None
    try:
        held = lock(folder / "capture.lock")
    except Exception:
        if reused:
            source.close()
        raise
    try:
        uploader = None
        thread = None
        retained = False
        try:
            uploader = Uploader(Queue(folder / "queue.sqlite"), server, tokens)
            uploader.stop = stop  # a rejected token stops the capture too

            def switch_to_pktmon(exc):
                nonlocal source
                if source is not None:
                    try:
                        source.close()
                    except Exception:
                        pass
                print("dumpcap cannot open the active adapter; switching to Windows PktMon", flush=True)
                if on_backend:
                    on_backend("pktmon", "starting")
                source = winpktmon.PktMonCapture(uploader.on_packet, state_dir=folder)
                uploader.source = source
                source.start()
                if on_backend:
                    on_backend("pktmon", "running")

            if reused:
                source.set_callback(uploader.on_packet)
            else:
                if backend is None and os.name == "nt" and not dumpcap and not interface:
                    found, _ = find_dumpcap()
                    if not (found and winsys.npcap_installed()) and winpktmon.find_pktmon():
                        backend = "pktmon"
                if backend == "pktmon":
                    source = winpktmon.PktMonCapture(uploader.on_packet, state_dir=folder)
                else:
                    source = Capture(uploader.on_packet, interface=interface, all_hosts=all_hosts,
                                     **({"dumpcap": dumpcap} if dumpcap else {}))
                    if fallback_pktmon:
                        source.fallback_on_hardware_error = True
            uploader.source = source
            thread = threading.Thread(target=uploader.run, name="upload", daemon=True)
            if reused:
                source.check()
            else:
                try:
                    source.start()
                except Exception as exc:
                    if fallback_pktmon and not isinstance(source, winpktmon.PktMonCapture) and _is_adapter_open_error(exc):
                        switch_to_pktmon(exc)
                    else:
                        raise
            thread.start()
            if started:
                started(uploader)
            told = False
            while not stop.wait(1):
                source.check()
                try:
                    moved = source.follow()
                except Exception as exc:
                    if fallback_pktmon and not isinstance(source, winpktmon.PktMonCapture) and _is_adapter_open_error(exc):
                        switch_to_pktmon(exc)
                        moved = True
                    else:
                        raise
                if moved:
                    uploader.network_moved()
                    told = False
                if not told and uploader.lost_after_move():
                    told = True
                    print("network changed and no game packet captured since", flush=True)
        finally:
            stop.set()
            if source is not None:
                if keep_source is not None and hasattr(source, "set_callback"):
                    source.set_callback(None)
                    if getattr(source, "alive", lambda: False)():
                        try:
                            retained = bool(keep_source(source))
                        except Exception:
                            retained = False
                if not retained:
                    source.close()
            if thread is not None and thread.is_alive():
                thread.join(timeout=35)
            if uploader is not None and (thread is None or not thread.is_alive()):
                uploader.queue.close()  # the window may start again on the same files
        if uploader is not None and uploader.error is not None:
            raise uploader.error
    finally:
        held.close()
