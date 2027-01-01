"""Updates: the newest release, from the website (``<site>/download/latest.json``, a copy of the
GitHub release kept there for players who cannot reach GitHub quickly), else from GitHub.

A release built on the same runtime as this package (Python, its modules and Electron, which
config.json's "runtime" names) needs only the program's own code: a small zip of stzb_warroom,
downloaded into ``<state folder>/app/<version>`` and named in ``app/current.json``. The
launcher (packaging/windows/launcher.py) runs that code instead of the exe's own from the next
start. Any other release (or a run from source) is downloaded whole by the player.
"""

import hashlib
import io
import json
import os
import platform
import re
import shutil
import sys
import time
import urllib.request
import zipfile
from http.client import HTTPException
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urljoin, urlsplit
from urllib.request import Request

from . import __version__
from .api import packaged, site
from .privacy import connection_message, redact
from .runner import state_dir

GITHUB = "https://api.github.com/repos/nzery/stzb-warroom/releases/latest"
GITHUB_DOWNLOAD_PATH = "/nzery/stzb-warroom/releases/download/"
GITHUB_META_LIMIT = 64 * 1024
META_TIMEOUT = 10
SITE_RETRIES = 2
SITE_RETRY_DELAY = 0.5
APP_LIMIT = 20 * 1024 * 1024  # the code is well under 1 MB
TRANSPORT_LIMIT = 40 * 1024 * 1024  # compressed helper zip (~8 MB)
TRANSPORT_EXE = "stzb-transport.exe"
NOTES_LIMIT = 8000  # characters of a release's notes shown to the player
SHA256 = set("0123456789abcdef")


def notes(text):
    """What a release says it changed, for the player (GitHub's changelog link left out)."""
    lines = str(text or "").replace("\r\n", "\n").split("\n")
    return "\n".join(line for line in lines if not line.startswith("**Full Changelog**")).strip()[:NOTES_LIMIT]


_VERSION_RE = re.compile(r"^\d+(?:\.\d+)*$")
_SAFE_FILENAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


def version(text):
    if not isinstance(text, str):
        return ()
    if not _VERSION_RE.fullmatch(text):
        return ()
    return tuple(int(part) for part in text.split("."))


def _allowed_update_host(host):
    h = (host or "").lower().rstrip(".")
    if not h:
        return False
    origin = (site() or "").rstrip("/")
    site_host = (urlsplit(origin).hostname or "").lower().rstrip(".") if origin else ""
    if site_host and h == site_host:
        return True
    return h in ("github.com", "api.github.com") or h.endswith(".githubusercontent.com")


def _safe_update_url(url):
    parsed = urlsplit(str(url or ""))
    return parsed.scheme == "https" and _allowed_update_host(parsed.hostname)


class _SafeUpdateRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        resolved = urljoin(req.full_url, newurl)
        if not _safe_update_url(resolved):
            raise ValueError("unsafe update redirect")
        return super().redirect_request(req, fp, code, msg, headers, resolved)


def _restricted_opener(opener):
    """Build a fresh HTTPS-only OpenerDirector so file:/data:/http: and unsafe redirects are
    blocked without mutating any live handler's `.parent` on the caller's opener."""
    owner = getattr(opener, "__self__", None)
    if not isinstance(owner, urllib.request.OpenerDirector):
        return opener
    proxies = None
    https_handler = None
    for h in owner.handlers:
        if isinstance(h, urllib.request.ProxyHandler) and proxies is None:
            proxies = dict(h.proxies) if isinstance(getattr(h, "proxies", None), dict) else {}
        elif isinstance(h, urllib.request.HTTPSHandler) and https_handler is None:
            ctx = getattr(h, "_context", None)
            if hasattr(h, "_proxy_url"):
                https_handler = type(h)(context=ctx, proxy_url=getattr(h, "_proxy_url", None))
            else:
                https_handler = urllib.request.HTTPSHandler(context=ctx)
    safe_dir = urllib.request.OpenerDirector()
    safe_dir.add_handler(urllib.request.ProxyHandler(proxies if proxies is not None else {}))
    safe_dir.add_handler(urllib.request.UnknownHandler())
    safe_dir.add_handler(https_handler or urllib.request.HTTPSHandler())
    safe_dir.add_handler(_SafeUpdateRedirect())
    safe_dir.add_handler(urllib.request.HTTPErrorProcessor())
    safe_dir.add_handler(urllib.request.HTTPDefaultErrorHandler())
    safe_dir.addheaders = list(getattr(owner, "addheaders", ()))
    return safe_dir.open


def get(opener, url, timeout):
    """Open `url` saying which version asks (the website counts the clients by version)."""
    agent = f"stzb-warroom/{__version__} ({platform.system()} {platform.release()}; runtime {packaged().get('runtime') or '-'})"
    return _restricted_opener(opener)(Request(url, headers={"User-Agent": agent}), timeout=timeout)


def _allowed_wireshark_url(url, origin):
    parsed = urlsplit(str(url or ""))
    if parsed.scheme != "https":
        return False
    host = (parsed.hostname or "").lower().rstrip(".")
    site_host = (urlsplit(origin).hostname or "").lower().rstrip(".") if origin else ""
    if site_host and host == site_host:
        return True
    return host == "wireshark.org" or host.endswith(".wireshark.org")


def wireshark_url(opener):
    """Where to download Wireshark: the website names it, so it can change without a new client."""
    origin = (site() or "").rstrip("/")
    if not origin:
        return "https://www.wireshark.org/download.html"
    try:
        with get(opener, origin + "/download/wireshark.json", 8) as response:
            url = json.load(response)["url"]
        if isinstance(url, str) and _allowed_wireshark_url(url, origin):
            return url
    except (OSError, ValueError, KeyError, TypeError, HTTPException):
        pass
    return origin + "/download/Wireshark-x64.exe"


def folder():
    """Where updates of the code go; the launcher looks in the same place."""
    return state_dir() / "app"


def latest(opener):
    """The newest release -> {"version", "runtime", "url" (the whole package, or its page),
    "app": {"url", "sha256", "size"} or None, "notes" (what it changed, may be "")}.
    ValueError when neither place answers."""
    errors = []
    origin = site()
    if origin:
        index = origin.rstrip("/") + "/download/latest.json"
        for attempt in range(SITE_RETRIES):
            try:
                with get(opener, index, META_TIMEOUT) as response:
                    return _from_site(index, json.load(response))
            except (OSError, HTTPException) as exc:
                errors.append(exc)
                if attempt + 1 < SITE_RETRIES:
                    time.sleep(SITE_RETRY_DELAY)
            except (ValueError, KeyError, TypeError, AttributeError) as exc:
                errors.append(exc)
                break
    try:
        with get(opener, GITHUB, META_TIMEOUT) as response:
            release = json.load(response)
        name = str(release["tag_name"]).lstrip("v")
        if not version(name):
            raise ValueError("bad version")
        return _from_github(opener, release, name)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, HTTPException) as exc:
        errors.append(exc)
    raise ValueError(f"检查更新失败。{connection_message(errors[0])}")


def _valid_sha256(value):
    digest = str(value or "").lower()
    return digest if len(digest) == 64 and set(digest) <= SHA256 else None


def _valid_github_asset_url(url):
    if not isinstance(url, str) or "\\" in url:
        return False
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.netloc != "github.com" or parsed.query or parsed.fragment:
        return False
    decoded = unquote(parsed.path)
    if "\\" in decoded or not decoded.startswith(GITHUB_DOWNLOAD_PATH):
        return False
    parts = [p for p in decoded[len(GITHUB_DOWNLOAD_PATH):].split("/") if p]
    return len(parts) == 2 and all(p not in (".", "..") for p in parts)


def _from_github(opener, release, name):
    fallback = {"version": name, "runtime": None,
                "url": release.get("html_url"), "app": None, "notes": notes(release.get("body"))}
    raw_assets = release.get("assets")
    assets = {}
    if isinstance(raw_assets, list):
        for item in raw_assets:
            if not isinstance(item, dict):
                continue
            aname, aurl = item.get("name"), item.get("browser_download_url")
            if isinstance(aname, str) and aname and _valid_github_asset_url(aurl):
                assets[aname] = aurl
    meta_url = assets.get("release.json")
    if not meta_url:
        return fallback
    try:
        with get(opener, meta_url, META_TIMEOUT) as response:
            raw = response.read(GITHUB_META_LIMIT + 1)
        if len(raw) > GITHUB_META_LIMIT:
            raise ValueError("release metadata too large")
        meta = json.loads(raw.decode("utf-8"))
        if not isinstance(meta, dict) or str(meta.get("version") or "") != name:
            raise ValueError("version mismatch")
        rt = meta.get("runtime")
        if not isinstance(rt, str) or not rt.strip():
            raise ValueError("missing runtime")
        files = meta.get("files")
        if not isinstance(files, dict):
            raise ValueError("missing files")

        def asset_file(entry, *, limit=None):
            if not isinstance(entry, dict):
                raise ValueError("bad entry")
            fname = str(entry["name"])
            if "/" in fname or "\\" in fname or fname.startswith(".") or fname not in assets:
                raise ValueError("bad asset name")
            digest = _valid_sha256(entry.get("sha256"))
            raw_size = entry["size"]
            if isinstance(raw_size, bool):
                raise ValueError("bad asset size")
            size = int(raw_size)
            if not digest or size <= 0 or (limit is not None and size > limit):
                raise ValueError("bad asset metadata")
            return {"url": assets[fname], "sha256": digest, "size": size}

        app = asset_file(files["app"], limit=APP_LIMIT) if ("app" in files and files["app"] is not None) else None
        transport = None
        raw_tr = files.get("transport")
        if isinstance(raw_tr, dict):
            try:
                tr_entry = asset_file(raw_tr, limit=TRANSPORT_LIMIT)
                exe_sha = _valid_sha256(raw_tr.get("exe_sha256"))
                if exe_sha:
                    tr_entry["exe_sha256"] = exe_sha
                    transport = tr_entry
            except (ValueError, KeyError, TypeError):
                transport = None
        full_url = release.get("html_url")
        raw_full = files.get("full")
        if isinstance(raw_full, dict):
            full_name = raw_full.get("name")
            if isinstance(full_name, str) and full_name in assets:
                full_url = assets[full_name]
        return {"version": name, "runtime": rt.strip(), "url": full_url, "app": app,
                "transport": transport, "notes": notes(release.get("body"))}
    except (OSError, ValueError, KeyError, TypeError, AttributeError, UnicodeDecodeError, HTTPException):
        return fallback


def _from_site(index, release):
    def file(entry):
        name = str(entry["file"])
        if not _SAFE_FILENAME_RE.fullmatch(name) or ".." in name:
            raise ValueError("bad file name")
        digest = _valid_sha256(entry.get("sha256"))
        if not digest:
            raise ValueError("bad sha256")
        return {"url": urljoin(index, name), "sha256": digest, "size": int(entry["size"])}

    if not version(release["version"]):
        raise ValueError("bad version")
    app = release.get("app")
    transport = None
    raw_tr = release.get("transport")
    if isinstance(raw_tr, dict):
        try:
            tr_entry = file(raw_tr)
            exe_sha = _valid_sha256(raw_tr.get("exe_sha256"))
            if exe_sha:
                tr_entry["exe_sha256"] = exe_sha
                transport = tr_entry
        except (ValueError, KeyError, TypeError):
            transport = None
    return {"version": str(release["version"]), "runtime": release.get("runtime") or None,
            "url": file(release["full"])["url"], "app": file(app) if app else None,
            "transport": transport, "notes": notes(release.get("notes"))}


def runtime_unknown(release):
    """Whether this packaged build has a known runtime, but the release check did not obtain
    the newest release's runtime (e.g. site unreachable and fallback metadata unavailable)."""
    return bool(getattr(sys, "frozen", False) and packaged().get("runtime") and not (release or {}).get("runtime"))


def code_only(release, place=None):
    """Whether only the code needs downloading: this is the package, built on the release's runtime,
    and that version's code has not already failed to start here."""
    runtime = packaged().get("runtime")
    if not (getattr(sys, "frozen", False) and runtime and release.get("app") and release.get("runtime") == runtime):
        return False
    try:
        failed = json.loads(((place or folder()) / "failed.json").read_text(encoding="utf-8"))
        return failed.get("version") != release["version"]
    except (OSError, ValueError, AttributeError):
        return True


def load_failed(place=None):
    """The newer downloaded version the launcher could not start (app/failed.json), so the exe's
    own, older code runs instead; None when there is none."""
    try:
        failed = json.loads(((place or folder()) / "failed.json").read_text(encoding="utf-8"))
        name = str(failed["version"])
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return name if version(name) > version(__version__) else None


def installed(release, place=None):
    """Whether the release's code is already downloaded and is what the next start runs."""
    place = place or folder()
    try:
        current = json.loads((place / "current.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    return (isinstance(current, dict) and current.get("version") == release["version"]
            and (place / release["version"] / "stzb_warroom" / "__main__.py").is_file())


def install(release, opener, place=None):
    """Download the release's code and make it the one the launcher runs from the next start."""
    place = place or folder()
    if installed(release, place):
        return
    app = release["app"]
    try:
        with get(opener, app["url"], 60) as response:
            data = response.read(APP_LIMIT + 1)
    except (OSError, HTTPException) as exc:
        raise ValueError(f"下载更新失败。{connection_message(exc)}") from None
    if len(data) != app["size"] or hashlib.sha256(data).hexdigest() != app["sha256"]:
        raise ValueError("下载的更新不完整，稍后会再试")
    name = release["version"]
    staging = place / (name + ".new")
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for member in archive.namelist():
            path = PurePosixPath(member)
            allowed_root = bool(path.parts) and (
                path.parts[0] == "stzb_warroom"
                or (path.parts[0] == "electron" and len(path.parts) == 2 and path.suffix == ".js")
            )
            if path.is_absolute() or ".." in path.parts or "\\" in member or not allowed_root:
                raise ValueError("更新包的内容不对")
        archive.extractall(staging)
    if not (staging / "stzb_warroom" / "__main__.py").is_file():
        raise ValueError("更新包的内容不对")
    target = place / name
    shutil.rmtree(target, ignore_errors=True)
    staging.rename(target)
    temporary = place / "current.json.tmp"
    temporary.write_text(json.dumps({"version": name, "runtime": release["runtime"]}), encoding="utf-8")
    os.replace(temporary, place / "current.json")
    clean(place, keep={name, running()})


def running():
    """The version of the downloaded code this process runs, or None (the exe's own)."""
    here = Path(__file__).resolve().parent.parent
    return here.name if here.parent == folder().resolve() else None


def clean(place, keep):
    """Drop downloaded subdirectories other than `keep`, plus leftover temp files."""
    if not place.is_dir():
        return
    keep_names = {str(name) for name in (keep or ()) if name}
    for path in list(place.iterdir()):
        try:
            if path.is_dir():
                if path.name not in keep_names:
                    shutil.rmtree(path, ignore_errors=True)
            elif path.is_file() and path.name.endswith(".tmp"):
                path.unlink(missing_ok=True)
        except OSError:
            pass


def _transport_slot_of(path, transport_root):
    if path is None:
        return None
    try:
        parent = Path(path).resolve().parent
        if parent.parent == Path(transport_root).resolve():
            return parent.name
    except OSError:
        pass
    return None


def prune_storage(root=None, *, current_version=None, running_ver=None, active_transport=None,
                  bundled_transport=None, now=None, tmp_max_age=600, crash_max_age=7 * 86400):
    """Remove obsolete hot-update bundles, old transport helpers, stale temp files, and old crash dumps."""
    base = Path(root) if root is not None else state_dir()
    if not base.is_dir():
        return
    now = time.time() if now is None else float(now)
    cur_ver = __version__ if current_version is None else str(current_version)
    run_ver = running() if running_ver is None else running_ver

    # 1. Old hot-update app code directories (keep only currently running and any newer pending restart).
    app_dir = base / "app"
    if app_dir.is_dir():
        keep_app = set()
        if run_ver:
            keep_app.add(run_ver)
        cur_file = app_dir / "current.json"
        if cur_file.is_file():
            pending_ver = None
            try:
                cur_data = json.loads(cur_file.read_text(encoding="utf-8"))
                name = str(cur_data.get("version") or "").strip()
                valid_dir = bool(name) and (app_dir / name / "stzb_warroom" / "__main__.py").is_file()
                if valid_dir and (name == run_ver or version(name) > version(cur_ver)):
                    pending_ver = name
            except (OSError, ValueError, TypeError, AttributeError):
                pending_ver = None
            if pending_ver:
                keep_app.add(pending_ver)
            else:
                try:
                    cur_file.unlink(missing_ok=True)
                except OSError:
                    pass
        failed_file = app_dir / "failed.json"
        if failed_file.is_file():
            keep_failed = False
            try:
                failed_data = json.loads(failed_file.read_text(encoding="utf-8"))
                failed_ver = str(failed_data.get("version") or "").strip()
                keep_failed = bool(failed_ver) and version(failed_ver) > version(cur_ver)
            except (OSError, ValueError, TypeError, AttributeError):
                keep_failed = False
            if not keep_failed:
                try:
                    failed_file.unlink(missing_ok=True)
                except OSError:
                    pass
        clean(app_dir, keep=keep_app)

    # 2. Old transport helper directories (keep active + current; drop duplicates already bundled in exe).
    tr_dir = base / "transport"
    if tr_dir.is_dir():
        keep_tr = set()
        active_slot = _transport_slot_of(active_transport, tr_dir)
        if active_slot:
            keep_tr.add(active_slot)
        bundled_path = bundled_transport_binary() if bundled_transport is None else bundled_transport
        bundled_sha = None
        if bundled_path is not None and Path(bundled_path).is_file():
            try:
                bundled_sha = _sha256_file(bundled_path)
            except OSError:
                bundled_sha = None
        cur_tr_file = tr_dir / "current.json"
        cur_tr_sha = None
        if cur_tr_file.is_file():
            try:
                cur_tr = json.loads(cur_tr_file.read_text(encoding="utf-8"))
                sha = str(cur_tr.get("sha256") or "").lower()
                slot = sha[:16]
                valid_tr = (len(sha) == 64 and set(sha) <= SHA256
                            and (tr_dir / slot / TRANSPORT_EXE).is_file())
                if valid_tr:
                    if bundled_sha and sha == bundled_sha and active_slot != slot:
                        cur_tr_file.unlink(missing_ok=True)
                    else:
                        cur_tr_sha = sha
                        keep_tr.add(slot)
                else:
                    cur_tr_file.unlink(missing_ok=True)
            except (OSError, ValueError, TypeError, AttributeError):
                try:
                    cur_tr_file.unlink(missing_ok=True)
                except OSError:
                    pass
        failed_tr = transport_failed(tr_dir)
        if failed_tr and (failed_tr["sha256"] == cur_tr_sha or failed_tr["sha256"] == bundled_sha):
            clear_transport_failed(tr_dir)
        elif (tr_dir / "failed.json").is_file() and failed_tr is None:
            clear_transport_failed(tr_dir)
        clean(tr_dir, keep=keep_tr)

    # 3. Stale root-level *.tmp leftovers from interrupted atomic writes.
    for path in list(base.iterdir()):
        try:
            if path.is_file() and path.name.endswith(".tmp"):
                if now - path.stat().st_mtime > tmp_max_age:
                    path.unlink(missing_ok=True)
        except OSError:
            pass

    # 4. Old Electron Crashpad dump files (>7 days).
    crash_dir = base / "window" / "Crashpad" / "reports"
    if crash_dir.is_dir():
        for path in list(crash_dir.iterdir()):
            try:
                if path.is_file() and now - path.stat().st_mtime > crash_max_age:
                    path.unlink(missing_ok=True)
            except OSError:
                pass


def transport_folder():
    """Where incrementally updated transport helper binaries are kept."""
    return state_dir() / "transport"


def _sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def transport_binary(place=None):
    """Return the path of an incrementally installed transport helper, or None."""
    place = place or transport_folder()
    try:
        current = json.loads((place / "current.json").read_text(encoding="utf-8"))
        exe_sha = str(current.get("sha256") or "").lower()
    except (OSError, ValueError, AttributeError):
        return None
    if len(exe_sha) != 64 or not (set(exe_sha) <= SHA256):
        return None
    candidate = place / exe_sha[:16] / TRANSPORT_EXE
    return candidate if candidate.is_file() else None


def bundled_transport_binary():
    """Return the transport helper bundled beside the packaged exe, or None."""
    if not getattr(sys, "frozen", False):
        return None
    name = TRANSPORT_EXE if sys.platform == "win32" else "stzb-transport"
    candidate = Path(sys.executable).resolve().parent / "transport" / name
    return candidate if candidate.is_file() else None


def transport_failed(place=None):
    """Return {"sha256", "error"} of the last transport binary that failed verification/startup, or None."""
    place = place or transport_folder()
    try:
        data = json.loads((place / "failed.json").read_text(encoding="utf-8"))
        sha = str(data.get("sha256") or "").lower()
        err = redact(data.get("error") or "").strip()
        if len(sha) == 64 and set(sha) <= SHA256:
            return {"sha256": sha, "error": err}
    except (OSError, ValueError, AttributeError):
        pass
    return None


def mark_transport_failed(exe_sha, error, place=None):
    """Remember a transport sha256 that failed to start/probe so we do not re-download it in a loop."""
    place = place or transport_folder()
    sha = str(exe_sha or "").lower()
    if len(sha) != 64 or not (set(sha) <= SHA256):
        return
    try:
        place.mkdir(parents=True, exist_ok=True)
        tmp = place / "failed.json.tmp"
        tmp.write_text(json.dumps({"sha256": sha, "error": redact(error or "")[:300]}, ensure_ascii=False),
                       encoding="utf-8")
        os.replace(tmp, place / "failed.json")
    except OSError:
        pass


def clear_transport_failed(place=None):
    place = place or transport_folder()
    try:
        (place / "failed.json").unlink(missing_ok=True)
    except OSError:
        pass


def transport_required(release, place=None):
    tr = (release or {}).get("transport")
    sha = str(tr.get("exe_sha256") or "").lower() if isinstance(tr, dict) else ""
    return (len(sha) == 64 and set(sha) <= SHA256 and
            (place is not None or (sys.platform == "win32" and getattr(sys, "frozen", False))))


def matching_transport(release, place=None, bundled=None):
    """A previous failed attempt or a matching manifest alone cannot prove readiness."""
    expected = release["transport"]["exe_sha256"].lower()
    for candidate in (transport_binary(place), bundled_transport_binary() if bundled is None else bundled):
        try:
            if candidate and Path(candidate).is_file() and _sha256_file(candidate) == expected:
                return Path(candidate)
        except OSError:
            continue
    return None


def transport_installed(release, place=None, bundled=None):
    return not transport_required(release, place) or matching_transport(release, place, bundled) is not None


def install_transport(release, opener, place=None, bundled=None, keep_active=None):
    """Download and atomically activate the release's transport helper zip. Returns its Path or None."""
    if not transport_required(release, place):
        return None
    tr = release["transport"]
    existing = matching_transport(release, place, bundled)
    if existing:
        return existing
    exe_sha = str(tr["exe_sha256"]).lower()
    try:
        with get(opener, tr["url"], 120) as response:
            data = response.read(TRANSPORT_LIMIT + 1)
    except (OSError, HTTPException) as exc:
        raise ValueError(f"下载网络组件失败。{connection_message(exc)}") from None
    if len(data) != tr["size"] or hashlib.sha256(data).hexdigest() != tr["sha256"]:
        raise ValueError("下载的网络组件不完整，稍后会再试")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = [m for m in archive.namelist() if not m.endswith("/")]
        if members != [TRANSPORT_EXE]:
            raise ValueError("网络组件包的内容不对")
        exe_bytes = archive.read(TRANSPORT_EXE)
    if hashlib.sha256(exe_bytes).hexdigest() != exe_sha:
        raise ValueError("网络组件校验失败，稍后会再试")
    target_root = place or transport_folder()
    slot = exe_sha[:16]
    target = target_root / slot
    target_exe = target / TRANSPORT_EXE
    if target.exists() and not (target_exe.is_file() and _sha256_file(target_exe) == exe_sha):
        shutil.rmtree(target)
    if not target_exe.is_file():
        if target.exists():
            tmp_exe = target / (TRANSPORT_EXE + ".tmp")
            tmp_exe.write_bytes(exe_bytes)
            os.replace(tmp_exe, target_exe)
        else:
            staging = target_root / (slot + ".new")
            shutil.rmtree(staging, ignore_errors=True)
            staging.mkdir(parents=True, exist_ok=True)
            (staging / TRANSPORT_EXE).write_bytes(exe_bytes)
            staging.rename(target)
    if not target_exe.is_file():
        raise ValueError("网络组件写入后丢失（可能被安全软件拦截）")
    temporary = target_root / "current.json.tmp"
    temporary.write_text(json.dumps({"sha256": exe_sha, "file": TRANSPORT_EXE}), encoding="utf-8")
    os.replace(temporary, target_root / "current.json")
    clear_transport_failed(target_root)
    keep = {slot}
    if keep_active is not None:
        try:
            active_parent = Path(keep_active).resolve().parent
            if active_parent.parent == target_root.resolve():
                keep.add(active_parent.name)
        except OSError:
            pass
    clean(target_root, keep=keep)
    return target_exe


def newer(release):
    return version(release["version"]) > version(__version__)
