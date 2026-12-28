"""The server's address (ST_SERVER, or the one the package was built for), the tokens (ST_CLIENT_TOKEN),
and joining an alliance with an invitation code (which gives a token)."""

import atexit
import base64
import gzip
import http.client
import io
import ipaddress
import json
import os
import re
import secrets
import socket
import ssl
import struct
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib import request
from urllib.error import HTTPError
from urllib.parse import quote, unquote, urlsplit

from . import __version__
from .privacy import connection_message, network_error, redact, server_error

INVITE = re.compile(r"stj_[A-Za-z0-9_-]{22}")
# A code or token inside what was copied ("邀请码：stj_…", a chat line, full-width punctuation around it).
INVITE_IN = re.compile(r"(?<![A-Za-z0-9_-])stj_[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])")
TOKEN_IN = re.compile(r"(?<![A-Za-z0-9_-])sta_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])")
# Every request and relay socket names the client's version (0.0.0 run from source): the server
# tells an old major version to upgrade, and its access log tells this client from other callers.
CLIENT_HEADERS = (("User-Agent", f"stzb-warroom/{__version__}"), ("X-Client-Version", __version__))

# Let's Encrypt's roots (ISRG Root X1 and X2), which sign the server's certificate. Python checks a certificate with
# OpenSSL against the roots Windows has stored, and Windows stores a root only once something it verifies itself
# needs it; a computer without X1 that kept the old copy cross-signed by DST Root CA X3 (expired 2024) failed with
# "certificate has expired". Added beside the system's roots, never instead of them.
ISRG_ROOTS = """\
-----BEGIN CERTIFICATE-----
MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw
TzELMAkGA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2Vh
cmNoIEdyb3VwMRUwEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4
WhcNMzUwNjA0MTEwNDM4WjBPMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJu
ZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBY
MTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAK3oJHP0FDfzm54rVygc
h77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj/RQSa78f0uoxmyF+
0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7iS4+3mX6U
A5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq+sW
T8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3qyH
B5T0Y3HsLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3x+UC
B5iPNgiV5+I3lg02dZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0SHzUv
KBds0pjBqAlkd25HN7rOrFleaJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0ahmbWn
OlFuhjuefXKnEgV4We0+UXgVCwOPjdAvBbI+e0ocS3MFEvzG6uBQE3xDk3SzynTn
jh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymCzLq9gwQbooMDQaHWBfEbwrbw
qHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC1CLQJ13hef4Y53CI
rU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNV
HRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umbbjANBgkq
hkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+ILlaS/V9lZL
ubhzEFnTIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY+EgPbk6ZGQ
3BebYhtF8GaV0nxvwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qkSsisRcOj/KK
NFtY2PwByVS5uCbMiogziUwthDyC3+6WVwW6LLv3xLfHTjuCvjHIInNzktHCgKQ5
ORAzI4JMPJ+GslWYHb4phowim57iaztXOoJwTdwJx4nLCgdNbOhdjsnvzqvHu7Ur
TkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIuvtd7u+Nxe5AW0wdeRlN8NwdC
jNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1NbdWhscdCb+ZAJzVc
oyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjChP4kqKOJ2qxq
4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4rF2LN9d11TPA
mRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g1SgEEzwxA57d
emyPxgcYxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1AnX5iItreGCc=
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIICGzCCAaGgAwIBAgIQQdKd0XLq7qeAwSxs6S+HUjAKBggqhkjOPQQDAzBPMQsw
CQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJuZXQgU2VjdXJpdHkgUmVzZWFyY2gg
R3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBYMjAeFw0yMDA5MDQwMDAwMDBaFw00
MDA5MTcxNjAwMDBaME8xCzAJBgNVBAYTAlVTMSkwJwYDVQQKEyBJbnRlcm5ldCBT
ZWN1cml0eSBSZXNlYXJjaCBHcm91cDEVMBMGA1UEAxMMSVNSRyBSb290IFgyMHYw
EAYHKoZIzj0CAQYFK4EEACIDYgAEzZvVn4CDCuwJSvMWSj5cz3es3mcFDR0HttwW
+1qLFNvicWDEukWVEYmO6gbf9yoWHKS5xcUy4APgHoIYOIvXRdgKam7mAHf7AlF9
ItgKbppbd9/w+kHsOdx1ymgHDB/qo0IwQDAOBgNVHQ8BAf8EBAMCAQYwDwYDVR0T
AQH/BAUwAwEB/zAdBgNVHQ4EFgQUfEKWrt5LSDv6kviejM9ti6lyN5UwCgYIKoZI
zj0EAwMDaAAwZQIwe3lORlCEwkSHRhtFcP9Ymd70/aTSVaYgLXTWNLxBo1BfASdW
tL4ndQavEi51mI38AjEAi/V3bNTIZargCyzuFJ0nN6T5U6VR5CmD1/iQMVtCnwr1
/q4AaOeMSQ+2b1tbFfLn
-----END CERTIFICATE-----
"""


def tls_context(cafile=None):
    """The default TLS context, plus Let's Encrypt's roots (not when a CA file is given)."""
    context = ssl.create_default_context(cafile=cafile)
    if cafile is None:
        context.load_verify_locations(cadata=ISRG_ROOTS)
    return context


# Public DNS-over-HTTPS fallbacks used only when the system resolver fails or returns an address
# that cannot finish the TLS handshake for the requested host (e.g. ISP DNS hijacking).
DOH_SERVERS = (
    ("https://223.5.5.5/resolve?name={host}&type=A", {}),
    ("https://doh.pub/dns-query?name={host}&type=A", {"Accept": "application/dns-json"}),
)
DOH_TIMEOUT = 4
DOH_TTL_MIN = 300
DOH_TTL_MAX = 1800
DOH_COOLDOWN = 60
_SKIP_DOH_SUFFIXES = (".localhost", ".local", ".internal", ".test", ".invalid", ".example", ".lan")
_doh_lock = threading.Lock()
_doh_cache = {}  # host -> (ips_tuple, expires_at)
_doh_queried = {}  # host -> next_query_at
_doh_opener = None


def _can_doh(host):
    if not host or "." not in host:
        return False
    low = host.lower().rstrip(".")
    if low == "localhost" or low.endswith(_SKIP_DOH_SUFFIXES):
        return False
    try:
        ipaddress.ip_address(low)
        return False
    except ValueError:
        return True


def _get_doh_opener():
    global _doh_opener
    if _doh_opener is None:
        opener = request.build_opener(request.ProxyHandler({}),
                                      request.HTTPSHandler(context=ssl.create_default_context()))
        opener.addheaders = list(CLIENT_HEADERS)
        _doh_opener = opener
    return _doh_opener


def doh_cached(host):
    """Cached DoH addresses for `host` after a previous fallback succeeded, or ()."""
    key = host.lower().rstrip(".")
    now = time.monotonic()
    with _doh_lock:
        entry = _doh_cache.get(key)
        if not entry:
            return ()
        ips, expires = entry
        if now >= expires:
            _doh_cache.pop(key, None)
            return ()
        return ips


def doh_remember(host, ips, ttl=DOH_TTL_MIN):
    key = host.lower().rstrip(".")
    span = max(DOH_TTL_MIN, min(DOH_TTL_MAX, int(ttl or DOH_TTL_MIN)))
    with _doh_lock:
        _doh_cache[key] = (tuple(ips), time.monotonic() + span)


def doh_clear(host):
    key = host.lower().rstrip(".")
    with _doh_lock:
        _doh_cache.pop(key, None)


def _query_doh(host):
    """Ask DOH_SERVERS for global IPv4 A records of `host` -> (ips_tuple, ttl)."""
    encoded = quote(host, safe="")
    opener = _get_doh_opener()
    for template, headers in DOH_SERVERS:
        req = request.Request(template.format(host=encoded), headers=headers)
        try:
            with opener.open(req, timeout=DOH_TIMEOUT) as response:
                data = json.load(response)
        except (OSError, ValueError, http.client.HTTPException):
            continue
        if not isinstance(data, dict) or data.get("Status") != 0:
            continue
        ips, ttls = [], []
        for answer in data.get("Answer") or ():
            if not isinstance(answer, dict) or answer.get("type") != 1:
                continue
            raw = str(answer.get("data") or "").strip()
            try:
                addr = ipaddress.ip_address(raw)
            except ValueError:
                continue
            if addr.version == 4 and addr.is_global and not addr.is_multicast and raw not in ips:
                ips.append(raw)
                try:
                    ttls.append(int(answer.get("TTL", DOH_TTL_MIN)))
                except (TypeError, ValueError):
                    pass
        if ips:
            ttl = min(ttls) if ttls else DOH_TTL_MIN
            return tuple(ips), max(DOH_TTL_MIN, min(DOH_TTL_MAX, ttl))
    return (), DOH_TTL_MIN


def doh_resolve(host, force=False):
    """Resolve `host` via DoH with per-host rate limiting -> (ips_tuple, ttl)."""
    if not _can_doh(host):
        return (), DOH_TTL_MIN
    key = host.lower().rstrip(".")
    now = time.monotonic()
    with _doh_lock:
        if not force and now < _doh_queried.get(key, 0.0):
            return (), DOH_TTL_MIN
        _doh_queried[key] = now + DOH_COOLDOWN
    return _query_doh(key)


def packaged():
    """What the Windows package was built with: config.json beside the exe ({"server", "site"})."""
    if not getattr(sys, "frozen", False):
        return {}
    try:
        return json.loads((Path(sys.executable).parent / "config.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def default_server():
    """ST_SERVER, else the package's server; None when neither is set."""
    return os.environ.get("ST_SERVER") or packaged().get("server")


def site():
    """The website the window links to (ST_SITE, else the package's); None when there is none."""
    return os.environ.get("ST_SITE") or packaged().get("site")


def invite_code(text):
    """The invitation code in what the player pasted (words around it allowed), or None when there is
    none or the paste also holds a token (that one is added instead)."""
    text = str(text or "")
    found = INVITE_IN.findall(text)
    return found[0] if len(found) == 1 and not TOKEN_IN.search(text) else None


def tokens_in(text):
    """The tokens in what the player pasted, words around them allowed."""
    return list(dict.fromkeys(TOKEN_IN.findall(str(text or ""))))


def client_tokens(value=None):
    """ST_CLIENT_TOKEN: one token, or several (one per game account) separated by commas."""
    raw = os.environ.get("ST_CLIENT_TOKEN", "") if value is None else value
    tokens = list(dict.fromkeys(token for token in re.split(r"[\s,]+", raw) if token))
    if not tokens:
        raise SystemExit("ST_CLIENT_TOKEN is required")
    return tokens


def request_body(tokens, body=None, compress=False):
    """(data, headers) of a request naming `tokens` (one, or a list) and carrying `body` as JSON."""
    headers = {"Authorization": "Bearer " + (tokens if isinstance(tokens, str) else ",".join(tokens))}
    data = None
    if body is not None:
        data = json.dumps(body, ensure_ascii=False, allow_nan=False).encode()
        headers["Content-Type"] = "application/json"
        if compress:
            data, headers["Content-Encoding"] = gzip.compress(data), "gzip"
    return data, headers


def raw_request_body(tokens, data, content_type, compress=False):
    """(data, headers) of a request carrying raw bytes typed `content_type`."""
    headers = {
        "Authorization": "Bearer " + (tokens if isinstance(tokens, str) else ",".join(tokens)),
        "Content-Type": content_type,
    }
    if compress:
        data, headers["Content-Encoding"] = gzip.compress(data, compresslevel=1), "gzip"
    return data, headers


def _find_transport_binary():
    """Optional local HTTP transport helper: env override, then incremental update, then bundled exe."""
    env_path = str(os.environ.get("ST_TRANSPORT_BIN") or "").strip()
    if env_path:
        candidate = Path(env_path)
        if candidate.is_file():
            return candidate
    if getattr(sys, "frozen", False):
        if sys.platform == "win32":
            from . import update as updates
            updated = updates.transport_binary()
            if updated is not None:
                return updated
        name = "stzb-transport.exe" if sys.platform == "win32" else "stzb-transport"
        candidate = Path(sys.executable).resolve().parent / "transport" / name
        if candidate.is_file():
            return candidate
    return None


class CertificateUntrustedError(ssl.SSLCertVerificationError):
    """Server certificate chain was rejected (e.g. local HTTPS scanning or proxy interception)."""

    cert_kind = "untrusted"


class CertificateTimeError(ssl.SSLCertVerificationError):
    """Server certificate validity window failed (typically local system clock skew)."""

    cert_kind = "time"


def _transport_failure(headers):
    """Older helpers may include addresses in the body. Only use known categories."""
    kind = str(headers.get("X-Transport-Error") or "").strip().lower() if headers else ""
    if kind == "cert_untrusted":
        return CertificateUntrustedError("certificate untrusted")
    if kind == "cert_time":
        return CertificateTimeError("certificate time invalid")
    if kind == "connect_timeout":
        return ConnectTimeout("connect timeout")
    if kind == "timeout":
        return TimeoutError("request timed out")
    if kind:
        return ConnectionError("connection failed")
    return None


def _raise_transport_error(exc):
    failure = _transport_failure(exc.headers)
    if failure is not None:
        exc.close()
        raise failure from None


class TransportStartError(ConnectionError):
    """The optional local transport helper could not be started."""


PROXY_ENV = "ST_PROXY"


def configured_proxy(raw=None):
    """Explicit HTTP proxy URL from ST_PROXY (never reads system HTTP_PROXY/HTTPS_PROXY)."""
    text = os.environ.get(PROXY_ENV, "") if raw is None else str(raw)
    text = text.strip()
    if not text or any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in text):
        return None
    try:
        parsed = urlsplit(text)
        port = parsed.port
    except ValueError:
        return None
    if (parsed.scheme.lower() != "http" or not parsed.hostname
            or parsed.path not in ("", "/") or parsed.query or parsed.fragment):
        return None
    if port is not None and not (1 <= port <= 65535):
        return None
    return text


def _parse_proxy(proxy_url):
    parsed = urlsplit(proxy_url)
    host = parsed.hostname
    port = parsed.port or 80
    auth = None
    if parsed.username is not None or parsed.password is not None:
        user = unquote(parsed.username or "")
        password = unquote(parsed.password or "")
        token = base64.b64encode(f"{user}:{password}".encode("utf-8")).decode("ascii")
        auth = f"Basic {token}"
    return host, port, auth


class _LocalTransport:
    """Manages a single loopback transport subprocess on 127.0.0.1 for one Server."""

    START_TIMEOUT = 8.0

    def __init__(self, binary, origin, proxy_url=None):
        self.binary = Path(binary)
        self.origin = origin
        self.proxy_url = proxy_url
        self._lock = threading.Lock()
        self._proc = None
        self._port = None
        self._key = None
        self.last_error = None
        atexit.register(self.close)

    def ensure(self):
        with self._lock:
            if self._proc is not None and self._proc.poll() is None and self._port and self._key:
                return self._port, self._key
            self._stop_locked()
            key = secrets.token_hex(24)
            kwargs = {
                "stdin": subprocess.PIPE,
                "stdout": subprocess.PIPE,
                "stderr": subprocess.PIPE,
            }
            if sys.platform == "win32":
                kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            try:
                proc = subprocess.Popen([str(self.binary)], **kwargs)
            except OSError as exc:
                self.last_error = network_error(exc)
                raise TransportStartError(f"local transport failed to start: {self.last_error}") from None
            try:
                payload = {"ipc_key": key, "base_url": self.origin, "proxy_url": self.proxy_url or ""}
                config_line = json.dumps(payload) + "\n"
                proc.stdin.write(config_line.encode("utf-8"))
                proc.stdin.flush()
                ready = self._read_ready_line(proc)
                info = json.loads(ready)
                port = int(info["port"])
                if not (1 <= port <= 65535):
                    raise ValueError("invalid port")
            except Exception as exc:
                self._terminate(proc)
                self.last_error = network_error(exc)
                raise TransportStartError(f"local transport failed to start: {self.last_error}") from None
            self._drain_stderr(proc)
            self._proc = proc
            self._port = port
            self._key = key
            self.last_error = None
            return port, key

    @staticmethod
    def _drain_stderr(proc):
        stream = getattr(proc, "stderr", None)
        if stream is None:
            return

        def _sink():
            try:
                while stream.read(4096):
                    pass
            except OSError:
                pass

        threading.Thread(target=_sink, name="transport-stderr", daemon=True).start()

    def _read_ready_line(self, proc):
        result = []
        error = []

        def _reader():
            try:
                result.append(proc.stdout.readline())
            except OSError as exc:
                error.append(exc)

        t = threading.Thread(target=_reader, daemon=True)
        t.start()
        t.join(self.START_TIMEOUT)
        if t.is_alive():
            raise TimeoutError("timed out waiting for transport startup")
        if error:
            raise error[0]
        raw = result[0] if result else b""
        if not raw:
            raise EOFError("transport exited during startup")
        return raw.decode("utf-8", "replace").strip()

    @staticmethod
    def _terminate(proc):
        if proc is None:
            return
        for stream in (proc.stdin, proc.stdout, getattr(proc, "stderr", None)):
            if stream is not None:
                try:
                    stream.close()
                except OSError:
                    pass
        if proc.poll() is None:
            try:
                proc.terminate()
                proc.wait(timeout=2)
            except (OSError, subprocess.TimeoutExpired):
                try:
                    proc.kill()
                except OSError:
                    pass

    def _stop_locked(self):
        proc = self._proc
        self._proc = None
        self._port = None
        self._key = None
        self._terminate(proc)

    def reset(self):
        with self._lock:
            self._stop_locked()

    def close(self):
        with self._lock:
            self._stop_locked()


class Server:
    """Requests to the server, ignoring system proxies unless ST_PROXY is explicitly set."""

    def __init__(self, origin, ca=None, proxy=None):
        parsed = urlsplit(origin)
        if (parsed.scheme not in ("https", "http") or not parsed.hostname or parsed.username
                or parsed.password or parsed.path not in ("", "/") or parsed.query or parsed.fragment
                or (parsed.scheme == "http" and parsed.hostname not in ("127.0.0.1", "localhost"))):
            raise SystemExit("server must be an HTTPS origin (or loopback HTTP)")
        self.origin = origin.rstrip("/")
        self._custom_ca = ca is not None
        self.proxy_url = configured_proxy() if proxy is None else configured_proxy(proxy)
        self.context = tls_context(ca)
        self.opener = request.build_opener(
            request.ProxyHandler({}),
            _ResolvingHTTPSHandler(context=self.context, proxy_url=self.proxy_url),
        )
        self.opener.addheaders = list(CLIENT_HEADERS)
        self._local_opener = request.build_opener(request.ProxyHandler({}))
        self._local_opener.addheaders = list(CLIENT_HEADERS)
        self._transport_lock = threading.Lock()
        self._transport_error = None
        self._transport_explicit = bool(str(os.environ.get("ST_TRANSPORT_BIN") or "").strip())
        binary = None if ca is not None else _find_transport_binary()
        self._transport = _LocalTransport(binary, self.origin, proxy_url=self.proxy_url) if binary is not None else None
        self.outdated = None  # called when the server answers 426: it no longer serves this version

    def transport_binary(self):
        with self._transport_lock:
            return self._transport.binary if self._transport is not None else None

    def transport_status(self):
        with self._transport_lock:
            tr = self._transport
            proc = tr._proc if tr is not None else None
            err = self._transport_error or (tr.last_error if tr is not None else None)
            return {
                "active": tr is not None,
                "running": proc is not None and proc.poll() is None,
                "binary": str(tr.binary) if tr is not None else None,
                "error": redact(err) if err else None,
            }

    def _disable_transport(self, transport, reason):
        """Fall back to direct Python HTTPS if the local helper fails to start/run."""
        if self._transport_explicit:
            return False
        removed = False
        with self._transport_lock:
            if self._transport is transport:
                self._transport = None
                self._transport_error = redact(reason or "启动失败")[:240]
                removed = True
            elif self._transport is None and not self._transport_error:
                self._transport_error = redact(reason or "启动失败")[:240]
        if removed:
            transport.close()
        return True

    def use_transport(self, binary, verify=True, *, restart_idle=False):
        """Verify and hot-activate an incrementally updated transport helper without breaking active traffic."""
        if self._custom_ca or self._transport_explicit:
            return False
        if not binary:
            return False
        candidate = Path(binary)
        if not candidate.is_file():
            self._transport_error = "文件不存在（可能被安全软件拦截）"
            raise ValueError(self._transport_error)
        with self._transport_lock:
            current = self._transport
            if current is not None and current.binary == candidate:
                if not restart_idle:
                    return False
                proc = current._proc
                if proc is not None and proc.poll() is None:
                    return True
        probe = _LocalTransport(candidate, self.origin, proxy_url=self.proxy_url)
        if verify:
            try:
                with self._send_via_transport(probe, "/health", None, {}, "GET", 8) as resp:
                    if getattr(resp, "status", 0) != 200:
                        raise ValueError(f"health HTTP {getattr(resp, 'status', '?')}")
            except Exception as exc:
                probe.close()
                reason = network_error(exc)
                with self._transport_lock:
                    self._transport_error = reason[:240]
                raise ValueError(reason) from None
        old = None
        with self._transport_lock:
            if self._transport is not current and self._transport is not None and self._transport.binary == candidate:
                probe.close()
                return False
            old = self._transport
            self._transport = probe
            self._transport_error = None
        if old is not None:
            old.close()
        return True

    def _get_transport(self):
        with self._transport_lock:
            return self._transport

    def _send_direct(self, req, timeout):
        try:
            return self.opener.open(req, timeout=timeout)
        except HTTPError as exc:
            if exc.code == 426 and self.outdated:
                self.outdated()
            raise

    def _send_via_transport(self, transport, path, data, headers, method, timeout):
        for attempt in range(2):
            port, key = transport.ensure()
            req_headers = dict(headers)
            req_headers["X-IPC-Key"] = key
            if timeout is not None and timeout > 0:
                req_headers["X-Transport-Timeout"] = f"{float(timeout):.3f}"
            req = request.Request(f"http://127.0.0.1:{port}{path}", data=data, headers=req_headers, method=method)
            socket_timeout = (float(timeout) + 5.0) if (timeout is not None and timeout > 0) else None
            try:
                return self._local_opener.open(req, timeout=socket_timeout)
            except HTTPError as exc:
                _raise_transport_error(exc)
                if exc.code == 426 and self.outdated:
                    self.outdated()
                raise
            except TimeoutError:
                raise
            except OSError:
                if attempt == 0:
                    transport.reset()
                    continue
                raise

    def _send(self, req, timeout):
        return self._send_direct(req, timeout)

    def health(self, timeout=10):
        """Check server reachability via GET /health."""
        transport = self._get_transport()
        if transport is not None:
            try:
                return self._send_via_transport(transport, "/health", None, {}, "GET", timeout)
            except TransportStartError as exc:
                if not self._disable_transport(transport, exc):
                    raise
        return self.opener.open(self.origin + "/health", timeout=timeout)

    def open(self, path, tokens, body=None, compress=False, timeout=45, method=None):
        """`tokens`: one token, or a list (the capture upload names all of them)."""
        data, headers = request_body(tokens, body, compress)
        transport = self._get_transport()
        if transport is not None:
            try:
                return self._send_via_transport(transport, path, data, headers, method, timeout)
            except TransportStartError as exc:
                if not self._disable_transport(transport, exc):
                    raise
        return self._send_direct(request.Request(self.origin + path, data=data, headers=headers, method=method), timeout)

    def connection(self):
        """A connection kept open between requests, for one thread (the upload's)."""
        return Connection(self)

    def post_bytes(self, path, token, data, kind, timeout=45):
        """POST `data` as it is (a chat image), typed `kind`."""
        headers = {"Authorization": "Bearer " + token, "Content-Type": kind}
        transport = self._get_transport()
        if transport is not None:
            try:
                return self._send_via_transport(transport, path, data, headers, "POST", timeout)
            except TransportStartError as exc:
                if not self._disable_transport(transport, exc):
                    raise
        return self._send_direct(request.Request(self.origin + path, data=data, headers=headers, method="POST"), timeout)

    def json(self, path, tokens, body=None, compress=False, timeout=45):
        try:
            with self.open(path, tokens, body, compress, timeout) as response:
                return json.load(response)
        except http.client.HTTPException as exc:
            raise ConnectionError("incomplete HTTP response") from exc

    def join(self, code, tokens=(), timeout=30):
        """Trade an invitation code for a new token -> {"token", "scope", "text"}; code None joins
        the public domain with its current code, which the server looks up (one-click account).
        ValueError with the server's own message when it is refused or unreachable.
        `tokens`: the ones already added, so the server can tell a code pasted twice."""
        data = json.dumps({"code": code} if code else {"public": True}).encode()
        headers = {"Content-Type": "application/json"}
        if tokens:
            headers["Authorization"] = "Bearer " + ",".join(tokens)
        try:
            transport = self._get_transport()
            if transport is not None:
                try:
                    ctx = self._send_via_transport(transport, "/v1/client/join", data, headers, "POST", timeout)
                except TransportStartError as exc:
                    if not self._disable_transport(transport, exc):
                        raise
                    ctx = self.opener.open(request.Request(self.origin + "/v1/client/join", data=data, method="POST",
                                                           headers=headers),
                                           timeout=timeout)
            else:
                ctx = self.opener.open(request.Request(self.origin + "/v1/client/join", data=data, method="POST",
                                                       headers=headers),
                                       timeout=timeout)
            with ctx as response:
                reply = json.load(response)
        except HTTPError as exc:
            raise ValueError(server_error(exc)) from None
        except (OSError, ValueError, http.client.HTTPException) as exc:
            raise ValueError(connection_message(exc)) from None
        if not isinstance(reply, dict) or not str(reply.get("token") or "").startswith("sta_"):
            raise ValueError("服务器的回复不对，请稍后再试")
        return reply


class ConnectTimeout(TimeoutError):
    """No answer to the TCP handshake within Connection.CONNECT seconds."""


def _dial_tcp(target, port, connect_timeout, timeout):
    try:
        sock = socket.create_connection((target, port), connect_timeout)
    except TimeoutError as exc:
        raise ConnectTimeout(f"no answer to connect within {connect_timeout} s") from exc
    sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    sock.settimeout(timeout)
    return sock


def _dial_https(target, port, server_hostname, context, connect_timeout, timeout):
    sock = _dial_tcp(target, port, connect_timeout, timeout)
    try:
        return context.wrap_socket(sock, server_hostname=server_hostname)
    except BaseException:
        sock.close()
        raise


def _dial_https_via_proxy(proxy_url, host, port, context, connect_timeout, timeout):
    if any(ch in host for ch in ("\r", "\n", " ", "\t")):
        raise ConnectionError("invalid host")
    proxy_host, proxy_port, auth = _parse_proxy(proxy_url)
    hs_timeout = max(connect_timeout, 5)
    if isinstance(timeout, (int, float)) and timeout > 0:
        hs_timeout = min(timeout, hs_timeout)
    sock = _dial_tcp(proxy_host, proxy_port, connect_timeout, hs_timeout)
    try:
        host_hdr = f"[{host}]" if ":" in host else host
        authority = f"{host_hdr}:{port}"
        lines = [f"CONNECT {authority} HTTP/1.1", f"Host: {authority}"]
        if auth:
            lines.append(f"Proxy-Authorization: {auth}")
        lines.append("Proxy-Connection: Keep-Alive")
        req = ("\r\n".join(lines) + "\r\n\r\n").encode("ascii")
        sock.sendall(req)
        # Unbuffered reader ensures no TLS handshake bytes past \r\n\r\n are consumed early.
        with sock.makefile("rb", buffering=0) as reader:
            status_line = reader.readline(4096)
            if not status_line:
                raise ConnectionError("proxy closed connection")
            parts = status_line.decode("latin-1").strip().split(None, 2)
            if len(parts) < 2 or not parts[0].upper().startswith("HTTP/1.") or parts[1] != "200":
                raise ConnectionError("proxy connect failed")
            seen = len(status_line)
            while True:
                hdr = reader.readline(4096)
                seen += len(hdr)
                if not hdr or seen > 16384:
                    raise ConnectionError("proxy header invalid")
                if hdr in (b"\r\n", b"\n"):
                    break
        tls_sock = context.wrap_socket(sock, server_hostname=host)
        tls_sock.settimeout(timeout)
        return tls_sock
    except TimeoutError as exc:
        sock.close()
        raise ConnectTimeout(f"no answer to connect within {connect_timeout} s") from exc
    except BaseException:
        sock.close()
        raise


def connect_https(host, port, context, connect_timeout, timeout, proxy_url=None):
    """Open a TCP+TLS socket to `(host, port)`, using explicit ST_PROXY HTTP CONNECT when set,
    otherwise falling back to DoH when the system resolver fails or points to a hijacked address.
    Always verifies the certificate against `host`."""
    if proxy_url:
        return _dial_https_via_proxy(proxy_url, host, port, context, connect_timeout, timeout)
    tried = set()
    cached = doh_cached(host) if _can_doh(host) else ()
    for ip in cached:
        tried.add(ip)
        try:
            return _dial_https(ip, port, host, context, connect_timeout, timeout)
        except OSError:
            continue
    if cached:
        doh_clear(host)
    try:
        try:
            sys_ips = list(dict.fromkeys(info[4][0] for info in socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)))
        except OSError:
            sys_ips = []
        if sys_ips:
            first_exc = None
            for ip in sys_ips:
                if ip in tried:
                    continue
                tried.add(ip)
                try:
                    return _dial_https(ip, port, host, context, connect_timeout, timeout)
                except OSError as exc:
                    if first_exc is None:
                        first_exc = exc
            if first_exc is not None:
                raise first_exc
        return _dial_https(host, port, host, context, connect_timeout, timeout)
    except OSError as first_exc:
        if not _can_doh(host):
            raise
        ips, ttl = doh_resolve(host, force=bool(cached))
        for ip in ips:
            if ip in tried:
                continue
            tried.add(ip)
            try:
                sock = _dial_https(ip, port, host, context, connect_timeout, timeout)
            except OSError:
                continue
            doh_remember(host, (ip, *(other for other in ips if other != ip)), ttl)
            return sock
        raise first_exc


class _Quick:
    """http.client connections whose TCP handshake has its own short limit (Connection.CONNECT)."""

    proxy_url = None

    def connect(self):
        if isinstance(self, http.client.HTTPSConnection):
            self.sock = connect_https(
                self.host, self.port, self._context, self.connect_timeout, self.timeout,
                proxy_url=self.proxy_url,
            )
        else:
            self.sock = _dial_tcp(self.host, self.port, self.connect_timeout, self.timeout)


class _QuickHTTPS(_Quick, http.client.HTTPSConnection):
    pass


class _ResolvingHTTPSConnection(_QuickHTTPS):
    """HTTPSConnection for urllib with a short TCP connect limit and DoH fallback."""

    CONNECT = 5

    def __init__(self, host, port=None, timeout=socket._GLOBAL_DEFAULT_TIMEOUT, proxy_url=None, **kwargs):
        super().__init__(host, port, timeout=timeout, **kwargs)
        self.proxy_url = proxy_url
        self.connect_timeout = (self.CONNECT if timeout is socket._GLOBAL_DEFAULT_TIMEOUT or timeout is None
                                else min(self.CONNECT, timeout))


class _ResolvingHTTPSHandler(request.HTTPSHandler):
    def __init__(self, debuglevel=0, context=None, check_hostname=None, proxy_url=None):
        super().__init__(debuglevel=debuglevel, context=context, check_hostname=check_hostname)
        self._proxy_url = proxy_url

    def https_open(self, req):
        return self.do_open(_ResolvingHTTPSConnection, req, context=self._context, proxy_url=self._proxy_url)


class _QuickHTTP(_Quick, http.client.HTTPConnection):
    pass


class Connection:
    """Requests over one connection kept open between them (`Server.connection`), for one thread.

    Each request of `Server` opens its own connection: a TCP and a TLS handshake, two round trips more,
    before the request goes, and a handshake packet lost on the way waits a second or more to be sent
    again. The upload sends a batch every second or so while a game is played, each after the one
    before is answered: on a slow line in the evening (2026-11-13: a player's frames took 1–5 s to
    arrive and what he clicked showed 10 s late) the handshakes were most of the wait.
    A connection left idle is not trusted (the server closes it, a router may drop it silently, the
    computer may have changed network): it is opened again, so a request never waits out its timeout
    on a dead one. One that the server closed while it was in use is retried once on a new one: the
    server takes the same rows again without harm (it acknowledges by sequence number).
    """

    IDLE = 20  # seconds; the server keeps an idle connection for longer than this
    # The handshake is one small round trip (about 0.2 s to the server). A SYN lost goes again after
    # 1 s, then 2, 4, 8 s (2026-11-14 22:19: 11 s without an answer on a lossy evening line): after
    # this many seconds a new connection, from another port, starts over instead.
    CONNECT = 2

    def __init__(self, server):
        self.server, self.conn, self.used_at = server, None, 0.0
        self._fresh_next = False
        parsed = urlsplit(server.origin)
        self.https, self.host, self.port = parsed.scheme == "https", parsed.hostname, parsed.port

    def close(self, abort=False):
        """`abort`: reset the connection, dropping what is still unsent. A stalled one closed as
        usual kept sending its data again for most of a minute (2026-11-14 22:19), in the way of
        the new connection on the same lossy line; the server takes the batch again by sequence."""
        if abort:
            self._fresh_next = True
        if self.conn is not None:
            if abort and self.conn.sock is not None:
                try:
                    self.conn.sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("HH" if sys.platform == "win32" else "ii", 1, 0))
                except OSError:
                    pass
            self.conn.close()
            self.conn = None

    def _open(self, timeout):
        if self.https:
            conn = _QuickHTTPS(self.host, self.port, timeout=timeout, context=self.server.context)
            conn.proxy_url = self.server.proxy_url
        else:
            conn = _QuickHTTP(self.host, self.port, timeout=timeout)
        conn.connect_timeout = min(self.CONNECT, timeout)
        return conn

    def _send_via_transport(self, transport, path, data, headers, timeout):
        headers = dict(headers)
        headers.update(dict(self.server.opener.addheaders))
        headers["X-Transport-Timeout"] = f"{float(timeout):.3f}"
        headers["X-Transport-Connect-Timeout"] = f"{min(float(self.CONNECT), float(timeout)):.3f}"
        if self._fresh_next:
            headers["X-Transport-Fresh"] = "1"
            self._fresh_next = False
        socket_timeout = float(timeout) + 5.0
        for attempt in range(2):
            port, key = transport.ensure()
            headers["X-IPC-Key"] = key
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=socket_timeout)
            try:
                conn.request("GET" if data is None else "POST", path, body=data, headers=headers)
                response = conn.getresponse()
                payload = response.read()
                status, reason, resp_headers = response.status, response.reason, response.headers
            except TimeoutError:
                self._fresh_next = True
                raise
            except (OSError, http.client.HTTPException) as exc:
                if attempt == 0:
                    transport.reset()
                    continue
                raise ConnectionError(network_error(exc)) from None
            finally:
                conn.close()
            failure = _transport_failure(resp_headers)
            if failure is not None:
                if isinstance(failure, TimeoutError) and not isinstance(failure, ConnectTimeout):
                    self._fresh_next = True
                raise failure
            if status >= 300:
                if status == 426 and self.server.outdated:
                    self.server.outdated()
                raise HTTPError(self.server.origin + path, status, reason, resp_headers, io.BytesIO(payload))
            return json.loads(payload)

    def _json_via_transport(self, transport, path, tokens, body, compress, timeout):
        data, headers = request_body(tokens, body, compress)
        return self._send_via_transport(transport, path, data, headers, timeout)

    def _send_direct(self, path, data, headers, timeout):
        headers = dict(headers)
        headers.update(dict(self.server.opener.addheaders))
        if time.monotonic() - self.used_at > self.IDLE:
            self.close()
        while True:
            reused = self.conn is not None
            if not reused:
                self.conn = self._open(timeout)
            elif self.conn.sock is not None:
                self.conn.sock.settimeout(timeout)
            try:
                self.conn.request("GET" if data is None else "POST", path, body=data, headers=headers)
                response = self.conn.getresponse()
                payload = response.read()
            except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError,
                    http.client.RemoteDisconnected) as exc:
                self.close()
                if reused:
                    continue  # the server closed it between requests: once more on a new one
                raise ConnectionError(network_error(exc)) from None
            except http.client.HTTPException as exc:  # not an OSError: the upload counts it as one
                self.close()
                raise ConnectionError(network_error(exc)) from None
            except TimeoutError:
                self.close(abort=True)
                raise
            except BaseException:
                self.close()
                raise
            break
        self.used_at = time.monotonic()
        if response.will_close:
            self.close()
        if response.status >= 300:
            if response.status == 426 and self.server.outdated:
                self.server.outdated()
            raise HTTPError(self.server.origin + path, response.status, response.reason, response.headers,
                            io.BytesIO(payload))
        return json.loads(payload)

    def json(self, path, tokens, body=None, compress=False, timeout=45):
        transport = self.server._get_transport()
        if transport is not None:
            try:
                return self._json_via_transport(transport, path, tokens, body, compress, timeout)
            except TransportStartError as exc:
                if not self.server._disable_transport(transport, exc):
                    raise
        data, headers = request_body(tokens, body, compress)
        return self._send_direct(path, data, headers, timeout)

    def post_raw(self, path, tokens, data, content_type, compress=False, timeout=45):
        """POST raw bytes typed `content_type` and parse the JSON reply."""
        body_bytes, headers = raw_request_body(tokens, data, content_type, compress)
        transport = self.server._get_transport()
        if transport is not None:
            try:
                return self._send_via_transport(transport, path, body_bytes, headers, timeout)
            except TransportStartError as exc:
                if not self.server._disable_transport(transport, exc):
                    raise
        return self._send_direct(path, body_bytes, headers, timeout)
