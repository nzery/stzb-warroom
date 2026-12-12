"""Formatting for connection errors and free-form diagnostic output."""

import ipaddress
import json
import re
import socket
import ssl
from http.client import HTTPException
from urllib.error import HTTPError, URLError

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
          "icudtl.dat", "resources.pak", "v8_context_snapshot.bin"}


def _ipv6(match):
    try:
        ipaddress.IPv6Address(match[1])
    except ValueError:  # Includes HH:MM:SS in logs.
        return match[0]
    return "[hidden]"


def redact(text):
    """Remove network addresses before any display, truncation or logging."""
    text = str(text)
    if "%" in text:
        # Escaped host separators in older URL diagnostics.
        text = re.sub(r"(?i)%2e", ".", text)
        text = re.sub(r"(?i)%3a%2f%2f", "://", text)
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


def _display_text(text):
    """Keep public website links in regular page content, including cached chat."""
    if "." not in text and text.count(":") < 2 and "%" not in text:
        return text
    candidate = re.sub(r"(?i)%2e", ".", text) if "%" in text else text
    if ".nzery.dev" in candidate.lower():
        candidate = _SERVICE_HOST.sub(_service_host, candidate)
    if candidate.count(".") >= 3:
        candidate = _IPV4.sub("[hidden]", candidate)
    if candidate.count(":") >= 2:
        candidate = _IPV6.sub(_ipv6, candidate)
    if "[hidden]" not in candidate:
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
        return "certificate verification failed"
    if isinstance(exc, ssl.SSLError):
        return "TLS failed"
    code = getattr(exc, "winerror", None) or getattr(exc, "errno", None)
    return type(exc).__name__ + (f" ({code})" if type(code) is int else "")


def connection_message(exc):
    detail = network_error(exc)
    return {
        "timed out": "连接服务器超时，请稍后再试",
        "DNS lookup failed": "网络解析失败，请检查网络后重试",
        "certificate verification failed": "证书验证失败，请检查电脑时间和网络",
        "TLS failed": "无法建立安全连接，请稍后再试",
    }.get(detail, "连不上服务器，请稍后再试")


def server_error(exc, fallback=None):
    """Keep business messages, never the HTTP reason, a URL or a raw response."""
    try:
        message = json.loads(exc.read() or b"{}").get("error")
    except (OSError, ValueError, AttributeError, HTTPException):
        message = None
    if isinstance(message, str) and message and redact(message) == message:
        return message
    return fallback or f"服务器返回 HTTP {exc.code}"
