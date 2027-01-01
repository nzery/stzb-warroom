"""End-to-end failure handling using only synthetic addresses."""

import io
import json
import socket
import tempfile
import threading
import unittest
from contextlib import redirect_stderr, redirect_stdout
from http.client import IncompleteRead
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError

from stzb_warroom import api, notify, privacy, relay, update


DETAIL = ('Post "https://other.example.test/x?key=private": read tcp '
          '192.0.2.11:55340->[2001:db8::1234]:443: lookup SECOND.example.test on 192.0.2.12:53')
FORBIDDEN = ("example.test", "192.0.2.", "2001:db8", "private")


class OutputTests(unittest.TestCase):
    def assert_clean(self, text):
        for part in FORBIDDEN:
            self.assertNotIn(part, str(text).lower())

    def test_diagnostic_formats(self):
        for text in (DETAIL, "TLS: certificate for *.EXAMPLE.TEST, not Third.example.test.",
                     "网络故障（other.example.test:8443）", "::ffff:192.0.2.11", "2001:db8::1111",
                     "wss://node.example.test:443/connect", "vless://private@relay.example.test:443"):
            self.assert_clean(privacy.redact(text))
        self.assertEqual(privacy.redact("api%2Eexample%2Etest"), "[hidden]")
        useful = "18:10:05.112 1.40.20 HTTP 403 dumpcap.exe icudtl.dat"
        self.assertEqual(privacy.redact(useful), useful)

    def test_page_masks_service_addresses_without_changing_web_links(self):
        site = "https://stzb.nzery.dev/page?lang=zh"
        text = "网站 " + site + " 见 https://example.test/help 18:03:00 1.40.20"
        self.assertEqual(privacy.page_content(text), text)
        private_host = "other" + ".nzery.dev"
        original = {"items": [text, f'https://{private_host}/path?key=secret', "[2001:db8::2]:443", "192.0.2.1"]}
        result = privacy.page_content(original)
        self.assertEqual(result["items"][0], text)
        for part in ("secret", "2001:db8", "192.0.2.1", private_host):
            self.assertNotIn(part, str(result))
        self.assertIn(private_host, str(original))
        self.assertNotIn("other", privacy.page_content(private_host.replace(".", "%2e")))
        self.assertEqual(privacy.page_content("STZB.NZERY.DEV"), "STZB.NZERY.DEV")
        chat_link = "https://stzb.nzery.dev/chat#k=wck_" + "a" * 43
        self.assertEqual(privacy.page_content({"ok": True, "link": chat_link}), {"ok": True, "link": chat_link})
        # User-configured private LAN renderer URLs stay intact in local UI JSON,
        # while logs/messages containing private IPs or public URLs remain redacted.
        for lan_url in ("http://192.168.1.10:18080", "http://10.0.0.2:18080/view", "http://127.0.0.1:8080/view"):
            self.assertEqual(privacy.page_content({"view_url": lan_url}), {"view_url": lan_url})
            self.assertNotIn("18080", privacy.redact(lan_url))
        for hidden_url in ("http://192.168.1.10:18080/other", "http://1.2.3.4:18080/view",
                           "连不上 http://192.168.1.10:18080/view", "http://192.0.2.1:18080/view"):
            self.assertIn("[hidden]", privacy.page_content(hidden_url))

    def test_business_message_or_status_only(self):
        for msg, expected in ((DETAIL, "服务暂时不可用，请稍后再试"), ("请稍后再试", "请稍后再试")):
            with HTTPError("local", 503, DETAIL, {}, io.BytesIO(json.dumps({"error": msg}).encode())) as exc:
                self.assertEqual(privacy.server_error(exc), expected)

    def test_escaped_addresses_in_notices_prompts_and_diagnostics(self):
        name = "sample-endpoint" + ".nzery.dev"
        for addr in (name, "192.0.2.13"):
            for sep in (".", "%2E", "%252e", "．", "。", "[.]", "&#46;", r"\u002e"):
                value = "连接失败 " + addr.upper().replace(".", sep) + ":443"
                with self.subTest(sep=sep), redirect_stderr(io.StringIO()) as messages:
                    notify.ask_terminal(value, None)
                    for shown in (messages.getvalue(), notify.render({"title": value}, False),
                                  privacy.page_content(value), privacy.redact(value)):
                        self.assertIn("[hidden]", shown)
                        self.assertNotIn("sample-endpoint", shown.lower())
                        self.assertNotIn("192", shown)
        for text in ("运行正常。游戏连接 0。", "https://stzb.nzery.dev/help?q=%66oo", "99.9%  12:03:55"):
            self.assertEqual(privacy.page_content(text), text)

    def test_errors_do_not_echo_credentials_or_raw_exceptions(self):
        for value in ("sta_" + "x" * 43, "stj_" + "y" * 22):
            self.assertNotIn(value, privacy.redact("连接失败 " + value))
            with HTTPError("local", 401, DETAIL, {}, io.BytesIO(json.dumps({"error": "认证失败 " + value}).encode())) as exc:
                self.assertEqual(privacy.server_error(exc), "账号验证未通过，请在“账号”页查看状态")
        with HTTPError("local", 426, DETAIL, {}, io.BytesIO(b'{"error":"upgrade required"}')) as exc:
            self.assertIn("检查更新", privacy.server_error(exc))
        self.assertEqual(privacy.redact("sta_…1234"), "sta_…1234")
        # Header and URL/fragment credentials must also be redacted.
        leaked = ("AUTHORIZATION: Bearer secret_hdr_val Proxy-Authorization: Basic dXNlcjpwYXNz "
                  "Cookie: stzb_key=cookie_secret_123 /live#k=frag_key_1&o=frag_o_2&s=frag_s_3 "
                  "https://example.test/x?TOKEN=qtok_999")
        cleaned = privacy.redact(leaked)
        for secret in ("secret_hdr_val", "dXNlcjpwYXNz", "cookie_secret_123",
                       "frag_key_1", "frag_o_2", "frag_s_3", "qtok_999"):
            self.assertNotIn(secret, cleaned)

    def test_incomplete_replies_offer_a_retry_for_join_and_update(self):
        with patch.object(api, "_find_transport_binary", return_value=None):
            server = api.Server("https://main.example.test")
        server.opener.open = Mock(side_effect=IncompleteRead(DETAIL.encode()))
        for call in (lambda: server.join(None), lambda: update.latest(server.opener.open)):
            with self.assertRaisesRegex(ValueError, "重试") as caught:
                call()
            self.assert_clean(caught.exception)

    def test_unknown_helper_errors_are_never_displayed(self):
        with self.assertRaisesRegex(ConnectionError, "^connection failed$"):
            api._raise_transport_error(HTTPError("local", 502, DETAIL, {"X-Transport-Error": DETAIL},
                                                 io.BytesIO(DETAIL.encode())))
        for kind, expected_net, expected_hint in (
            ("cert_untrusted", "certificate untrusted", "杀毒软件"),
            ("cert_time", "certificate time invalid", "校准系统时间"),
        ):
            with self.assertRaises(api.ssl.SSLCertVerificationError) as caught:
                api._raise_transport_error(HTTPError("local", 502, DETAIL, {"X-Transport-Error": kind},
                                                     io.BytesIO(DETAIL.encode())))
            self.assertEqual(privacy.network_error(caught.exception), expected_net)
            msg = privacy.connection_message(caught.exception)
            self.assertIn(expected_hint, msg)
            self.assert_clean(msg)

    def test_join_and_updates_accessing_network_directly(self):
        with patch.object(api, "_find_transport_binary", return_value=None):
            server = api.Server("https://main.example.test")
        server.opener.open = Mock(side_effect=URLError(socket.gaierror(1, DETAIL)))
        for call in (lambda: server.join(None), lambda: update.latest(server.opener.open)):
            with self.assertRaises(ValueError) as caught:
                call()
            self.assert_clean(caught.exception)

    def test_both_new_and_old_update_failures(self):
        with tempfile.TemporaryDirectory() as directory:
            place = Path(directory)
            key = "a" * 64
            update.mark_transport_failed(key, DETAIL, place)
            self.assert_clean((place / "failed.json").read_text(encoding="utf-8"))
            (place / "failed.json").write_text(json.dumps({"sha256": key, "error": DETAIL}), encoding="utf-8")
            self.assert_clean(update.transport_failed(place))
            self.assertEqual(update.transport_failed(place)["sha256"], key)

    def test_notification_and_relay_console(self):
        with tempfile.TemporaryDirectory() as directory:
            stop = threading.Event()
            stream = notify.Follower(None, "fake", Path(directory) / "cursor", warn=Mock())
            stream.follow_once = Mock(side_effect=TimeoutError(DETAIL))
            stop.wait = lambda delay: stop.set()
            stream.follow(stop)
            self.assert_clean(stream.warn.call_args)
            self.assertIn("timed out", stream.problem)
        exit_ = relay.Exit("https://relay.example.test", ["fake"])
        with redirect_stdout(io.StringIO()) as out:
            exit_.console_log(event="relay_unreachable", relay=exit_.origin, host="192.0.2.11", error=DETAIL)
        self.assert_clean(out.getvalue())
