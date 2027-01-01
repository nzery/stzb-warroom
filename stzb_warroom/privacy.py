"""Formatting for connection errors and free-form diagnostic output."""

import ipaddress
import json
import re
import socket
import ssl
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit

# Logs can contain messages from older helpers, the OS, or a different machine.
# Discard whole URLs (including credentials and query strings) before bare hosts.
_URL = re.compile(r"""(?i)(?:https?|wss?|vless|socks5?)://[^\s"'<>，。；、（）【】]+""")
_IPV4 = re.compile(r"(?<![0-9])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?![0-9])(?::[0-9]+)?")
_IPV6 = re.compile(r"(?i)(?<![0-9a-f:])\[?((?:[0-9a-f]{0,4}:){2,8}[0-9a-f.]*)(?:%[\w.-]+)?(?:\](?::[0-9]+)?)?")
_HOST = re.compile(r"(?ai)(?<![a-z0-9-])(?:\*\.)?(?:(?:[a-z0-9_-]{1,63}\.){1,126}(?:[a-z]{2,63}|xn--[a-z0-9-]+)"
                   r"|localhost)(?![a-z0-9-])\.?(?::[0-9]+)?")
# File names in capture and window diagnostics are useful when repairing an installation.
_FILES = {"dumpcap.exe", "wireshark.exe", "pktmon.exe", "wpcap.dll", "packet.dll", "stzb-warroom.exe",
          "stzb-window.exe", "stzb-transport.exe", "main.js", "bootstrap.js", "package.json", "config.json",
          "window.json", "webview2loader.dll", "embeddedbrowserwebview.dll",
          "icudtl.dat", "resources.pak", "v8_context_snapshot.bin"}


def _ipv6(match):
    try:
        ipaddress.IPv6Address(match[1])
    except ValueError:  # Includes HH:MM:SS in logs.
        return match[0]
    return "[hidden]"


_ESCAPE = re.compile(r"(?i)%([0-9a-f]{2})")
_DOT = re.compile(r"(?ai)\\u002e|\\x2e|&#(?:46|x2e);|[．｡]|\[\.\]|(?<=[a-z0-9-])。(?=[a-z0-9-])")


def _normalize(text):
    """Inspect escaped host names too. Never decode controls into a terminal."""
    if "%" in text:
        def decode(match):
            char = chr(int(match[1], 16))
            return char if char.isascii() and (char.isalnum() or char in "%-_.:/") else match[0]
        for _ in range(2):
            if "%" not in text:
                break
            text = _ESCAPE.sub(decode, text)
    if any(c in text for c in ("\\", "&#", "．", "｡", "。", "[.]")):
        text = _DOT.sub(".", text)
    return text


_AUTH_HEADER = re.compile(r"(?i)((?:Proxy-)?Authorization\s*:\s*(?:Bearer|Basic)\s+)[^\s\"',;]+")
_QUERY_SECRET = re.compile(r"(?i)([?&](?:k|token)=|stzb_key=)[^\s&;\"'<>]+")
_HASH_FRAGMENT = re.compile(r"#[^\s\"'<>]+")
_HASH_PARAM = re.compile(r"(?i)([#&](?:o|k|s)=)[^&\s;\"'<>]+")


def _credentials(text, *, include_hash=True):
    low = text.lower()
    if "sta_" in text or "stj_" in text:
        text = re.sub(r"(st[aj]_)[A-Za-z0-9_-]{16,}", r"\1***", text)
    if "authorization" in low:
        text = _AUTH_HEADER.sub(r"\1***", text)
    if "k=" in low or "token=" in low or "stzb_key=" in low:
        text = _QUERY_SECRET.sub(r"\1***", text)
    if include_hash and "#" in text:
        text = _HASH_FRAGMENT.sub(lambda m: _HASH_PARAM.sub(r"\1***", m[0]), text)
    return text


def redact(text):
    """Remove credentials and network addresses before display, truncation or logging."""
    text = _credentials(_normalize(str(text)))
    if ":" in text:
        text = _URL.sub("[hidden]", text)
        text = _IPV6.sub(_ipv6, text)
    if "." in text or "localhost" in text.lower():
        text = _IPV4.sub("[hidden]", text)
        text = _HOST.sub(lambda m: m[0] if m[0].lower() in _FILES else "[hidden]", text)
    return text


_SERVICE_HOST = re.compile(r"(?ai)(?<![a-z0-9-])(?:\*\.)?(?:[a-z0-9_-]{1,63}\.){1,126}nzery\.dev"
                           r"(?![a-z0-9-])\.?(?::[0-9]+)?")


def _service_host(match):
    if match[0].lower().partition(":")[0].rstrip(".") == "stzb.nzery.dev":
        return match[0]
    return "[hidden]"


_LAN_NETS = (
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("127.0.0.0/8"),
)


def _is_lan_renderer_url(text):
    """True only when `text` is an exact RFC1918/loopback HTTP renderer base or /view URL."""
    if not text or any(c.isspace() for c in text):
        return False
    parsed = urlsplit(text)
    if parsed.scheme != "http" or parsed.username or parsed.password or parsed.query or parsed.fragment:
        return False
    if parsed.path not in ("", "/view"):
        return False
    try:
        port = parsed.port
        addr = ipaddress.ip_address(parsed.hostname or "")
    except ValueError:
        return False
    return bool(port) and isinstance(addr, ipaddress.IPv4Address) and any(addr in net for net in _LAN_NETS)


def _display_text(text):
    """Keep public website links in regular page content, including cached chat."""
    if _is_lan_renderer_url(text):
        return text
    original = _normalize(text)
    candidate = _credentials(original, include_hash=False)
    if "." not in candidate and candidate.count(":") < 2:
        return candidate if candidate != original else text
    if ".nzery.dev" in candidate.lower():
        candidate = _SERVICE_HOST.sub(_service_host, candidate)
    if candidate.count(".") >= 3:
        candidate = _IPV4.sub("[hidden]", candidate)
    if candidate.count(":") >= 2:
        candidate = _IPV6.sub(_ipv6, candidate)
    if candidate == original:
        return text
    # Do not leave a path, query or credentials attached to a hidden URL.
    return _URL.sub(lambda m: "[hidden]" if "[hidden]" in m[0] else m[0], candidate)


def page_content(value):
    """Filter only what is sent to the renderer. Leave original data and actions intact."""
    if isinstance(value, str):
        return _display_text(value)
    if isinstance(value, dict):
        return {key: page_content(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [page_content(item) for item in value]
    return value


def network_error(exc):
    """Only stable categories and numeric codes can cross from the network to logs."""
    if isinstance(exc, HTTPError):
        return f"HTTP {exc.code}"
    if isinstance(exc, URLError) and isinstance(exc.reason, OSError):
        exc = exc.reason
    if isinstance(exc, TimeoutError):
        return "timed out"
    if isinstance(exc, socket.gaierror):
        return "DNS lookup failed"
    if isinstance(exc, ssl.SSLCertVerificationError):
        cert_kind = getattr(exc, "cert_kind", None)
        if cert_kind == "untrusted":
            return "certificate untrusted"
        if cert_kind == "time":
            return "certificate time invalid"
        verify_code = getattr(exc, "verify_code", None)
        if verify_code in (9, 10):  # X509_V_ERR_CERT_NOT_YET_VALID / CERT_HAS_EXPIRED
            return "certificate time invalid"
        if verify_code in (18, 19, 20, 21, 62):  # untrusted/self-signed CA or hostname mismatch
            return "certificate untrusted"
        return "certificate verification failed"
    if isinstance(exc, ssl.SSLError):
        return "TLS failed"
    code = getattr(exc, "winerror", None) or getattr(exc, "errno", None)
    return type(exc).__name__ + (f" ({code})" if type(code) is int else "")


def connection_message(exc):
    if isinstance(exc, (ValueError, HTTPException)) and not isinstance(exc, OSError):
        return "未收到完整回复，请稍后重试"
    detail = network_error(exc)
    return {
        "timed out": "连接服务器超时，请稍后再试",
        "DNS lookup failed": "无法找到服务器地址，请检查网络后重试",
        "certificate untrusted": "连接被杀毒软件或代理拦截（如卡巴斯基“扫描加密连接”），请将本程序目录加入杀软白名单或关闭对该程序的加密连接扫描后重试",
        "certificate time invalid": "电脑系统日期或时间不准导致证书验证失败，请先校准系统时间后重试",
        "certificate verification failed": "证书验证失败，请检查电脑系统时间，或确认是否被杀毒软件（如卡巴斯基加密扫描）或代理拦截",
        "TLS failed": "无法建立安全连接，请稍后再试",
    }.get(detail, "连不上服务器，请稍后再试")


def server_error(exc, fallback=None):
    """Keep business messages, never the HTTP reason, a URL or a raw response."""
    try:
        message = json.loads(exc.read() or b"{}").get("error")
    except (OSError, ValueError, AttributeError, HTTPException):
        message = None
    if isinstance(message, str) and re.search(r"[\u3400-\u9fff]", message) and redact(message) == message:
        return message.strip()
    return fallback or {
        401: "账号验证未通过，请在“账号”页查看状态",
        403: "暂时无法进行此操作，请稍后再试或联系管理员",
        413: "提交的内容过大，请缩小后重试",
        426: "请到“关于”页点“检查更新”，更新后再试",
    }.get(exc.code, "服务暂时不可用，请稍后再试")
