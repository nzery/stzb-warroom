"""The window: its state and actions (app.py) and the page server (webui.py)."""

import io
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock
from http.client import HTTPConnection
from pathlib import Path
from urllib.error import HTTPError

from stzb_warroom import app as appmod, chat, vault, webui, winsys
from stzb_warroom.app import App
from stzb_warroom.runner import lock

GOOD, BAD, NEW, TAKEN = "sta_" + "a" * 43, "sta_" + "b" * 43, "sta_" + "c" * 43, "sta_" + "d" * 43
ROLE = {"id": 7, "label": "甲 · 某盟 · 服务器 1"}
INVITE = "stj_" + "i" * 22


class Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class Offline:
    def open(self, *args, **kwargs):
        raise OSError("offline")


class FakeServer:
    origin = "https://example.test"
    opener = Offline()

    def __init__(self):
        self.calls = []
        self.prefs = {}  # token -> its notice settings on the server

    def json(self, path, token, body=None, timeout=45):
        if token == BAD:
            raise HTTPError(path, 401, "unauthorized", {}, io.BytesIO(b"{}"))
        if path == "/v1/client/notice-prefs":
            self.calls.append(("POST" if body is not None else "GET", path, token, body))
            values = self.prefs.setdefault(token, {"mode": "passive", "skip_spartan": True})
            if body is not None:
                if body["values"].get("mode") not in ("passive", "active"):
                    raise HTTPError(path, 400, "bad", {}, io.BytesIO('{"error": "提醒方式 的取值不对"}'.encode()))
                values.update(body["values"])
            return {"note": "说明", "groups": [{"title": "敌情", "items": []}], "values": dict(values)}
        if path.startswith("/v1/client/personal/"):
            self.calls.append(("GET", path, token, None))
            if token == NEW:
                raise HTTPError(path, 403, "forbidden", {}, io.BytesIO(b'{"error": "account not bound to token"}'))
            if path.endswith("/export") or path.endswith("/export?kind=attendance"):
                return {"filename": "率土战局-敌对玩家-风/云.xlsx", "xlsx": "UEsFBg==", "players": 3}
            return {"note": "说明", "filters": [], "cards": [{"title": "曹操队"}], "empty": None, "page": None}
        if token == NEW:
            return {"name": "n", "approved": False, "role": None, "bark": {"bound": False}, "features": {"notices": True}}
        if token == TAKEN:
            return {"name": "n", "approved": True, "role": None, "bark": {"bound": False}, "features": {"notices": True},
                    "problem": {"title": "角色 7 已被另一个 Token 绑定", "text": "角色 7 已被同域的另一个 Token 绑定"}}
        return {"name": "n", "approved": True, "role": ROLE, "bark": {"bound": False}, "features": {"notices": True}}

    def join(self, code, tokens=()):
        self.calls.append(("JOIN", code, list(tokens)))
        if code is None:
            return {"token": NEW, "text": "已加入「率土战局」"}
        if code != INVITE:
            raise ValueError("邀请码无效")
        return {"token": NEW, "text": "已加入「某盟」"}

    def open(self, path, token, body=None, timeout=45, method=None):
        self.calls.append((method, path, body))
        if path.startswith("/v1/client/phone"):
            if token == NEW:
                return Response(json.dumps({"problem": "还没审核通过", "nodes": [], "relays": []}).encode())
            key = "k2" if path.endswith("/reset") else "k1"
            return Response(json.dumps({"problem": None, "nodes": [{"name": "率土战局-主节点", "link": f"vless://{key}@r"}],
                                        "relays": ["https://r.example"]}).encode())
        if body == {"address": "bad"}:
            raise HTTPError(path, 400, "bad", {}, io.BytesIO('{"error": "推送没有送达"}'.encode()))
        return Response(json.dumps({"bound": method != "DELETE", "address": "https://api.day.app/ABCD…"}).encode())


def plain_vault(case):
    """A vault that 'encrypts' by reversing, as if on Windows."""
    for name, value in (("AVAILABLE", True), ("protect", lambda data: data[::-1]),
                        ("unprotect", lambda data: data[::-1])):
        patcher = unittest.mock.patch.object(vault, name, value)
        patcher.start()
        case.addCleanup(patcher.stop)


class AppTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.server = FakeServer()

    def app(self, saved="", env=""):
        """An App whose window already holds the tokens `saved`, with ST_CLIENT_TOKEN set to `env`."""
        plain_vault(self)
        if saved:
            vault.save(self.folder / "tokens.bin", saved)
        with unittest.mock.patch.dict("os.environ", {"ST_CLIENT_TOKEN": env}):
            app = App(self.server, self.folder, opener=lambda *a, **k: Response('{"tag_name": "v9.0.0", "html_url": "u", "body": "本次更新……"}'.encode()))
        app.find_dumpcap = lambda: (None, ["nowhere"])  # never capture in tests
        app.find_pktmon = lambda: None
        return app

    def test_only_the_players_tokens_are_kept_and_nothing_is_saved_unasked(self):
        plain_vault(self)
        first = self.app(env=BAD)  # ST_CLIENT_TOKEN is not the window's
        self.assertEqual(first.tokens, [])
        self.assertEqual(list(self.folder.iterdir()), [])
        first.add_token(GOOD)
        again = self.app(env=BAD)
        self.assertEqual(again.tokens, [GOOD])
        self.assertNotIn(GOOD.encode(), (self.folder / "tokens.bin").read_bytes())

    def test_adding_a_token_keeps_those_saved_since_this_program_started(self):
        other = "sta_" + "b" * 43
        app = self.app()
        vault.save(self.folder / "tokens.bin", other)  # another program, from before the window lock
        app.add_token(GOOD)
        self.assertEqual(self.app().tokens, [other, GOOD])

    def test_notifications_wait_for_an_approved_role(self):
        app = self.app(saved=GOOD)
        ready = app.notify_ready(GOOD)
        self.assertFalse(ready())  # not checked yet
        self.assertFalse(app.notices_enabled())  # fail-closed before online verification
        for value, expected in (({"state": "pending", "approved": False, "features": {"notices": True}}, False),
                                ({"state": "no_role", "approved": True, "role": None, "features": {"notices": True}}, False),
                                ({"state": "offline", "error": "HTTP 502"}, False),  # offline without verified permission
                                ({"state": "ok", "approved": True, "role": {"id": 1}, "features": {"notices": True}}, True),
                                ({"state": "offline", "error": "HTTP 502", "features": {"notices": True}}, True)):  # previously verified
            with self.subTest(value=value):
                app.accounts[GOOD] = value
                self.assertEqual(ready(), expected)

    def test_the_roles_to_follow_are_those_the_server_lists(self):
        from stzb_warroom import notify
        app = self.app(saved=GOOD)
        self.assertIs(app.notify_roles(GOOD), notify.UNKNOWN)  # not checked yet
        for value, expected in (({"state": "ok", "approved": True, "role": {"id": 7}, "features": {"notices": True}}, None),  # an older server
                                ({"state": "ok", "role": {"id": 9}, "features": {"notices": True},
                                  "roles": [{"id": 9, "name": "甲（二服）"},
                                            {"id": 7, "name": "甲（一服）"}]}, [9, 7]),
                                ({"state": "pending", "approved": False, "roles": [], "features": {"notices": True}}, []),
                                ({"state": "offline", "roles": [{"id": 9}]}, []),  # unverified offline stays closed
                                ({"state": "offline", "roles": [{"id": 9}], "features": {"notices": True}}, [9])):  # the last answer stands
            with self.subTest(value=value):
                app.accounts[GOOD] = value
                self.assertEqual(app.notify_roles(GOOD), expected)

    def test_tokens_are_checked_before_they_are_kept(self):
        app = self.app()
        for text in ("", "hello", "sta_short"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                app.add_token(text)
        app.add_token(f" {GOOD} , {NEW} ")
        self.assertEqual(app.tokens, [GOOD, NEW])

    def test_pasting_an_existing_account_does_not_restart_capture(self):
        app = self.app(saved=GOOD)
        with unittest.mock.patch.object(app, "restart") as restart:
            self.assertEqual(app.add_token(GOOD), {"existing": True})
            restart.assert_not_called()
            app.add_token(f"{GOOD} {NEW}")
            restart.assert_called_once_with(keep_capture=True)
        self.assertEqual(app.tokens, [GOOD, NEW])

    def test_missing_status_is_not_a_login_or_permission_diagnosis(self):
        app = self.app(saved=GOOD)
        app.check_accounts()
        for value in [None, {}, {"approved": "false"}, [], TimeoutError("private")]:
            with self.subTest(value=value):
                with unittest.mock.patch.object(self.server, "json", side_effect=[value, OSError()]):
                    app.check_accounts()
                result = app.snapshot()["tokens"][0]
                self.assertEqual(result["state"], "offline")
                self.assertEqual(result["role"], ROLE)
                self.assertNotIn("private", result["error"])
                self.assertIn("重试" if not isinstance(value, TimeoutError) else "超时", result["error"])
                self.assertFalse(result["removable"])
        app.check_accounts()
        self.assertEqual(app.snapshot()["tokens"][0]["state"], "ok")

    def test_an_invitation_code_is_traded_for_a_token(self):
        app = self.app()
        self.assertEqual(app.add_token(f" {INVITE} "), {"joined": "已加入「某盟」"})
        self.assertEqual(app.tokens, [NEW])
        with self.assertRaisesRegex(ValueError, "邀请码无效"):
            app.add_token("stj_" + "x" * 22)
        self.assertEqual(app.tokens, [NEW])
        self.assertIn(("JOIN", "stj_" + "x" * 22, [NEW]), app.server.calls)  # what it holds goes along

    def test_words_copied_around_a_code_or_token_are_left_out(self):
        app = self.app()
        self.assertEqual(app.add_token(f"邀请码：{INVITE}。"), {"joined": "已加入「某盟」"})
        app.add_token(f"Token：{GOOD}\n")
        self.assertEqual(app.tokens, [NEW, GOOD])

    def test_one_click_joins_the_public_domain(self):
        app = self.app()
        self.assertEqual(app.join_public(), {"joined": "已加入「率土战局」"})
        self.assertEqual(app.tokens, [NEW])
        self.assertIn(("JOIN", None, []), app.server.calls)

    def test_the_page_settings_outlive_a_restart(self):
        # 2026-10-14 user: the page's own storage is emptied at each start (another port).
        app = self.app()
        app.set_ui("sound", False)
        app.set_ui("dismissed", ["a"])
        self.assertEqual(self.app().settings["ui"], {"sound": False, "dismissed": ["a"]})
        with self.assertRaises(ValueError):
            app.set_ui("", 1)

    def test_background_default_and_saved_choice(self):
        app = self.app()
        self.assertTrue(app.snapshot()["settings"]["keep_running"])
        app.set_setting("keep_running", False)
        self.assertFalse(self.app().snapshot()["settings"]["keep_running"])
        app.set_setting("keep_running", True)
        self.assertTrue(self.app().snapshot()["settings"]["keep_running"])

    def test_bad_account_index_does_not_remove_another_account(self):
        app = self.app(saved=f"{GOOD},{NEW}")
        for index in (-1, 2):
            with self.subTest(index=index), self.assertRaises(ValueError):
                app.remove_token(index)
        self.assertEqual(app.tokens, [GOOD, NEW])

    def test_only_an_account_the_server_lets_go_can_be_removed(self):
        app = self.app(saved=f"{GOOD},{NEW}")
        app.accounts[GOOD] = {"state": "ok", "removable": False}
        app.accounts[NEW] = {"state": "offline"}  # not known yet: kept
        for index in (0, 1):
            with self.subTest(index=index), self.assertRaises(ValueError):
                app.remove_token(index)
        self.assertEqual([a["removable"] for a in app.snapshot()["tokens"]], [False, False])
        app.accounts[NEW] = {"state": "invalid"}  # the server no longer takes it
        app.remove_token(1)
        app.accounts[GOOD] = {"state": "no_role", "removable": True}
        app.remove_token(0)
        self.assertEqual(app.tokens, [])

    def test_a_new_device_asking_is_shown_once_and_answered(self):
        app = self.app(saved=GOOD)
        confirm = {"title": "有新设备要接手你的账号", "text": "是你本人吗"}
        real = self.server.json
        sent = []

        def json_(path, token, body=None, timeout=45):
            if path == "/v1/client/rejoin":
                sent.append(body)
                return {"done": True, "text": "已拒绝"}
            return dict(real(path, token, body, timeout), confirm=confirm)
        self.server.json = json_
        app.check_accounts()
        app.check_accounts()
        self.assertEqual([b["title"] for b in app.banners], ["有新设备要接手你的账号"])  # once
        self.assertEqual(app.snapshot()["tokens"][0]["confirm"], confirm)
        with self.assertRaises(ValueError):
            app.rejoin_answer(0, "maybe")
        self.assertEqual(app.rejoin_answer(0, "no"), {"text": "已拒绝"})
        self.assertEqual(sent, [{"answer": "no"}])
        self.server.json = real

    def test_another_computer_of_the_account_stops_others_and_itself(self):
        app = self.app(saved=f"{GOOD},{NEW}")
        real = self.server.json
        sent = []

        def json_(path, token, body=None, timeout=45):
            if path == "/v1/client/devices":
                sent.append((token, body))
                return {"computers": [{"id": "own"}]}
            return real(path, token, body, timeout)
        self.server.json = json_
        app.accounts[GOOD] = {"state": "ok", "removable": False, "computer": {"kind": "own"}, "computers": []}
        app.accounts[NEW] = {"state": "ok", "removable": True, "computer": {"kind": "temp"}}
        with self.assertRaises(ValueError):
            app.stop_computer(0, "3")
        self.assertEqual(app.stop_computer(0, 3), {"text": "已停用那台电脑"})
        self.assertEqual(app.accounts[GOOD]["computers"], [{"id": "own"}])
        # At closing an internet cafe's account goes, here and on the server, and queued frames are cleared; the own one stays.
        from stzb_warroom import upload as upload_mod
        q = upload_mod.Queue(app.state_dir / "queue.sqlite")
        q.bind(self.server.origin, [GOOD, NEW])
        q.add("s" * 32, 1, {"k": "v"})
        q.close()
        app.forget_temporary()
        self.assertEqual(app.tokens, [GOOD])
        self.assertEqual(sent, [(GOOD, {"stop": 3}), (NEW, {"stop": "this"})])
        q = upload_mod.Queue(app.state_dir / "queue.sqlite")
        try:
            self.assertEqual(q.pending(), 0)
        finally:
            q.close()
        self.server.json = real

    def test_a_temporary_answer_is_sent_as_it_is(self):
        app = self.app(saved=GOOD)
        real = self.server.json
        sent = []

        def json_(path, token, body=None, timeout=45):
            if path == "/v1/client/rejoin":
                sent.append(body)
                return {"done": True, "text": "已加为临时电脑"}
            return real(path, token, body, timeout)
        self.server.json = json_
        self.assertEqual(app.rejoin_answer(0, "temp"), {"text": "已加为临时电脑"})
        self.assertEqual(sent, [{"answer": "temp"}])
        self.server.json = real

    def test_capture_setup_failure_stops_notification_workers(self):
        app = self.app(saved=GOOD)
        session = app.session = {"stop": threading.Event(), "uploader": None, "tokens": app.tokens}
        with unittest.mock.patch.object(appmod, "run_capture", side_effect=RuntimeError("locked")):
            app._capture(session, "dumpcap")
        self.assertTrue(session["stop"].is_set())
        self.assertIsNone(app.session)
        self.assertEqual(app.capture["state"], "error")

    def test_a_rejected_token_is_looked_at_again_only_when_asked_or_much_later(self):
        app = self.app(saved=f"{GOOD},{BAD}")
        with unittest.mock.patch.object(app.server, "json", wraps=app.server.json) as asked:
            app.check_accounts()
            app.check_accounts()
            self.assertEqual([c.args[1] for c in asked.call_args_list if c.args[0] == "/v1/client/status"].count(BAD), 1)
            app.check_accounts(asked=True)
            app.accounts[BAD]["checked"] -= appmod.INVALID_EVERY
            app.check_accounts()
            self.assertEqual([c.args[1] for c in asked.call_args_list if c.args[0] == "/v1/client/status"].count(BAD), 3)
        self.assertEqual(app.accounts[BAD]["state"], "invalid")

    def test_approved_device_wakes_held_uploads(self):
        app = self.app(saved=GOOD)
        app.accounts[GOOD] = {"state":"pending", "pending":{"refresh_seconds":15}}
        self.assertEqual(app._account_interval(GOOD), 15)
        u = unittest.mock.Mock()
        app.session = {"stop": threading.Event(), "uploader": u}
        app.check_accounts()
        u.approved.set.assert_called_once()
        u.queued.set.assert_called_once()
        self.assertGreater(app._account_interval(GOOD), 15)

    def test_tap_stream_is_scoped_ephemeral_and_not_an_upload_or_notice(self):
        from stzb_warroom.notify import Follower
        app = self.app(saved=GOOD)
        app.check_accounts()
        session = app.session = {"stop": threading.Event(), "uploader": None}
        tap = {"role": 7, "tap": "再次查看 北门要塞 (301,402)，暂无新敌情", "tap_at": 123, "tapped": "5"}
        def receive(token, data):
            app.on_activity(session, data, token)
        for token, data in [(BAD, tap), (GOOD, dict(tap, role=42)), (GOOD, dict(tap, tap_at=None))]:
            receive(token, data)
            self.assertNotIn("tap", app._account(GOOD))
        path = self.folder / "tap-cursor.json"
        path.write_text('{"after":12,"epoch":"demo"}')
        follower = Follower(self.server, GOOD, path, role=7, on_tap=receive, show=app.notice_for(GOOD))
        payload = ''.join('event: tap\ndata: ' + json.dumps(d) + '\n\n' for d in
                          (tap, dict(tap, role=8, tap_at=124), dict(tap, tap="旧回执", tap_at=122)))
        with unittest.mock.patch.object(self.server, "open", return_value=io.BytesIO(payload.encode())):
            follower.follow_once(session["stop"])
        state = app._account(GOOD)
        self.assertEqual(state["tap"]["text"], tap["tap"])
        self.assertEqual(state["tap"]["place"], "5")
        self.assertNotIn("uploaded_game", state)
        self.assertNotIn(GOOD, app.progress)
        self.assertFalse(app.notices or app.banners)
        self.assertEqual(path.read_text(), '{"after":12,"epoch":"demo"}')
        received = session["taps"][GOOD]
        app.on_activity(session, tap)
        self.assertEqual(session["taps"][GOOD], received)
        self.assertTrue(app._account(GOOD)["uploaded_game"])
        app.set_local_notify(0, False)
        receive(GOOD, dict(tap, tap_at=125))
        app.set_local_notify(0, True)
        self.assertNotIn("tap", app._account(GOOD))
        session["stop"].set()
        receive(GOOD, tap)
        self.assertNotIn("tap", app._account(GOOD))

    def test_activity_is_scoped_and_receipts_exclude_muted_expired_and_hidden(self):
        app = self.app(saved=GOOD)
        app.check_accounts()
        session = app.session = {"stop": threading.Event(), "uploader": None}
        app.on_activity(session, {"role": 99, "tap": "别的账号"})
        self.assertNotIn("tap", app._account(GOOD))
        app.on_activity(session, {"role": 7, "tap": "暂无新结果"})
        app.on_stream(session, GOOD, 7, False)
        self.assertFalse(app._account(GOOD)["stream"])
        self.assertEqual(app._account(GOOD)["tap"]["text"], "暂无新结果")
        self.assertFalse(app.notices or app.banners)
        app.on_stream(session, GOOD, 7, True)
        app.on_notice({"category":"incoming", "expires": time.time()-5}, token=GOOD)
        app.on_notice({"category":"garrison", "hidden":True}, token=GOOD)
        app.on_notice({"category":"sync"}, token=GOOD)
        with unittest.mock.patch.object(app, "local_notify_enabled", return_value=False):
            app.on_notice({"category":"garrison"}, token=GOOD)
            self.assertNotIn("tap", app._account(GOOD))
        self.assertEqual(app.progress[GOOD], [1,0])
        app.on_notice({"category":"garrison"}, token=GOOD)
        paths = []
        original = self.server.json
        def reply(path, *args, **kwargs):
            paths.append(path)
            return dict(original(path,*args,**kwargs), progress_ok=True)
        with unittest.mock.patch.object(self.server, "json", side_effect=reply):
            app.check_accounts()
            app.check_accounts()
        self.assertEqual([p for p in paths if "progress" in p], ["/v1/client/status?progress=both"])
        self.assertTrue(app._account(GOOD)["stream"])
        app.session = None
        self.assertNotIn("tap", app._account(GOOD))

    def test_accounts_show_what_the_server_says_and_never_a_whole_token(self):
        app = self.app(saved=f"{GOOD},{BAD},{NEW},{TAKEN}")
        app.check_accounts()
        app.on_notice({"title": "t", "level": "alarm", "role": 7})
        snapshot = app.snapshot()
        self.assertEqual([a["state"] for a in snapshot["tokens"]], ["ok", "invalid", "pending", "problem"])
        self.assertIn("另一个 Token", snapshot["tokens"][3]["problem"]["text"])
        self.assertEqual(snapshot["tokens"][0]["role"], ROLE)
        self.assertEqual(snapshot["tokens"][1]["token"], "sta_…bbbb")
        self.assertEqual(snapshot["notices"][0]["title"], "t")
        self.assertEqual(app.snapshot(notices_after=snapshot["notices"][0]["seq"])["notices"], [])
        # notices leave once past the time the server gave them
        app.on_notice({"title": "过期", "level": "info", "expires": time.time() - 1})
        app.on_notice({"title": "将过期", "level": "info", "expires": time.time() + 600})
        self.assertEqual([n["title"] for n in app.snapshot()["notices"]], ["t", "将过期"])
        app.notices[-1]["expires"] = time.time() - 1
        self.assertEqual([n["title"] for n in app.snapshot()["notices"]], ["t"])
        app.log(f"请求 {self.server.origin}/v1/test 失败（example.test）")
        text = json.dumps(snapshot) + app.diagnostics()
        for token in (GOOD, BAD, NEW, TAKEN):
            self.assertNotIn(token, text)
        self.assertNotIn("example.test", text)
        self.assertNotIn("server", snapshot)
        self.assertNotIn("state_dir", snapshot["settings"])

    def test_a_new_launch_numbers_notices_past_the_last_one(self):
        # 2026-10-16 user: after the program restarted no notice showed. The page keeps "cleared up
        # to" (and its last number while it stays open) across launches; counting from 0 again put
        # every new notice below it.
        app = self.app()
        app.on_notice({"title": "旧", "level": "info"})
        cleared = app.snapshot()["notices"][-1]["seq"]
        time.sleep(0.05)  # a launch takes far longer than a millisecond for each line the last one numbered
        again = self.app()
        again.on_notice({"title": "新", "level": "info"})
        self.assertEqual([n["title"] for n in again.snapshot(notices_after=cleared)["notices"]], ["新"])

    def test_a_hint_goes_when_the_server_drops_it(self):
        app = self.app(saved=GOOD)
        show = app.prompt_for(GOOD)
        show("[上报] 角色 7 已被另一个 Token 绑定", None)
        self.assertEqual(len(app.snapshot()["hints"]), 1)
        show(None, None)
        self.assertEqual(app.snapshot()["hints"], [])

    def test_relogin_upload_and_poll_responses_cannot_undo_newer_state(self):
        app = self.app(saved=GOOD)
        session = app.session = {"stop": threading.Event(), "tokens": [GOOD]}
        def update(owner, n, *messages):
            app.on_relogin(session, [{"owner": owner, "revision": n, "short": "需重登" if messages else "",
                                      "messages": list(messages)}])
        update("a", 5, "甲需重登")
        update("b", 3, "乙需重登")
        update("a", 4)
        self.assertEqual(app.snapshot()["relogin"]["messages"], ["甲需重登", "乙需重登"])
        update("a", 6)
        update("a", 5, "甲需重登")
        self.assertEqual(app.snapshot()["relogin"], {"short": "需重登", "messages": ["乙需重登"]})
        update("b", 7)
        self.assertEqual(app.snapshot()["relogin"], {"short": "", "messages": []})
        app.session = None
        update("a", 8, "过期连接")
        self.assertFalse(app.snapshot()["relogin"]["messages"])

    def test_notice_settings_are_the_same_for_every_account(self):
        app = self.app(saved=f"{GOOD},{NEW},{BAD}")
        app.check_accounts()
        prefs = app.snapshot()["notice_prefs"]
        self.assertEqual((prefs["note"], prefs["values"]), ("说明", {"mode": "passive", "skip_spartan": True}))
        self.assertIsNone(prefs["error"])  # the invalid token is not asked
        self.assertEqual(app.set_notice_pref("skip_spartan", False), {"mode": "passive", "skip_spartan": False})
        self.assertEqual(self.server.prefs[GOOD], self.server.prefs[NEW])
        self.assertNotIn(BAD, self.server.prefs)
        with self.assertRaisesRegex(ValueError, "取值不对"):
            app.set_notice_pref("mode", "sometimes")
        with self.assertRaisesRegex(ValueError, "没有这个设置"):
            app.set_notice_pref("nonsense", True)
        posts = lambda: [c[2] for c in self.server.calls if c[0] == "POST" and c[1] == "/v1/client/notice-prefs"]
        # a token added here is given this computer's choice, once
        again = self.app()
        again.add_token(THIRD := "sta_" + "e" * 43)
        again.check_accounts()
        self.assertFalse(self.server.prefs[THIRD]["skip_spartan"])
        self.assertEqual(posts()[-1], THIRD)
        sent = len(posts())
        again.check_accounts()
        self.assertEqual(len(posts()), sent)
        # steady-state account checks do not re-fetch prefs until PREFS_EVERY or SSE refresh
        gets_before = len([c for c in self.server.calls if c[0] == "GET" and c[1] == "/v1/client/notice-prefs"])
        again.check_accounts()
        self.assertEqual(len([c for c in self.server.calls if c[0] == "GET" and c[1] == "/v1/client/notice-prefs"]),
                         gets_before)
        # changed elsewhere (another computer with the same token): SSE refresh wakes sync immediately
        for token in (GOOD, NEW, THIRD):
            self.server.prefs[token]["skip_spartan"] = True
        again._on_sse_refresh("prefs")
        again.check_accounts()
        again.check_accounts()
        self.assertEqual(len(posts()), sent)
        self.assertTrue(self.server.prefs[NEW]["skip_spartan"])
        self.assertTrue(again.snapshot()["notice_prefs"]["values"]["skip_spartan"])
        self.assertTrue(self.app().settings["notice_prefs"]["skip_spartan"])  # the choice follows it too
        # a token the save did not reach is given it at the next look, and only it
        real = self.server.json
        self.server.json = lambda path, token, body=None, timeout=45: (
            (_ for _ in ()).throw(OSError("down")) if token == NEW and body else real(path, token, body, timeout))
        result = again.set_notice_pref("mode", "active", report=True)
        self.assertTrue(result["partial"])
        self.assertEqual(result["values"]["mode"], "active")
        self.assertIn("没保存上", again.snapshot()["notice_prefs"]["error"])
        self.server.json = real
        sent = len(posts())
        later = self.app()  # even after a restart
        later.check_accounts()
        self.assertEqual(posts()[sent:], [NEW])
        self.assertEqual(self.server.prefs[NEW]["mode"], "active")
        self.assertNotIn(NEW, json.dumps(later.settings))

    def test_a_look_under_way_does_not_undo_a_save(self):
        # Codex 2026-10-21: the minute's look and a save ran side by side; a look that read the old
        # settings before the save ended after it, and the page showed (and the next save sent) the
        # old values again. A token added during a look was dropped from those due the choice.
        app = self.app(saved=f"{GOOD},{NEW}")
        app.check_accounts()
        reading, release, real = threading.Event(), threading.Event(), self.server.json

        def slow(path, token, body=None, timeout=45):
            value = real(path, token, body, timeout)
            if body is None and token == GOOD and not release.is_set():
                reading.set()
                release.wait(5)
            return value
        self.server.json = slow
        look = threading.Thread(target=app.sync_notice_prefs)
        look.start()
        self.assertTrue(reading.wait(5))
        app.add_token(THIRD := "sta_" + "e" * 43)
        release.set()
        look.join(5)
        self.assertIn(appmod.tag(THIRD), app._prefs_due())
        reading.clear()
        release.clear()
        look = threading.Thread(target=app.sync_notice_prefs)
        look.start()
        self.assertTrue(reading.wait(5))
        save = threading.Thread(target=app.set_notice_pref, args=("skip_spartan", False))
        save.start()
        time.sleep(0.2)
        release.set()
        look.join(5)
        save.join(5)
        self.server.json = real
        self.assertFalse(app.snapshot()["notice_prefs"]["values"]["skip_spartan"])
        self.assertFalse(app.settings["notice_prefs"]["skip_spartan"])
        self.assertFalse(self.server.prefs[GOOD]["skip_spartan"])

    def test_latest_battle_only_returns_the_requested_time(self):
        app = self.app(saved=f"{GOOD},{NEW}")
        for stamp in ("12-09 23:59:58", None):
            reply = {"latest_battle": {"role": 23, "time": stamp}, "extra": "private"}
            with unittest.mock.patch.object(self.server, "json", return_value=reply) as read:
                self.assertEqual(app.latest_battle(0, 23), {"time": stamp})
                read.assert_called_once_with("/v1/client/status?latest_battle=23", GOOD, timeout=10)
        for role in (True, -1, 0, 2**53, "23", None):
            with self.assertRaises(ValueError):
                app.latest_battle(0, role)
        for item in (None, {}, {"role": 23}, {"role": 24, "time": "12-09 23:59:58"},
                     {"role": 23, "time": "https://private.example.test"}, {"role": 23, "time": []}):
            with unittest.mock.patch.object(self.server, "json", return_value={"latest_battle": item}):
                with self.assertRaisesRegex(ValueError, "暂时读不到最新战报") as caught:
                    app.latest_battle(0, 23)
                self.assertNotIn("private", str(caught.exception))

    def test_the_players_page_is_the_servers(self):
        app = self.app(saved=f"{GOOD},{NEW}")
        page = app.personal(0, "players", {"name": "张三", "page": 2, "x": True, "y": None})
        self.assertEqual(page["cards"], [{"title": "曹操队"}])
        self.assertEqual(self.server.calls[-1][:3],
                         ("GET", "/v1/client/personal/players?name=%E5%BC%A0%E4%B8%89&page=2", GOOD))
        for gone in ("teams", "../other/path"):  # retired or invalid pages are rejected
            with self.assertRaisesRegex(ValueError, "没有这个页面"):
                app.personal(0, gone)
        with self.assertRaisesRegex(ValueError, "还没登录"):
            app.personal(1, "players")
        with self.assertRaisesRegex(ValueError, "没有这个账号"):
            app.personal(5, "players")

    def test_the_players_export_lets_the_user_pick_where_to_save(self):
        app = self.app(saved=GOOD)
        with tempfile.TemporaryDirectory() as home, unittest.mock.patch("pathlib.Path.home", lambda: Path(home)), \
                unittest.mock.patch("stzb_warroom.app.winsys.open_folder") as opened:
            chosen_dir = Path(home) / "MyExports"
            chosen_dir.mkdir()
            picked_path = chosen_dir / "自定义名单"  # missing .xlsx suffix should be appended automatically
            with unittest.mock.patch("stzb_warroom.app.winsys.save_file", return_value=str(picked_path)) as saver:
                first = app.export_players(0)
            self.assertEqual(self.server.calls[-1][:3], ("GET", "/v1/client/personal/export", GOOD))
            self.assertEqual(saver.call_args.args[1], "率土战局-敌对玩家-风_云.xlsx")  # sanitized filename
            self.assertEqual(Path(first["path"]), chosen_dir / "自定义名单.xlsx")
            self.assertEqual(Path(first["path"]).read_bytes(), b"PK\x05\x06")
            self.assertEqual(first["players"], 3)
            self.assertEqual(app.settings.get("export_dir"), str(chosen_dir))
            opened.assert_called_with(chosen_dir)

            # Next export remembers the user's chosen directory and handles cancellation cleanly.
            opened.reset_mock()
            with unittest.mock.patch("stzb_warroom.app.winsys.save_file", return_value=None) as saver:
                cancelled = app.export(0, "attendance")
            self.assertEqual(self.server.calls[-1][:2], ("GET", "/v1/client/personal/export?kind=attendance"))
            self.assertEqual(saver.call_args.kwargs["initial_dir"], chosen_dir)
            self.assertEqual(cancelled, {"cancelled": True})
            opened.assert_not_called()

            # Saved export_dir pointing inside state_dir is ignored so the dialog never opens the data folder.
            app.settings["export_dir"] = str(app.state_dir)
            (Path(home) / "Downloads").mkdir()
            with unittest.mock.patch("stzb_warroom.app.winsys.save_file", side_effect=FileNotFoundError) as saver:
                fallback1 = app.export_players(0)
                fallback2 = app.export_players(0)
            self.assertEqual(saver.call_args.kwargs["initial_dir"], Path(home) / "Downloads")
            self.assertEqual(Path(fallback1["path"]).name, "率土战局-敌对玩家-风_云.xlsx")
            self.assertEqual(Path(fallback2["path"]).name, "率土战局-敌对玩家-风_云 (2).xlsx")

            with self.assertRaisesRegex(ValueError, "不支持"):
                app.export(0, "../x")

    def test_the_phone_page_is_the_servers_and_never_logged(self):
        app = self.app(saved=f"{GOOD},{NEW}")
        page = app.phone(0)
        self.assertEqual(self.server.calls[-1], ("GET", "/v1/client/phone", None))
        self.assertNotIn("r.example", json.dumps(page))
        self.assertNotIn("vless://", json.dumps(page))
        old = page["nodes"][0]["copy"]
        self.assertEqual(app.phone_copy(0, old), "vless://k1@r")
        with self.assertRaises(ValueError):
            app.phone_copy(1, old)
        page = app.phone(0, reset=True)
        self.assertEqual(self.server.calls[-1], ("POST", "/v1/client/phone/reset", {}))
        self.assertEqual(app.phone_copy(0, page["nodes"][0]["copy"]), "vless://k2@r")
        with self.assertRaises(ValueError):
            app.phone_copy(0, old)
        self.assertEqual(app.phone(1)["problem"], "还没审核通过")
        app.phone(0, status=True)  # the connect step's check: what the relays saw, no page
        self.assertEqual(self.server.calls[-1], ("GET", "/v1/client/phone?only=status", None))
        for part in ("guide", "node", "rules", "sub"):  # the page asks for what a step shows
            app.phone(0, part=part)
            self.assertEqual(self.server.calls[-1], ("GET", "/v1/client/phone?only=" + part + ("&pick=1" if part in {"node", "sub"} else ""), None))
        app.phone(0, part="../x")
        self.assertEqual(self.server.calls[-1], ("GET", "/v1/client/phone", None))
        # Android standalone App download URL is wrapped into an opaque copy handle just like other phone links.
        orig_open = self.server.open
        def android_app_open(path, token, body=None, timeout=45, method=None):
            if path == "/v1/client/phone?only=guide":
                self.server.calls.append((method, path, body))
                return Response(json.dumps({
                    "problem": None,
                    "guide": {"iphone": [], "android": []},
                    "android_app": {
                        "name": "示例端",
                        "title": "扫码下载安卓端",
                        "subtitle": "免开电脑",
                        "url": "https://download.example/app",
                        "qr": "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
                        "steps": ["扫码安装"],
                        "note": "提示",
                        "guide_url": "https://stzb.nzery.dev/api-guide",
                    },
                }).encode())
            return orig_open(path, token, body=body, timeout=timeout, method=method)
        self.server.open = android_app_open
        guide_page = app.phone(0, part="guide")
        # Re-reading guide refreshes the android_app handle in true LRU order so later node handles don't evict it.
        app_handle = guide_page["android_app"]["copy"]
        def churn_open(path, token, body=None, timeout=45, method=None):
            if path == "/v1/client/phone?only=guide":
                return android_app_open(path, token, body, timeout, method)
            idx = len(self.server.calls)
            self.server.calls.append((method, path, body))
            return Response(json.dumps({"nodes": [{"link": f"vless://k{idx}@r", "qr": "<svg/>"}]}).encode())
        self.server.open = churn_open
        for i in range(15):
            if i == 10:
                app.phone(0, part="guide")  # refresh handle position
            app.phone(0, part="node")
        self.server.open = orig_open
        self.assertNotIn("download.example", json.dumps(guide_page))
        self.assertEqual(guide_page["android_app"]["title"], "扫码下载安卓端")
        self.assertEqual(app.phone_copy(0, app_handle), "https://download.example/app")
        self.assertNotIn("k1", json.dumps(list(app.logs)) + app.diagnostics())
        with self.assertRaisesRegex(ValueError, "没有这个账号"):
            app.phone(5)

    def test_the_picked_node_refused_says_why(self):
        # Timed nodes, then the page for the fastest: the server refusing that one is a message too.
        app = self.app(saved=GOOD)
        row = {"host": "a.example", "exit": "e" * 64, "phone": "00000000-0000-4000-8000-000000000001"}
        answers = [{"candidates": [row, {"host": "Bad Host"}, "x"]},
                   HTTPError("/v1/client/phone", 409, "conflict", {}, io.BytesIO('{"error": "节点刚换过"}'.encode()))]

        def opened(path, token, body=None, timeout=45, method=None):
            self.server.calls.append((method, path, body))
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return Response(json.dumps(answer).encode())
        self.server.open = opened
        with unittest.mock.patch("stzb_warroom.node_selection.choose", return_value=(0.05, "a.example")) as chose, \
                self.assertRaisesRegex(ValueError, "节点刚换过"):
            app.phone(0, part="node")
        self.assertEqual(chose.call_args[0][0], [row])  # the bad rows left out
        self.assertEqual(self.server.calls[-1][1], "/v1/client/phone?only=node&node=a.example")

    def test_the_phone_game_flowing_with_nothing_captured_shows(self):
        app = self.app(saved=GOOD)
        now = time.monotonic()
        moving = unittest.mock.Mock(origin="https://r.example", state="online", since=1.0, open_pipes=1)
        uploader = unittest.mock.Mock()
        app.session = {"stop": threading.Event(), "tokens": [GOOD], "exits": [moving], "uploader": uploader}
        for heard, flowing, blind in ((now - 300, 300, True), (now, 300, False),  # captured just now
                                      (now - 300, 5, False),  # the game has only just started
                                      (now - 300, 0, False)):  # in the background: nothing to capture
            uploader.heard_at = heard
            moving.moving_for.return_value = flowing
            self.assertEqual(app._phone_status()["blind"], blind)
        app.session = None

    def test_phone_status_with_only_a_node_exit(self):
        app = self.app(saved=GOOD)
        running = unittest.mock.Mock(state="online", since=1.0, open_pipes=2)
        app.session = {"exits": [], "node_exits": {"https://r.example": ([], running)}}
        status = app._phone_status()
        self.assertFalse(status["waiting"])
        self.assertEqual(status["exits"], [{"state": "online", "since": 1.0, "pipes": 2}])
        app.session = None

    def test_a_game_lost_after_the_network_changed_shows(self):
        app = self.app(saved=GOOD)
        self.assertFalse(app.snapshot()["capture"]["lost"])  # not capturing
        uploader = unittest.mock.Mock(uploaded=0, uploaded_at=None, failures=0, unanswered=0)
        uploader.connections.return_value = 0
        uploader.queue.pending.return_value = 0
        app.session = {"stop": threading.Event(), "tokens": [GOOD], "exits": [], "uploader": uploader}
        uploader.heard_at = time.monotonic()
        for lost in (True, False):
            uploader.lost_after_move.return_value = lost
            self.assertEqual(app.snapshot()["capture"]["lost"], lost)
        for failures, unanswered, retrying in [(0, 1, False), (1, 1, True), (2, 0, True), (0, 0, False)]:
            uploader.failures, uploader.unanswered = failures, unanswered
            self.assertEqual(app.snapshot()["capture"]["retrying"], retrying)
        app.session = None

    def test_phone_poll_skips_only_invalid_accounts_and_resumes_on_status(self):
        app = self.app(saved=f"{GOOD},{BAD}")
        app.check_accounts()
        session = app.session = {"tokens": list(app.tokens), "exits": [], "stop": threading.Event()}
        calls, asked, restored = [], threading.Event(), threading.Event()
        def ask(_server, tokens, *_args):
            calls.append(list(tokens))
            (restored if BAD in tokens else asked).set()
            return []
        original = self.server.json
        def recovered(path, token, *args, **kwargs):
            return original(path, GOOD if token == BAD else token, *args, **kwargs)
        for tok in session.get("tokens") or ():
            app.accounts.setdefault(tok, {"state": "ok", "features": {"notices": True}})
        with unittest.mock.patch.object(appmod.relay, "relays_of", side_effect=ask):
            app._start_exits(session)
            try:
                self.assertTrue(asked.wait(2))
                self.assertEqual(calls, [[GOOD]])
                with unittest.mock.patch.object(self.server, "json", side_effect=recovered):
                    app.check_accounts(asked=True)
                self.assertTrue(restored.wait(2))
                self.assertEqual(calls[-1], [GOOD, BAD])
                self.assertEqual(session["tokens"], [GOOD, BAD])
            finally:
                app._stop_exits(session)

    def test_phone_401_pauses_before_status_and_does_not_log_a_network_failure(self):
        app = self.app(saved=BAD)
        app.accounts[BAD] = {"state": "ok", "features": {"notices": True}}
        session = app.session = {"tokens": [BAD], "exits": [], "stop": threading.Event()}
        touched = threading.Event()
        real = app.touch
        def touch():
            if threading.current_thread().name == "relays":
                touched.set()
            real()
        with unittest.mock.patch.object(self.server, "json", wraps=self.server.json) as ask, \
                unittest.mock.patch.object(app, "touch", side_effect=touch):
            app._start_exits(session)
            try:
                self.assertTrue(touched.wait(2))
                for _ in range(3):
                    touched.clear()
                    app._wake_exits()
                    self.assertTrue(touched.wait(2))
                self.assertEqual(ask.call_count, 1)
                self.assertFalse(any("连不上服务器" in row["text"] for row in app.logs))
                self.assertNotIn(BAD, str(app.snapshot()))
            finally:
                app._stop_exits(session)

    def test_delayed_phone_reply_cannot_start_an_exit_after_invalidation(self):
        app = self.app(saved=BAD)
        app.accounts[BAD] = {"state": "ok", "features": {"notices": True}}
        session = app.session = {"tokens": [BAD], "exits": [], "stop": threading.Event()}
        done = threading.Event()
        def slow(*_args):
            app.check_accounts(asked=True)
            return ["https://old.example"]
        def updated():
            if threading.current_thread().name == "relays" and "node_exits" in session:
                done.set()
        with unittest.mock.patch.object(appmod.relay, "relays_of", side_effect=slow), \
                unittest.mock.patch.object(appmod.relay, "start") as start, \
                unittest.mock.patch.object(app, "touch", side_effect=updated):
            app._start_exits(session)
            try:
                self.assertTrue(done.wait(2))
                start.assert_not_called()
            finally:
                app._stop_exits(session)

    def test_the_phone_exit_is_always_on_and_follows_the_capture(self):
        """No switch since 2026-11-07: the exits run with the capture, a saved "off" is not kept."""
        (self.folder / "settings.json").write_text('{"phone_exit": false}', encoding="utf-8")
        app = self.app(saved=GOOD)
        self.assertTrue(app.snapshot()["settings"]["phone_exit"])
        self.assertTrue(app.snapshot()["phone"]["enabled"])
        with self.assertRaises(ValueError):
            app.set_setting("phone_exit", False)

        class FakeExit:
            def __init__(self, origin):
                self.origin, self.state, self.since, self.open_pipes, self.closed = origin, "online", 1.0, 2, False

            def close(self):
                self.closed = True

        made = []

        def start(origins, tokens, log=None):
            made.extend(FakeExit(origin) for origin in origins)
            return list(made)

        session = {"stop": threading.Event(), "tokens": [GOOD], "exits": []}
        app.accounts[GOOD] = {"state": "ok", "features": {"notices": True}}
        with unittest.mock.patch.object(appmod.relay, "relays_of", return_value=["https://r.example"]), \
                unittest.mock.patch.object(appmod.relay, "start", side_effect=start):
            app.session = session
            app._start_exits(session)
            for _ in range(100):
                if session["exits"]:
                    break
                time.sleep(0.01)
            status = app.snapshot()["phone"]
            self.assertEqual(status["exits"], [{"state": "online", "since": 1.0, "pipes": 2}])
            self.assertNotIn("r.example", app.diagnostics())
            app._stop_exits(session)  # the capture stopping
            self.assertTrue(made[0].closed)
            self.assertEqual(session["exits"], [])
        session["stop"].set()

    def test_a_relay_named_later_gets_its_exit(self):
        app = self.app(saved=GOOD)

        class FakeExit:
            def __init__(self, origin):
                self.origin, self.state, self.since, self.open_pipes = origin, "online", 1.0, 0

            def close(self):
                pass

        answers = [["https://a.example"], ["https://a.example"], ["https://b.example", "https://a.example"]]
        session = {"stop": threading.Event(), "tokens": [GOOD], "exits": []}
        app.accounts[GOOD] = {"state": "ok", "features": {"notices": True}}
        with unittest.mock.patch.object(appmod.relay, "relays_of", side_effect=lambda *_: answers.pop(0) if answers
                                        else ["https://b.example", "https://a.example"]), \
                unittest.mock.patch.object(appmod.relay, "start", side_effect=lambda origins, *_a, **_k: [
                    FakeExit(o) for o in origins]), \
                unittest.mock.patch.object(appmod, "RELAYS_REFRESH", 0.01):
            app.session = session
            app._start_exits(session)
            for _ in range(200):
                if len(session["exits"]) == 2:
                    break
                time.sleep(0.01)
            self.assertEqual([e.origin for e in session["exits"]], ["https://a.example", "https://b.example"])
            app._stop_exits(session)
        session["stop"].set()

    def ask_relays_once(self, app, session, relays_of):
        """Run the exits' loop until it has asked once and logged what it logs for that."""
        asked = threading.Event()

        def ask(*args):
            try:
                return relays_of(*args)
            finally:
                asked.set()

        for tok in session.get("tokens") or ():
            app.accounts.setdefault(tok, {"state": "ok", "features": {"notices": True}})
        with unittest.mock.patch.object(appmod.relay, "relays_of", side_effect=ask):
            app.session = session
            app._start_exits(session)
            threads = [t for t in threading.enumerate() if t.name == "relays"]
            self.assertTrue(asked.wait(5))
            for _ in range(200):
                if session["stop"].is_set() or any("手机经本机" in line["text"] for line in app.logs):
                    break
                time.sleep(0.01)
            session["stop"].set()
            for thread in threads:
                thread.join(5)
        return [line["text"] for line in app.logs if "手机经本机" in line["text"]]

    def test_the_exits_tell_no_answer_from_no_routes(self):
        def no_answer(*_):
            raise ConnectionError("timed out")

        app = self.app(saved=GOOD)
        texts = self.ask_relays_once(app, {"stop": threading.Event(), "tokens": [GOOD], "exits": []}, no_answer)
        self.assertEqual(len(texts), 1)
        self.assertIn("连不上服务器（timed out）", texts[0])
        self.assertNotIn("审批", texts[0])

        app = self.app(saved=GOOD)
        texts = self.ask_relays_once(app, {"stop": threading.Event(), "tokens": [GOOD], "exits": []}, lambda *_: [])
        self.assertEqual(len(texts), 1)
        self.assertIn("暂时没有可用的手机线路", texts[0])

    def test_unenrolled_exits_log_nothing_and_mark_enroll_status(self):
        def needs_enroll(_server, _tokens, _wanted=None, _errors=None, state=None):
            if state is not None:
                state["enroll"] = True
            return []

        app = self.app(saved=GOOD)
        app.accounts[GOOD] = {"state": "ok", "features": {"notices": True}}
        session = {"stop": threading.Event(), "tokens": [GOOD], "exits": []}
        asked = threading.Event()

        def ask(*args):
            try:
                return needs_enroll(*args)
            finally:
                asked.set()

        for tok in session.get("tokens") or ():
            app.accounts.setdefault(tok, {"state": "ok", "features": {"notices": True}})
        with unittest.mock.patch.object(appmod.relay, "relays_of", side_effect=ask):
            app.session = session
            app._start_exits(session)
            threads = [t for t in threading.enumerate() if t.name == "relays"]
            self.assertTrue(asked.wait(5))
            for _ in range(200):
                if session.get("phone_enroll"):
                    break
                time.sleep(0.01)
            status = app._phone_status()
            self.assertTrue(status["enroll"])
            self.assertFalse(status["waiting"])
            self.assertIn("手机经本机：开；尚未开通", app.diagnostics())
            session["stop"].set()
            for thread in threads:
                thread.join(5)
        self.assertEqual([line["text"] for line in app.logs if "手机经本机" in line["text"]], [])

    def test_a_stopped_session_says_nothing_of_its_late_answer(self):
        app = self.app(saved=GOOD)
        app.accounts[GOOD] = {"state": "ok", "features": {"notices": True}}
        session = {"stop": threading.Event(), "tokens": [GOOD], "exits": []}

        def stopped_meanwhile(*_):
            session["stop"].set()  # the capture restarted while this one waited for its answer
            return []

        self.assertEqual(self.ask_relays_once(app, session, stopped_meanwhile), [])

    def test_the_exits_say_a_failing_relay_once_in_a_while(self):
        app = self.app()
        # Silent reconnects after an already-logged relay_connected do not spam recent logs.
        app._exit_log(event="relay_connected", relay="https://r.example")
        app._exit_log(event="relay_connected", relay="https://r.example")
        for _ in range(3):
            app._exit_log(event="relay_unreachable", relay="https://r.example", error="x")
        app._exit_log(event="relay_connected", relay="https://r.example")
        app._exit_log(event="game_check", ok=False)
        texts = [line["text"] for line in app.logs]
        self.assertEqual(sum("手机中转：已连接" in t for t in texts), 2)
        self.assertEqual(sum("暂时连不上" in t for t in texts), 1)
        self.assertTrue(any("拦下" in t for t in texts))

    def test_bark_is_bound_through_the_server(self):
        app = self.app(saved=GOOD)
        app.check_accounts()
        self.assertTrue(app.bark_bind(0, "https://api.day.app/KEY/")["bound"])
        self.assertEqual(self.server.calls[-1], ("POST", "/v1/client/bark", {"address": "https://api.day.app/KEY/"}))
        self.assertTrue(app.snapshot()["tokens"][0]["bark"]["bound"])
        with self.assertRaisesRegex(ValueError, "没有送达"):
            app.bark_bind(0, "bad")
        self.assertFalse(app.bark_unbind(0)["bound"])
        self.assertEqual(self.server.calls[-1][:2], ("DELETE", "/v1/client/bark"))
        with self.assertRaises(ValueError):
            app.bark_test(5)
        app.ntfy_bind(0)  # an Android phone: the server makes up its topic
        self.assertEqual(self.server.calls[-1], ("POST", "/v1/client/bark", {"kind": "ntfy"}))

    def test_a_missing_dumpcap_stops_with_a_hint(self):
        app = self.app(saved=GOOD)
        app.start()
        capture = app.snapshot()["capture"]
        self.assertEqual(capture["state"], "error")
        self.assertIn("Wireshark", capture["hint"])

    def test_the_install_button_opens_the_link_the_website_gives(self):
        asked = []

        def site_says(body):
            def opener(request, timeout=None):
                asked.append(request.full_url)
                if body is None:
                    raise OSError("unreachable")
                return io.BytesIO(body)
            return opener

        fallback = "https://site.example/download/Wireshark-x64.exe"
        with unittest.mock.patch("webbrowser.open", return_value=False), \
                unittest.mock.patch.object(winsys, "WINDOWS", False), self.assertRaisesRegex(ValueError, "默认浏览器"):
            webui.open_installer(site_says(None))
        cases = ((b'{"url": "https://2.na.dl.wireshark.org/win64/Wireshark-4.4.exe"}',
                  "https://2.na.dl.wireshark.org/win64/Wireshark-4.4.exe"),
                 (b'{"url": "https://mirror.example/w.exe"}', fallback),
                 (b'{"url": "file:///c:/evil.exe"}', fallback), (b"not json", fallback), (None, fallback))
        with unittest.mock.patch.object(winsys, "WINDOWS", False), unittest.mock.patch("webbrowser.open") as opened:
            with unittest.mock.patch.dict("os.environ", {"ST_SITE": "https://site.example/"}):
                for body, expected in cases:
                    self.assertEqual(webui.open_installer(site_says(body)), "download")
                    opened.assert_called_with(expected)
            self.assertEqual(set(asked), {"https://site.example/download/wireshark.json"})
            with unittest.mock.patch.dict("os.environ", {"ST_SITE": ""}), unittest.mock.patch("stzb_warroom.update.site", return_value=None):
                webui.open_installer(site_says(None))
            opened.assert_called_with("https://www.wireshark.org/download.html")

    def test_diagnostics_go_to_the_administrator_with_a_token_the_server_takes(self):
        app = self.app(saved=BAD + "," + GOOD)
        sent = []
        real = self.server.json

        def answer(path, token, body=None, timeout=45):
            if path != "/v1/client/diagnostics":
                return real(path, token, body, timeout=timeout)
            if token == BAD:
                raise HTTPError(path, 401, "unauthorized", {}, io.BytesIO(b"{}"))
            sent.append(body["text"])
            return {"id": 7}
        self.server.json = answer
        self.assertEqual(app.send_diagnostics(), {"id": 7})
        self.assertIn("率土战局", sent[0])
        for token in (GOOD, BAD):
            self.assertNotIn(token, sent[0])

    def test_diagnostics_that_cannot_be_sent_say_why(self):
        with self.assertRaisesRegex(ValueError, "没有 Token"):
            self.app().send_diagnostics()
        app = self.app(saved=GOOD)
        real = self.server.json

        def refuse(path, token, body=None, timeout=45):
            if path != "/v1/client/diagnostics":
                return real(path, token, body, timeout=timeout)
            raise HTTPError(path, 429, "busy", {}, io.BytesIO('{"error": "刚发过"}'.encode()))
        self.server.json = refuse
        with self.assertRaisesRegex(ValueError, "刚发过"):
            app.send_diagnostics()

    def test_capture_failures_get_the_hint_that_fits(self):
        adapter = "capture failed: capture stopped: dumpcap: Error opening adapter: 找不到网络接口。"
        self.assertIn("VPN", appmod.hint(adapter))
        self.assertIn("VPN", appmod.hint("cannot capture on the network adapter: dumpcap stopped"))
        self.assertIn("Windows 内置抓包", appmod.hint("cannot capture on the network adapter: dumpcap stopped"))
        self.assertNotIn("账号", appmod.hint("pktmon helper exited: 4010"))
        self.assertIn("账号", appmod.hint("every token was rejected (HTTP 401)"))
        self.assertIn("托盘", appmod.hint("another process is using example"))
        self.assertIn("磁盘", appmod.hint("database or disk is full"))

    def test_capture_backend_setting_overrides_auto_choice(self):
        app = self.app()
        app.find_dumpcap = lambda: ("C:\\Wireshark\\dumpcap.exe", [])
        app.find_pktmon = lambda: "C:\\Windows\\System32\\pktmon.exe"
        with unittest.mock.patch.object(appmod.winsys, "WINDOWS", True), \
                unittest.mock.patch.object(appmod.winsys, "autostart", lambda: False), \
                unittest.mock.patch.object(appmod.winsys, "npcap_installed", lambda: True):
            self.assertEqual(app.capture_method()[0], "dumpcap")
            app.set_setting("capture_backend", "pktmon")
            self.assertEqual(app.capture_method()[0], "pktmon")
            self.assertEqual(app.snapshot()["settings"]["capture_backend"], "pktmon")
            app.set_setting("capture_backend", "dumpcap")
            self.assertEqual(app.capture_method()[0], "dumpcap")
            app.set_setting("capture_backend", "auto")
            self.assertEqual(app.capture_method()[0], "dumpcap")
        with unittest.mock.patch.object(appmod.winsys, "WINDOWS", False):
            with self.assertRaises(ValueError):
                app.set_setting("capture_backend", "pktmon")
        self.assertIn("重新安装", appmod.hint("dumpcap stopped: The NPF driver isn't running."))
        self.assertIn("能上网", appmod.hint("no adapter found for local address 10.0.0.1; pass --interface"))
        self.assertIn("Npcap", appmod.hint("dumpcap did not start capturing: "))

    def test_manual_repair_after_failed_start(self):
        app = self.app()
        release = {"version": appmod.__version__, "transport": {"exe_sha256": "a" * 64}}
        self.server.transport_binary = lambda: None
        self.server.use_transport = unittest.mock.Mock(side_effect=[ValueError("offline"), True])
        patch = unittest.mock.patch.object
        with patch(appmod.updates, "latest", return_value=release), patch(appmod.updates, "newer", return_value=False), \
                patch(appmod.updates, "transport_required", return_value=True), \
                patch(appmod.updates, "install_transport", return_value="component") as install, \
                patch(appmod.updates, "mark_transport_failed"), patch(appmod.updates, "clear_transport_failed"):
            app._outdated()
            self.assertIn("修复失败", app.check_update(manual=True)["repair"])
            app.check_update()
            self.assertEqual(install.call_count, 1)
            self.assertIn("已修复", app.check_update(manual=True)["repair"])
            self.assertIsNone(app.outdated_at)
            self.assertEqual(install.call_count, 2)

    def test_newer_releases_are_noticed(self):
        app = self.app()
        with unittest.mock.patch.object(appmod.updates, "site", lambda: None):
            self.assertEqual(app.check_update(), {"latest": "9.0.0", "newer": True})
        self.assertEqual(app.snapshot()["update"], {"version": "9.0.0", "url": "u", "code_only": False,
                                                    "state": "available", "error": None, "notes": "本次更新……"})
        self.assertIsNone(app.snapshot()["updated"])  # still the old version
        # the first start of that version says what it brought
        with unittest.mock.patch.object(appmod, "__version__", "9.0.0"):
            first = self.app()
            self.assertEqual(first.snapshot()["updated"], {"version": "9.0.0", "notes": "本次更新……"})
            self.assertEqual(first.snapshot()["updated"], {"version": "9.0.0", "notes": "本次更新……"})  # that run
            self.assertIsNone(self.app().snapshot()["updated"])  # once (2026-10-14 user): not at the next start
        with unittest.mock.patch.object(appmod, "__version__", "9.0.1"):
            self.assertIsNone(self.app().snapshot()["updated"])
        # updated by a version that kept nothing: the newest release's notes, once it is this version
        (self.folder / "settings.json").unlink()
        with unittest.mock.patch.object(appmod, "__version__", "9.0.0"), \
                unittest.mock.patch.object(appmod.updates, "__version__", "9.0.0"), \
                unittest.mock.patch.object(appmod.updates, "site", lambda: None):
            fresh = self.app()
            self.assertIsNone(fresh.snapshot()["updated"])
            self.assertEqual(fresh.check_update(), {"latest": "9.0.0", "newer": False})
            self.assertEqual(fresh.snapshot()["updated"], {"version": "9.0.0", "notes": "本次更新……"})
        with self.assertRaisesRegex(ValueError, "还没有下载好"):
            app.restart_for_update()
        self.assertFalse(app.relaunch)


    def test_a_refused_version_restarts_into_the_downloaded_update(self):
        app = self.app()
        self.assertIs(self.server.outdated.__func__, App._outdated)
        checks = []
        app.check_update = lambda: checks.append(True)
        # A computer started a minute ago looks at once too (monotonic counts from the start: CI's runners).
        unittest.mock.patch.object(appmod.time, "monotonic", lambda: 60.0).start()
        self.addCleanup(unittest.mock.patch.stopall)
        app._outdated()
        app._outdated()  # told once
        self.assertEqual(sum("正在检查更新和网络组件" in line["text"] for line in app.logs), 1)
        self.assertTrue(app.poke.is_set())
        # nothing downloaded yet: the release is looked for at once, then not again for a while
        self.assertFalse(app._update_outdated())
        self.assertFalse(app._update_outdated())
        self.assertEqual(checks, [True])
        app.update = {"version": "9.0.0", "state": "downloading"}
        app.outdated_checked = None
        self.assertFalse(app._update_outdated())
        self.assertEqual(checks, [True])  # the download is under way
        app.update = {"version": "9.0.0", "state": "available"}  # a full package: the player downloads it
        self.assertFalse(app._update_outdated())
        self.assertFalse(app.relaunch)
        app.update = {"version": "9.0.0", "state": "ready"}
        app.load_failed = "9.0.0"  # the launcher could not start it: restarting would only run this again
        app.outdated_checked = time.monotonic()
        self.assertFalse(app._update_outdated())
        self.assertFalse(app.relaunch)
        app.load_failed = None
        self.assertTrue(app._update_outdated())
        self.assertTrue(app.relaunch)
        self.assertTrue(app.quit.wait(10))

    def test_unverified_update_avoids_full_package_prompt_and_recovers(self):
        app = self.app()
        unverified_rel = {"version": "9.0.0", "runtime": None, "url": "https://github.com/nzery/stzb-warroom/releases/tag/v9.0.0",
                          "app": None, "notes": "GitHub 原始说明"}
        verified_rel = {"version": "9.0.0", "runtime": "r1", "url": "https://site.test/full.zip",
                        "app": {"url": "https://site.test/app.zip", "sha256": "a" * 64, "size": 10}, "notes": "说明"}
        diff_runtime_rel = {"version": "9.0.0", "runtime": "r2", "url": "https://site.test/full.zip",
                            "app": {"url": "https://site.test/app.zip", "sha256": "a" * 64, "size": 10}, "notes": "说明"}
        with unittest.mock.patch.object(appmod.updates, "packaged", lambda: {"runtime": "r1"}), \
                unittest.mock.patch.object(sys, "frozen", True, create=True), \
                unittest.mock.patch.object(appmod.updates, "installed", lambda _r: False):
            # 1. Site unreachable + GitHub fallback missing release.json -> unverified (not available)
            with unittest.mock.patch.object(appmod.updates, "latest", lambda _o: unverified_rel):
                self.assertEqual(app.check_update(), {"latest": "9.0.0", "newer": True})
            self.assertEqual(app.snapshot()["update"]["state"], "unverified")
            self.assertFalse(app.snapshot()["update"]["code_only"])
            self.assertFalse(app._auto_restart_update())
            # 2. Outdated check still retries when state is unverified
            checks = []
            orig_check = app.check_update
            app.check_update = lambda: checks.append(True)
            app.outdated_checked = None
            self.assertFalse(app._update_outdated())
            self.assertEqual(checks, [True])
            app.check_update = orig_check
            # 3. Network recovers with same runtime -> transitions from unverified to downloading & spawns install
            started = threading.Event()
            def fake_download(rel):
                started.set()
            with unittest.mock.patch.object(appmod.updates, "latest", lambda _o: verified_rel), \
                    unittest.mock.patch.object(app, "_download_update", fake_download):
                app.check_update()
            self.assertEqual(app.snapshot()["update"]["state"], "downloading")
            self.assertTrue(started.wait(5))
            # 4. Silent ready update must NOT be downgraded or un-silenced by a flaky unverified check (policy=None)
            app.update = None
            with unittest.mock.patch.object(appmod.updates, "latest", lambda _o: verified_rel), \
                    unittest.mock.patch.object(appmod.updates, "installed", lambda _r: True), \
                    unittest.mock.patch.object(app, "_fetch_update_notes", lambda _v: {"silent": True, "notes": ""}):
                app.check_update()
            self.assertEqual(app.update["state"], "ready")
            self.assertTrue(app.update["silent"])
            self.assertEqual(app.settings["update_notes"], {"version": "9.0.0", "notes": "", "silent": True, "shown": True})
            with unittest.mock.patch.object(appmod.updates, "latest", lambda _o: unverified_rel), \
                    unittest.mock.patch.object(app, "_fetch_update_notes", lambda _v: None):
                app.check_update()
            self.assertEqual(app.update["state"], "ready")
            self.assertTrue(app.update["silent"])
            self.assertEqual(app.update["notes"], "")
            self.assertEqual(app.settings["update_notes"], {"version": "9.0.0", "notes": "", "silent": True, "shown": True})
            # 5. Different runtime (r2 != r1) transitions unverified -> available, and flaky check keeps available
            app.update = {"version": "9.0.0", "url": "u", "code_only": False, "state": "unverified",
                          "error": None, "notes": "", "silent": False}
            with unittest.mock.patch.object(appmod.updates, "latest", lambda _o: diff_runtime_rel):
                app.check_update()
            self.assertEqual(app.snapshot()["update"]["state"], "available")
            with unittest.mock.patch.object(appmod.updates, "latest", lambda _o: unverified_rel):
                app.check_update()
            self.assertEqual(app.snapshot()["update"]["state"], "available")
            # 6. If this version already failed to launch (load_failed), still prompt full package ("available")
            app.update = None
            app.load_failed = "9.0.0"
            with unittest.mock.patch.object(appmod.updates, "latest", lambda _o: unverified_rel):
                app.check_update()
            self.assertEqual(app.snapshot()["update"]["state"], "available")

    def test_downloaded_update_auto_restarts_in_tray_and_counts_down_when_window_open(self):
        now = [1000.0]
        unittest.mock.patch.object(appmod.time, "monotonic", lambda: now[0]).start()
        unittest.mock.patch.object(appmod.time, "time", lambda: now[0] + 1700000000.0).start()
        self.addCleanup(unittest.mock.patch.stopall)

        # In tray (no window open): restarts immediately
        app = self.app(saved=GOOD)
        app.window_open = lambda: False
        app.capture["backend"] = "dumpcap"
        app.update = {"version": "9.0.0", "state": "ready"}
        self.assertTrue(app._auto_restart_update())
        self.assertTrue(app.relaunch)
        self.assertTrue(app.quit.wait(10))

        # Non-admin PktMon capture: skipped so unattended computers do not stall on a UAC prompt
        app_uac = self.app(saved=GOOD)
        app_uac.window_open = lambda: False
        app_uac.capture["backend"] = "pktmon"
        app_uac.update = {"version": "9.0.0", "state": "ready"}
        with unittest.mock.patch.object(appmod.winpktmon, "is_admin", lambda: False):
            self.assertFalse(app_uac._auto_restart_update())
            self.assertFalse(app_uac.relaunch)
            self.assertNotIn("auto_restart_at", app_uac.snapshot()["update"])
        with unittest.mock.patch.object(appmod.winpktmon, "is_admin", lambda: True):
            self.assertTrue(app_uac._auto_restart_update())
            self.assertTrue(app_uac.relaunch)
            self.assertTrue(app_uac.quit.wait(10))

        # Window open: starts countdown, can be deferred, and resumes for a newer version
        opened = [True]
        app_win = self.app(saved=GOOD)
        app_win.window_open = lambda: opened[0]
        app_win.capture["backend"] = "dumpcap"
        app_win.update = {"version": "9.0.0", "state": "ready"}
        self.assertFalse(app_win._auto_restart_update())
        self.assertFalse(app_win.relaunch)
        self.assertIsNotNone(app_win.snapshot()["update"].get("auto_restart_at"))

        now[0] += appmod.AUTO_RESTART_DELAY - 1
        self.assertFalse(app_win._auto_restart_update())
        self.assertFalse(app_win.relaunch)

        # Deferring cancels the countdown for this version even if the window later closes
        self.assertEqual(app_win.defer_update(), {"deferred": "9.0.0"})
        self.assertNotIn("auto_restart_at", app_win.snapshot()["update"])
        now[0] += appmod.AUTO_RESTART_DELAY + 10
        opened[0] = False
        self.assertFalse(app_win._auto_restart_update())
        self.assertFalse(app_win.relaunch)

        # A newer version starts counting down again and restarts once the deadline passes
        opened[0] = True
        app_win.update = {"version": "9.0.1", "state": "ready"}
        self.assertFalse(app_win._auto_restart_update())
        self.assertIsNotNone(app_win.snapshot()["update"].get("auto_restart_at"))
        now[0] += appmod.AUTO_RESTART_DELAY
        self.assertTrue(app_win._auto_restart_update())
        self.assertTrue(app_win.relaunch)
        self.assertTrue(app_win.quit.wait(10))

    def test_window_closing_during_countdown_restarts_immediately(self):
        now = [2000.0]
        unittest.mock.patch.object(appmod.time, "monotonic", lambda: now[0]).start()
        self.addCleanup(unittest.mock.patch.stopall)
        opened = [True]
        app = self.app(saved=GOOD)
        app.window_open = lambda: opened[0]
        app.capture["backend"] = "dumpcap"
        app.update = {"version": "9.0.0", "state": "ready"}
        self.assertFalse(app._auto_restart_update())
        self.assertIsNotNone(app.auto_restart_deadline)
        opened[0] = False
        self.assertTrue(app._auto_restart_update())
        self.assertTrue(app.relaunch)
        self.assertTrue(app.quit.wait(10))

    def test_server_update_notes_override_and_silent_mode(self):
        now = [3000.0]
        unittest.mock.patch.object(appmod.time, "monotonic", lambda: now[0]).start()
        self.addCleanup(unittest.mock.patch.stopall)

        # 1. Server returns custom notes -> overrides public release notes
        app = self.app(saved=GOOD)
        self.server.json = unittest.mock.Mock(return_value={
            "version": "9.0.0", "configured": True, "silent": False, "notes": "专属更新说明",
        })
        with unittest.mock.patch.object(appmod.updates, "site", lambda: None):
            self.assertEqual(app.check_update(), {"latest": "9.0.0", "newer": True})
        self.assertEqual(app.snapshot()["update"]["notes"], "专属更新说明")
        with unittest.mock.patch.object(appmod, "__version__", "9.0.0"):
            self.assertEqual(self.app().snapshot()["updated"], {"version": "9.0.0", "notes": "专属更新说明"})

        # 2. Server marks release silent -> hidden from UI & window countdown, but restarts in tray
        #    and does not pop updated banner after restart
        (self.folder / "settings.json").unlink(missing_ok=True)
        app_s = self.app(saved=GOOD)
        opened = [True]
        app_s.window_open = lambda: opened[0]
        app_s.capture["backend"] = "dumpcap"
        self.server.json = unittest.mock.Mock(return_value={
            "version": "9.0.0", "configured": True, "silent": True, "notes": "",
        })
        with unittest.mock.patch.object(appmod.updates, "site", lambda: None), \
                unittest.mock.patch.object(appmod.updates, "code_only", lambda _r: True), \
                unittest.mock.patch.object(appmod.updates, "installed", lambda _r: True):
            self.assertEqual(app_s.check_update(manual=True), {"latest": appmod.__version__, "newer": False})
        self.assertIsNone(app_s.snapshot()["update"])
        # Open window: no countdown and no forced restart
        self.assertFalse(app_s._auto_restart_update())
        self.assertIsNone(app_s.auto_restart_deadline)
        self.assertFalse(app_s.relaunch)
        # Closing window (tray): restarts silently into downloaded code
        opened[0] = False
        self.assertTrue(app_s._auto_restart_update())
        self.assertTrue(app_s.relaunch)
        self.assertTrue(app_s.quit.wait(10))
        # After restarting into 9.0.0: no "updated" banner even if check_update runs again
        with unittest.mock.patch.object(appmod, "__version__", "9.0.0"), \
                unittest.mock.patch.object(appmod.updates, "__version__", "9.0.0"), \
                unittest.mock.patch.object(appmod.updates, "site", lambda: None):
            after = self.app(saved=GOOD)
            self.assertIsNone(after.snapshot()["updated"])
            after.check_update()
            self.assertIsNone(after.snapshot()["updated"])

        # 3. Round-trip: silent full package becomes visible immediately when 426 outdated is triggered,
        #    or when server later flips to non-silent notes
        (self.folder / "settings.json").unlink(missing_ok=True)
        app_f = self.app(saved=GOOD)
        self.server.json = unittest.mock.Mock(return_value={
            "version": "9.0.0", "configured": True, "silent": True, "notes": "",
        })
        with unittest.mock.patch.object(appmod.updates, "site", lambda: None):
            app_f.check_update()
        self.assertIsNone(app_f.snapshot()["update"])
        app_f.outdated_at = 3000.0
        self.assertEqual(app_f.snapshot()["update"]["version"], "9.0.0")
        app_f.outdated_at = None
        self.server.json = unittest.mock.Mock(return_value={
            "version": "9.0.0", "configured": True, "silent": False, "notes": "新解锁功能更新",
        })
        with unittest.mock.patch.object(appmod.updates, "site", lambda: None):
            self.assertEqual(app_f.check_update(), {"latest": "9.0.0", "newer": True})
        self.assertEqual(app_f.snapshot()["update"]["notes"], "新解锁功能更新")
        # Updating notes before restart refreshes stored update_notes; downgrading back to silent hides update
        self.server.json = unittest.mock.Mock(return_value={
            "version": "9.0.0", "configured": True, "silent": False, "notes": "热改后说明",
        })
        with unittest.mock.patch.object(appmod.updates, "site", lambda: None):
            app_f.check_update()
        self.assertEqual(app_f.settings["update_notes"]["notes"], "热改后说明")
        self.server.json = unittest.mock.Mock(return_value={
            "version": "9.0.0", "configured": True, "silent": True, "notes": "",
        })
        with unittest.mock.patch.object(appmod.updates, "site", lambda: None):
            app_f.check_update()
        self.assertIsNone(app_f.snapshot()["update"])

        # 4. Fallback on server error / unconfigured -> keeps public notes
        (self.folder / "settings.json").unlink(missing_ok=True)
        app_err = self.app(saved=GOOD)
        self.server.json = unittest.mock.Mock(side_effect=OSError("offline"))
        with unittest.mock.patch.object(appmod.updates, "site", lambda: None):
            self.assertEqual(app_err.check_update(), {"latest": "9.0.0", "newer": True})
        self.assertEqual(app_err.snapshot()["update"]["notes"], "本次更新……")

    def test_shutdown_keeps_temporary_accounts_when_relaunching(self):
        app = self.app(saved=GOOD)
        forgotten = []
        app.forget_temporary = lambda: forgotten.append(True)
        app.relaunch = True
        app.shutdown()
        self.assertEqual(forgotten, [])

        app2 = self.app(saved=GOOD)
        app2.forget_temporary = lambda: forgotten.append(True)
        app2.relaunch = False
        app2.shutdown()
        self.assertEqual(forgotten, [True])


class PageServerTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        plain_vault(self)
        vault.save(Path(folder.name) / "tokens.bin", GOOD)
        self.app = App(FakeServer(), folder.name)
        self.window = webui.Window(self.app)
        threading.Thread(target=self.window.serve_forever, daemon=True).start()
        self.addCleanup(self.window.server_close)
        self.addCleanup(self.window.shutdown)
        self.port = self.window.server_address[1]

    def request(self, method, path, headers=None, body=None):
        connection = HTTPConnection("127.0.0.1", self.port, timeout=5)
        connection.request(method, path, body=body, headers={"Host": f"127.0.0.1:{self.port}", **(headers or {})})
        response = connection.getresponse()
        data = response.read()
        connection.close()
        return response.status, dict(response.getheaders()), data

    def cookie(self):
        return {"Cookie": f"{webui.COOKIE}={self.window.key}"}

    def allow_notices(self):
        self.app.accounts[GOOD] = {"state": "ready", "features": {"notices": True}}

    def test_banners_show_what_the_phone_gets_as_the_server_worded_it(self):
        # 2026-11-02 user: the desktop popup did not work, and was to match the phone's.
        app = self.app
        self.allow_notices()
        app.on_notice({"title": "列表用", "level": "warn", "body": "列表正文"})  # the phone does not get this one
        self.assertEqual(app.banners_after(-1), {"on": False, "after": 0, "clock": 0.0, "items": []})
        app.set_ui("desktop", True)
        first = app.banners_after(-1)
        self.assertEqual((first["on"], first["items"]), (True, []))
        app.on_notice({"title": "列表用", "level": "warn", "expires": time.time() + 60,
                       "banner": {"title": "敌人一", "body": "敌人二"}})
        value = app.banners_after(first["after"])
        self.assertEqual([(b["title"], b["body"]) for b in value["items"]], [("敌人一", "敌人二")])
        self.assertEqual(app.banners_after(value["after"])["items"], [])

    def test_the_games_clock_decides_what_expired(self):
        # this computer's clock 100 s behind the game's: a notice to expire 50 s from now by the
        # computer's has already expired by the game's
        app = self.app
        app.on_clock(100.0)
        app.on_notice({"title": "过期", "level": "warn", "expires": time.time() + 50})
        app.on_notice({"title": "还在", "level": "warn", "expires": time.time() + 150})
        self.assertEqual([n["title"] for n in app.snapshot()["notices"]], ["还在"])
        self.assertEqual(app.snapshot()["clock"]["offset"], 100.0)
        self.assertIn("电脑时间比游戏慢了 100 秒", app.snapshot()["logs"][-1]["text"])

    def test_a_banner_arriving_wakes_the_waiting_request(self):
        app = self.app
        self.allow_notices()
        app.set_ui("desktop", True)
        threading.Timer(0.05, app.on_notice, ({"title": "t", "level": "warn", "banner": {"title": "到了"}},)).start()
        began = time.monotonic()
        self.assertEqual(app.banners_after(0, 5)["items"][0]["title"], "到了")
        self.assertLess(time.monotonic() - began, 4)

    def test_a_test_banner_waits_for_the_window_that_is_still_starting(self):
        app = self.app
        self.allow_notices()
        app.set_ui("desktop", True)
        app.on_notice({"title": "旧", "level": "warn", "banner": {"title": "旧"}})
        app.banner_test()
        self.assertEqual([b["title"] for b in app.banners_after(-1)["items"]], ["【测试】桌面弹窗"])

    def test_the_banner_window_is_started_when_wanted_and_not_again(self):
        started = []
        self.allow_notices()
        self.window.banner_opener = lambda: started.append(1)
        self.window.keep_banner()
        self.assertEqual(started, [])  # not turned on
        self.app.set_ui("desktop", True)
        self.window.keep_banner()
        self.window.keep_banner()
        self.assertEqual(started, [1])  # still starting
        self.window.banner_asked()
        with unittest.mock.patch.object(webui, "BANNER_RETRY", -1):
            self.window.keep_banner()
            self.assertEqual(started, [1])  # it is asking
            with unittest.mock.patch.object(webui, "BANNER_QUIET", -1):
                self.window.keep_banner()
                self.assertEqual(started, [1, 1])  # it stopped asking: started again
        self.window.banner_asked(False)  # told off, it closes; turned on again it starts at once
        self.window.keep_banner()
        self.assertEqual(started, [1, 1, 1])

    def test_the_banner_page_needs_the_key_too(self):
        response = self.request("GET", "/banner")
        self.assertEqual(response[0], 403)
        response = self.request("GET", "/api/banners?after=-1")
        self.assertEqual(response[0], 403)

    def test_a_closed_page_is_noticed_and_a_reload_is_not(self):
        with unittest.mock.patch.object(webui, "CLOSED_AFTER", -1):  # no wait (and no clock resolution)
            self.assertFalse(self.window.closed())  # no page yet: nothing to close
            self.assertFalse(self.window.is_open())
            self.window.page_open("a")
            self.assertTrue(self.window.is_open())
            self.window.act("closing", {"page": "a"})  # the page says it is going
            self.window.page_open("b")  # ...and comes back (a reload)
            self.window.page_gone("a")  # the old stream breaks late
            self.assertFalse(self.window.closed())
            self.assertTrue(self.window.is_open())
            self.window.act("closing", {"page": "b"})
            self.assertTrue(self.window.closed())
            self.assertFalse(self.window.is_open())

    def test_defer_update_action_postpones_auto_restart(self):
        self.app.update = {"version": "9.0.0", "state": "ready"}
        self.app.auto_restart_deadline = time.monotonic() + 60
        self.app.auto_restart_at = time.time() + 60
        self.app.auto_restart_version = "9.0.0"
        status, _, body = self.request(
            "POST", "/api/action",
            headers={**self.cookie(), "Origin": f"http://127.0.0.1:{self.port}", "Content-Type": "application/json"},
            body=json.dumps({"action": "defer_update"}).encode(),
        )
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["result"], {"deferred": "9.0.0"})
        self.assertEqual(self.app.update_deferred, "9.0.0")
        self.assertIsNone(self.app.auto_restart_at)

    def test_one_window_at_a_time(self):
        opened, front = [], []
        self.window.opener = lambda: opened.append(1)
        with unittest.mock.patch.object(winsys, "focus_window", lambda title: front.append(title) or True):
            self.assertEqual(self.window.show(), "opened")
            self.assertEqual(self.window.show(), "opening")  # clicked again while the window starts
            self.window.page_open("a")
            self.assertEqual(self.window.show(), "front")
            self.assertEqual(front, [webui.TITLE])
            self.window.act("closing", {"page": "a"})  # closed to the tray
            self.assertEqual(self.window.show(), "opened")
        self.assertEqual(opened, [1, 1])
        with unittest.mock.patch.object(webui, "OPENING", -1):  # the window never came: open again
            self.assertEqual(self.window.show(), "opened")

    def test_a_second_start_asks_the_first_to_show_its_window(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        (Path(folder.name) / "window.json").write_text(json.dumps({"url": self.window.url, "key": self.window.key}))
        shown = []
        self.window.opener = lambda: shown.append("first")
        webui.main(None, folder.name, show=lambda url, profile: shown.append("second"))
        self.assertEqual(shown, ["first"])

    def test_a_load_failure_is_said_in_the_state_and_the_diagnostics(self):
        (self.app.state_dir / "app").mkdir()
        (self.app.state_dir / "app" / "failed.json").write_text(json.dumps({"version": "99.0.0"}))
        app = App(FakeServer(), self.app.state_dir)
        self.assertEqual(app.snapshot()["load_failed"], "99.0.0")
        self.assertIn("更新：新版本 99.0.0 没能启动", app.diagnostics())
        self.assertIsNone(self.app.snapshot()["load_failed"])  # read at the start only

    def marker(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        (Path(folder.name) / "window.json").write_text(json.dumps({"url": self.window.url, "key": self.window.key}))
        return Path(folder.name)

    def test_a_newer_second_start_takes_the_first_ones_place(self):
        # 2026-11-11 user: a player who closed only the window got the old version back after the update.
        folder = self.marker()
        held = lock(folder / "window.lock")  # the first program, still in the tray
        quit_asked = []

        def quit_first():
            quit_asked.append(1)
            (folder / "window.json").unlink()
            held.close()

        self.window.quit = quit_first
        with unittest.mock.patch.object(webui, "__version__", "99.0.0"), \
                unittest.mock.patch.object(webui, "run") as started:
            webui.main(None, folder, show=lambda url, profile: None)
        self.assertEqual(quit_asked, [1])
        started.assert_called_once()
        self.assertTrue(started.call_args.args[4])  # it stays in the tray, as the first one did
        lock(folder / "window.lock").close()  # and let the lock go when it ended

    def test_the_same_or_an_older_version_only_shows_the_first_window(self):
        folder = self.marker()
        held = lock(folder / "window.lock")
        self.addCleanup(held.close)
        quit_asked, opened = [], []
        self.window.quit = lambda: quit_asked.append(1)
        self.window.opener = lambda: opened.append("first")
        for version in ("5.0.0", "4.9.9"):
            with unittest.mock.patch.object(appmod, "__version__", "5.0.0"), \
                    unittest.mock.patch.object(webui, "OPENING", -1), \
                    unittest.mock.patch.object(webui, "__version__", version), \
                    unittest.mock.patch.object(webui, "run", side_effect=AssertionError("started a second program")):
                webui.main(None, folder, show=lambda url, profile: opened.append("second"))
        self.assertEqual((quit_asked, opened), ([], ["first", "first"]))

    def test_a_first_program_that_does_not_quit_keeps_its_place(self):
        folder = self.marker()
        held = lock(folder / "window.lock")
        self.addCleanup(held.close)
        self.window.quit = lambda: None
        opened = []
        self.window.opener = lambda: opened.append("first")
        with unittest.mock.patch.object(webui, "__version__", "99.0.0"), \
                unittest.mock.patch.object(webui, "TAKE_OVER", 0.6), \
                unittest.mock.patch.object(webui, "run", side_effect=AssertionError("started a second program")):
            webui.main(None, folder, show=lambda url, profile: opened.append("second"))
        self.assertEqual(opened, ["first"])

    def held_start(self, **kwargs):
        """webui.main in a folder whose window.lock another program holds -> (folder, what opened).
        The program itself must never start."""
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        held = lock(Path(folder.name) / "window.lock")
        self.addCleanup(held.close)
        shown = []
        with unittest.mock.patch.object(webui, "run", side_effect=AssertionError("started a second program")):
            webui.main(None, folder.name, show=lambda url, profile: shown.append(url), **kwargs)
        return Path(folder.name), shown

    def test_a_second_start_waits_for_the_first_ones_window(self):
        marker = json.dumps({"url": self.window.url, "key": self.window.key})
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        timer = threading.Timer(0.2, (Path(folder.name) / "window.json").write_text, [marker])
        timer.start()
        self.addCleanup(timer.join)
        held = lock(Path(folder.name) / "window.lock")
        self.addCleanup(held.close)
        opened = []
        self.window.opener = lambda: opened.append("first")
        with unittest.mock.patch.object(webui, "run", side_effect=AssertionError("started a second program")):
            webui.main(None, folder.name, show=lambda url, profile: opened.append("second"))
        self.assertEqual(opened, ["first"])

    def test_no_second_program_while_the_first_has_no_window_yet(self):
        with unittest.mock.patch.object(webui, "FIRST_STARTING", 0):
            self.assertEqual(self.held_start()[1], [])
            self.assertEqual(self.held_start(background=True)[1], [])  # started at login: nothing to show

    def test_the_program_holds_the_lock_while_it_runs_and_frees_it(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "window.lock"

        def run(*_args):
            with self.assertRaises(RuntimeError):
                lock(path)

        with unittest.mock.patch.object(webui, "run", side_effect=run) as started:
            webui.main(None, folder.name, show=lambda url, profile: None)
        started.assert_called_once()
        lock(path).close()

    def test_the_page_needs_the_key(self):
        self.assertEqual(self.request("GET", "/")[0], 403)
        self.assertEqual(self.request("GET", "/api/state")[0], 403)
        status, headers, _ = self.request("GET", "/?k=" + self.window.key)
        self.assertEqual(status, 303)
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        self.assertEqual(headers["Location"], "/")
        # the notices' small window stays small after the program moved
        status, headers, _ = self.request("GET", f"/?k={self.window.key}&mini=1")
        self.assertEqual((status, headers["Location"]), (303, "/?mini=1"))
        self.assertEqual(self.request("GET", "/", self.cookie())[0], 200)
        self.assertEqual(self.request("GET", "/?mini=1", self.cookie())[0], 200)
        status, _, data = self.request("GET", "/api/state", self.cookie())
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(data)["tokens"][0]["token"], "sta_…aaaa")
        # the page's settings, kept by the program
        self.assertEqual(self.request("GET", "/api/ui")[0], 403)
        self.app.set_ui("sound", False)
        status, _, data = self.request("GET", "/api/ui", self.cookie())
        self.assertEqual((status, json.loads(data)), (200, {"sound": False}))

    def test_page_files_keep_their_types_whatever_the_computer_says(self):
        # Windows software can map .js to text/plain in the registry; with nosniff
        # the page then never ran and stayed on "正在连接…"
        import mimetypes
        with unittest.mock.patch.object(mimetypes, "guess_type", return_value=("text/plain", None)):
            for name, kind in (("app.js", "text/javascript"), ("app.css", "text/css"), ("window.css", "text/css"),
                               ("icon.ico", "image/x-icon"), ("phone/sr-scan.webp", "image/webp")):
                status, headers, _ = self.request("GET", "/ui/" + name, self.cookie())
                self.assertEqual(status, 200, name)
                self.assertEqual(headers["Content-Type"].split(";")[0], kind)
            status, headers, _ = self.request("GET", "/", self.cookie())
            self.assertEqual(headers["Content-Type"].split(";")[0], "text/html")

    def test_other_hosts_and_sites_are_refused(self):
        self.assertEqual(self.request("GET", "/", {"Host": "evil.test", **self.cookie()})[0], 403)
        action = json.dumps({"action": "refresh_accounts"})
        json_type = {"Content-Type": "application/json"}
        self.assertEqual(self.request("POST", "/api/action", {**self.cookie(), **json_type}, action)[0], 403)
        origin = {"Origin": "https://evil.test"}
        self.assertEqual(self.request("POST", "/api/action", {**self.cookie(), **json_type, **origin}, action)[0], 403)
        origin = {"Origin": f"http://127.0.0.1:{self.port}"}
        self.assertEqual(self.request("POST", "/api/action", {**self.cookie(), **json_type, **origin}, action)[0], 200)
        bad = json.dumps({"action": "rm -rf"})
        status, _, data = self.request("POST", "/api/action", {**self.cookie(), **json_type, **origin}, bad)
        self.assertEqual(status, 400)

    def test_connection_errors_are_safe_in_state_log_diagnostics_and_actions(self):
        raw = 'Get "https://backup.example.test/x?key=private": read tcp 192.0.2.45:443->[2001:db8::1]:1234'
        server = self.app.server
        server.json = server.open = server.health = unittest.mock.Mock(side_effect=TimeoutError(raw))
        self.app.check_accounts(asked=True)
        self.app.log(raw)
        self.app.window_diag = lambda: [raw]
        self.app.prompt_for(GOOD)(raw, None)
        server.transport_status = lambda: {"active": False, "error": raw}
        status, _, data = self.request("GET", "/api/state", self.cookie())
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(data)["tokens"][0]["state"], "offline")
        output = [data.decode(), self.app.diagnostics(reason=raw)]
        headers = {**self.cookie(), "Content-Type": "application/json", "Origin": f"http://127.0.0.1:{self.port}"}
        for exc in (TimeoutError(raw), ValueError(raw), RuntimeError(raw), Exception(raw)):
            with unittest.mock.patch.object(self.window, "act", side_effect=exc):
                status, _, body = self.request("POST", "/api/action", headers, '{"action":"test"}')
                self.assertIn(status, (400, 500))
                output.append(json.loads(body)["error"])
        for call in (lambda: self.app.phone(0, part="guide"), lambda: self.app.bark_test(0),
                     lambda: self.app.latest_battle(0, 23),
                     lambda: self.app.personal(0, "players"), lambda: self.app.export(0),
                     lambda: self.app.send_diagnostics()):
            with self.assertRaises(ValueError) as caught:
                call()
            output.append(str(caught.exception))
        sent = []
        server.json = lambda path, token, body, timeout: sent.append(body["text"]) or {"id": 1}
        self.app.send_diagnostics(reason=raw)
        for result in output + sent:
            for part in ("backup.example.test", "192.0.2.45", "2001:db8", "private"):
                self.assertNotIn(part, result)

    def test_window_latest_battle_action(self):
        reply = {"latest_battle": {"role": 42, "time": "01-02 03:04:05"}}
        with unittest.mock.patch.object(self.app.server, "json", return_value=reply) as read:
            for index in (True, -1, 1, "0"):
                with self.assertRaises(ValueError):
                    self.window.act("latest_battle", {"index": index, "role": 42})
            read.assert_not_called()
            self.assertEqual(self.window.act("latest_battle", {"index": 0, "role": 42}),
                             {"time": "01-02 03:04:05"})

    def test_phone_links_only_on_explicit_copy(self):
        app = self.app
        hidden = "https://phone.example.test"
        app.accounts[GOOD] = {"bark": {"bound": True, "kind": "ntfy", "address": hidden + "/abcd",
                                        "android": {"server": hidden, "topic": "abcd"}}}
        self.assertNotIn(hidden, json.dumps(app.snapshot()))
        self.assertEqual(self.window.act("phone_copy", {"index": 0, "handle": "push"}), hidden)
        page = {"problem": None, "nodes": [{"host": "phone.example.test", "link": hidden + "/1", "qr": "one"}],
                "rules": {"link": hidden + "/2", "qr": "two"}, "android": {"sub": hidden + "/3", "qr": "three"},
                "relays": [hidden]}
        app.server.open = lambda *a, **kw: Response(json.dumps(page).encode())
        shown = self.window.act("phone", {"index": 0})
        self.assertNotIn("phone.example.test", json.dumps(shown))
        for i, item in enumerate((shown["nodes"][0], shown["rules"], shown["android"]), 1):
            self.assertEqual(item["qr"], ("one", "two", "three")[i-1])
            self.assertEqual(self.window.act("phone_copy", {"index": 0, "handle": item["copy"]}), f"{hidden}/{i}")
        with self.assertRaises(ValueError):
            self.window.act("phone_copy", {"index": 0, "handle": {}})

    def test_cached_and_live_chat_pins_and_popups_hide_endpoints(self):
        app = self.app
        self.allow_notices()
        public = "https://stzb.nzery.dev/help"
        raw = 'API.NZERY.DEV:443 192.0.2.6:433 API%252ENZERY%252EDEV 192。0。2。5 连接失败 ' + public
        message = {"id": 1, "name": "甲", "text": raw, "time": 1, "seq": 1}
        (app.state_dir / "chat.jsonl").write_text(json.dumps(message) + "\n", encoding="utf-8")
        app.chat.use(GOOD)
        app.chat._take("hello", {"name": "乙", "conn": "c1", "pinned": raw})
        app.chat._take("msg", dict(message, id=2))
        app.set_ui("desktop", True)
        app.on_notice({"title": raw, "banner": {"title": "通知", "body": raw}})
        headers = {**self.cookie(), "Content-Type": "application/json", "Origin": f"http://127.0.0.1:{self.port}"}
        state = json.loads(self.request("GET", "/api/state", self.cookie())[2])
        banners = json.loads(self.request("GET", "/api/banners?after=0", self.cookie())[2])
        older = json.loads(self.request("POST", "/api/action", headers, '{"action":"chat_older","before":2}')[2])
        self.assertEqual(len(state["chat"]["messages"]), 2)
        for text in (state["chat"]["pinned"], *(m["text"] for m in state["chat"]["messages"]),
                     state["notices"][0]["title"], banners["items"][0]["body"], older["result"][0]["text"]):
            self.assertNotIn("API.NZERY.DEV", text)
            self.assertNotIn("192.0.2.", text)
            self.assertNotIn("%252E", text)
            self.assertNotIn("192。", text)
            self.assertIn(public, text)
        self.assertEqual(app.chat.view()["messages"][0]["text"], raw)

    def test_only_explicit_copy_returns_the_unmodified_link(self):
        original = "https://api.nzery.dev/test?key=sample"
        self.app.server.open = lambda *a, **kw: Response(json.dumps({"rules": {"link": original}}).encode())
        headers = {**self.cookie(), "Content-Type": "application/json", "Origin": f"http://127.0.0.1:{self.port}"}

        def post(action, **kw):
            status, _, data = self.request("POST", "/api/action", headers,
                                           json.dumps(dict(action=action, index=0, **kw)))
            self.assertEqual(status, 200)
            return json.loads(data)["result"]
        rules = post("phone", part="rules")["rules"]
        self.assertNotIn(original, json.dumps(rules))
        self.assertEqual(post("phone_copy", handle=rules["copy"]), original)

    def test_malformed_actions_and_cursors_return_errors(self):
        headers = {**self.cookie(), "Content-Type": "application/json",
                   "Origin": f"http://127.0.0.1:{self.port}"}
        for body in ({"action": []}, {"action": "open_folder"}, {"action": "remove_token"},
                     {"action": "remove_token", "index": -1},
                     {"action": "remove_token", "index": 3},
                     {"action": "remove_token", "index": False}):
            with self.subTest(body=body):
                self.assertEqual(self.request("POST", "/api/action", headers, json.dumps(body))[0], 400)
        self.assertEqual(self.app.tokens, [GOOD])
        self.assertEqual(self.request("GET", "/api/state?n=invalid", self.cookie())[0], 400)
        self.assertEqual(self.request("GET", "/api/state?c=x", self.cookie())[0], 400)
        # the chat's actions: what the page sends is checked, never sent on unchecked
        for body in ({"action": "chat_send"}, {"action": "chat_send", "text": ["x"]},
                     {"action": "chat_send", "text": "好"},  # not connected (no approved account here)
                     {"action": "chat_older", "before": "1"},
                     {"action": "chat_image", "data": "**", "type": "image/png", "w": 1, "h": 1},
                     {"action": "chat_image", "data": ["x"]},
                     {"action": "chat_image", "data": "aGk=", "type": "image/png", "w": 1, "h": 1}):  # not connected
            with self.subTest(body=body):
                self.assertEqual(self.request("POST", "/api/action", headers, json.dumps(body))[0], 400)

    def test_the_chat_in_the_state(self):
        self.app.chat.use("sta_" + "a" * 43)
        for n in range(40):
            self.app.chat._keep({"name": "甲", "text": str(n), "time": n, "mine": False})
        status, _, data = self.request("GET", "/api/state", self.cookie())
        view = json.loads(data)["chat"]
        self.assertEqual((status, len(view["messages"]), view["messages"][-1]["text"]), (200, 30, "39"))
        last = view["messages"][-2]["seq"]
        view = json.loads(self.request("GET", f"/api/state?c={last}", self.cookie())[2])["chat"]
        self.assertEqual([m["text"] for m in view["messages"]], ["39"])

    def test_a_chat_image_is_served_from_the_chat(self):
        name = "d" * 32 + ".webp"
        self.app.chat.image = lambda asked: (b"RIFF....WEBP", "image/webp") if asked == name else None
        status, headers, data = self.request("GET", f"/api/chat-image/{name}", self.cookie())
        self.assertEqual((status, data), (200, b"RIFF....WEBP"))
        self.assertEqual(self.request("GET", "/api/chat-image/" + "e" * 32 + ".png", self.cookie())[0], 404)
        self.assertEqual(self.request("GET", f"/api/chat-image/{name}", {})[0], 403)  # the page's key, as everything

    @unittest.skipUnless(shutil.which("node"), "needs node to run the page's code")
    def test_the_chat_badge_of_a_new_account_ignores_the_old_shared_read_position(self):
        source = (Path(webui.UI) / "app.js").read_text(encoding="utf-8")
        code = source[source.index("const CHAT_KEEP"):source.index("const CHAT_STATES")]
        unread = next(line for line in source.splitlines() if "const unread = S.chat.messages" in line)
        script = """
        const saved = {chatSeen: 300}, schedule = () => {}, closeChatAt = () => {};
        const store = {get: (k, f) => k in saved ? saved[k] : f, set: (k, v) => { saved[k] = v; }};
        const S = {chat: {account: '', messages: [], c: 0, more: false, seen: 0}};
        """ + code + """
        const count = (seqs) => {
          takeChat({account: 'k', oldest: 1, messages: seqs.map((seq) => ({seq, mine: false}))});
          """ + unread + """
          return unread;
        };
        console.log(JSON.stringify([count([1, 2]), count([3]), saved['chatSeen:k']]));
        """
        output = subprocess.run(["node"], input=script, capture_output=True, text=True, encoding="utf-8", check=True).stdout
        self.assertEqual(json.loads(output), [0, 1, 2])  # what it has is read; each new one counts

    def test_the_chat_uses_an_approved_role_first_else_whichever_the_server_lets_chat(self):
        tokens = ["sta_" + c * 43 for c in "abc"]
        with self.app.lock:
            self.app.tokens[:] = tokens
            self.app.accounts.clear()
        self.assertIsNone(self.app.chat_token())  # nothing checked yet
        with self.app.lock:
            self.app.accounts.update({tokens[0]: {"state": "invalid", "chat": True},
                                      tokens[1]: {"state": "pending", "chat": True}, tokens[2]: {"state": "no_role"}})
        self.assertEqual(self.app.chat_token(), tokens[1])  # not bound yet: chats when the server says so
        with self.app.lock:
            self.app.accounts[tokens[2]] = {"state": "ok", "chat": True}
        self.assertEqual(self.app.chat_token(), tokens[2])

    def test_the_player_chooses_the_account_the_chat_uses(self):
        tokens = ["sta_" + c * 43 for c in "abc"]
        with self.app.lock:
            self.app.tokens[:] = tokens
            self.app.accounts.clear()
            self.app.accounts.update({tokens[0]: {"state": "ok"}, tokens[1]: {"state": "ok"}, tokens[2]: {"state": "pending"}})
        self.assertEqual({k: self.app.snapshot()["chat"][k] for k in ("choices", "using")}, {"choices": [0, 1], "using": 0})
        with self.assertRaisesRegex(ValueError, "还不能群聊"):
            self.window.act("chat_use", {"index": 2})
        with self.assertRaisesRegex(ValueError, "没有这个账号"):
            self.window.act("chat_use", {"index": "1"})
        self.window.act("chat_use", {"index": 1})
        self.assertEqual(self.app.chat_token(), tokens[1])
        self.assertEqual(self.app.snapshot()["chat"]["using"], 1)
        self.assertEqual(self.app.chat.key, chat.Chat.key_of(tokens[1]))  # its messages are shown at once
        self.assertNotIn(tokens[1], json.dumps(self.app.settings))  # kept by its tag only
        self.assertEqual(App(FakeServer(), self.app.state_dir).settings["chat_account"], self.app.settings["chat_account"])
        with self.app.lock:  # no longer able to chat: the first approved one again
            self.app.accounts[tokens[1]] = {"state": "invalid"}
        self.assertEqual(self.app.chat_token(), tokens[0])
        with self.app.lock:
            self.app.accounts[tokens[1]] = {"state": "ok"}
        self.assertEqual(self.app.chat_token(), tokens[1])

    def test_chat_token_sticks_to_primary_across_transient_offline(self):
        tokens = ["sta_" + c * 43 for c in "ab"]
        with self.app.lock:
            self.app.tokens[:] = tokens
            self.app.accounts.clear()
            self.app.settings.pop("chat_account", None)
            self.app.accounts.update({
                tokens[0]: {"state": "ok", "chat": True},
                tokens[1]: {"state": "ok", "chat": True},
            })
        # First call pins the approved primary token
        self.assertEqual(self.app.chat_token(), tokens[0])
        # Primary hits transient 502/503 -> offline: must NOT bounce to secondary alt account
        with self.app.lock:
            self.app.accounts[tokens[0]] = {"state": "offline", "chat": True, "error": "HTTP 503"}
        self.assertEqual(self.app.chat_token(), tokens[0])
        with self.app.lock:
            self.app.accounts[tokens[0]] = {"state": "offline", "error": "HTTP 502"}
        self.assertEqual(self.app.chat_token(), tokens[0])
        # Only when primary is truly invalid/revoked does it switch to the secondary account
        with self.app.lock:
            self.app.accounts[tokens[0]] = {"state": "invalid"}
        self.assertEqual(self.app.chat_token(), tokens[1])

    def test_chat_presence_action_forwards_without_error(self):
        sent = []
        self.app.chat.server.json = lambda path, token, body, timeout=8: sent.append((path, body)) or {"ok": True}
        tokens = ["sta_" + "a" * 43]
        with self.app.lock:
            self.app.tokens[:] = tokens
            self.app.accounts[tokens[0]] = {"state": "ok", "chat": True}
        res = self.window.act("chat_presence", {"viewing": True, "read_id": 42})
        self.assertEqual(res, {"ok": True})
        deadline = time.monotonic() + 2
        while not sent and time.monotonic() < deadline:
            time.sleep(0.02)
        self.assertEqual(sent, [("/v1/chat/presence", {"viewing": True, "read_id": 42})])

    def test_the_window_is_electron_from_source_too(self):
        with unittest.mock.patch.dict("os.environ", {"ST_ELECTRON": "/opt/electron/electron"}):
            command = winsys.window_command()
        self.assertEqual(command[0], "/opt/electron/electron")
        self.assertTrue((Path(command[1]) / "main.js").is_file())

    def test_window_stderr_sanitizes_keys_and_tokens(self):
        cleaned = winsys._sanitize_window_line(
            f"failed http://127.0.0.1:1234/?k=secret_key_123&x=1 token {GOOD}"
        )
        self.assertNotIn("127.0.0.1", cleaned)
        self.assertNotIn("?k=", cleaned)
        self.assertNotIn("secret_key_123", cleaned)
        self.assertNotIn(GOOD, cleaned)
        self.assertIn("sta_***", cleaned)

    def test_blank_window_retries_in_safe_mode_and_sends_diagnostics_once(self):
        launches = []
        closed = []
        browser_urls = []
        diag_sent = threading.Event()
        diag_texts = []

        class HungProc:
            def poll(self):
                return None

        def fake_launcher(url, profile, extra_args=(), on_log=None):
            launches.append(tuple(extra_args))
            if on_log and not extra_args:
                on_log("ERROR:gpu_process_host.cc GPU process crashed")
            if extra_args:
                # Safe mode succeeds and connects to /api/events.
                threading.Timer(0.05, self.window.page_open, ("safe-page",)).start()
            return HungProc()

        def fake_send():
            diag_texts.append(self.app.diagnostics())
            diag_sent.set()
            return {"id": 1}

        with unittest.mock.patch.object(webui, "WINDOW_READY_TIMEOUT", 0.15), \
             unittest.mock.patch.object(webui, "WINDOW_POLL_STEP", 0.02), \
             unittest.mock.patch.object(self.app, "send_diagnostics", side_effect=fake_send):
            self.window._open_with_recovery(
                self.app.state_dir / "window",
                launcher=fake_launcher,
                browser=browser_urls.append,
                close_all=lambda wait=False: closed.append(wait),
            )
            self.assertTrue(diag_sent.wait(3))
            self.assertEqual(launches, [(), webui.SAFE_WINDOW_ARGS])
            self.assertEqual(closed, [True])
            self.assertEqual(browser_urls, [])
            self.assertTrue(self.window._safe_window)
            self.assertIn("GPU process crashed", diag_texts[0])
            self.assertIn("兼容模式", diag_texts[0])

            # Subsequent open reuses safe mode directly without waiting for a timeout.
            self.window.page_gone("safe-page")
            self.window._open_with_recovery(
                self.app.state_dir / "window",
                launcher=fake_launcher,
                browser=browser_urls.append,
                close_all=lambda wait=False: closed.append(wait),
            )
            time.sleep(0.1)
            self.assertEqual(launches[-1], webui.SAFE_WINDOW_ARGS)
            self.assertEqual(len(diag_texts), 1)  # sent at most once per run

    def test_crashed_window_falls_back_to_system_browser_and_reports_hex_exit_code(self):
        launches = []
        browser_opened = threading.Event()
        browser_urls = []
        diag_sent = threading.Event()
        diag_texts = []

        class CrashedProc:
            def poll(self):
                return -1073741502  # 0xC0000142 STATUS_DLL_INIT_FAILED

        def fake_launcher(url, profile, extra_args=(), on_log=None):
            launches.append(tuple(extra_args))
            return CrashedProc()

        def fake_browser(url):
            browser_urls.append(url)
            browser_opened.set()

        def fake_send():
            diag_texts.append(self.app.diagnostics())
            diag_sent.set()
            return {"id": 2}

        with unittest.mock.patch.object(webui, "WINDOW_READY_TIMEOUT", 5.0), \
             unittest.mock.patch.object(webui, "WINDOW_POLL_STEP", 0.02), \
             unittest.mock.patch.object(self.app, "send_diagnostics", side_effect=fake_send):
            started = time.monotonic()
            self.window._open_with_recovery(
                self.app.state_dir / "window",
                launcher=fake_launcher,
                browser=fake_browser,
                close_all=lambda wait=False: None,
            )
            # Non-zero crash code triggers immediate fallback without waiting 5 s.
            self.assertTrue(browser_opened.wait(2))
            self.assertLess(time.monotonic() - started, 2.0)
            self.assertTrue(diag_sent.wait(2))
            self.assertEqual(launches, [(), webui.SAFE_WINDOW_ARGS])
            self.assertEqual(browser_urls, [self.window.url])
            self.assertTrue(self.window._browser_fallback)
            self.assertIn("0xC0000142", diag_texts[0])
            self.assertIn("系统默认浏览器", diag_texts[0])

            # Next open goes straight to the browser without retrying Electron.
            self.window._open_with_recovery(
                self.app.state_dir / "window",
                launcher=fake_launcher,
                browser=browser_urls.append,
                close_all=lambda wait=False: None,
            )
            self.assertEqual(len(launches), 2)
            self.assertEqual(len(browser_urls), 2)

    def test_clean_window_env_strips_run_as_node_and_open_window_disables_proxy(self):
        cleaned = winsys._clean_window_env({
            "PATH": "/usr/bin",
            "ELECTRON_RUN_AS_NODE": "1",
            "electron_run_as_node": "1",
            "NODE_OPTIONS": "--inspect",
            "KEEP_ME": "ok",
        })
        self.assertEqual(cleaned, {"PATH": "/usr/bin", "KEEP_ME": "ok"})
        seen = {}

        class DummyProc:
            pid = 12345

            def poll(self):
                return None

        def fake_popen(args, **kwargs):
            seen["args"] = args
            seen["env"] = kwargs.get("env")
            return DummyProc()

        with unittest.mock.patch.dict("os.environ", {"ST_ELECTRON": "/opt/electron/electron", "ELECTRON_RUN_AS_NODE": "1"}), \
             unittest.mock.patch.object(winsys.subprocess, "Popen", side_effect=fake_popen):
            winsys.open_window("http://127.0.0.1:1234/?k=abc", Path("/tmp/prof"))
        self.assertIn("--no-proxy-server", seen["args"])
        self.assertNotIn("ELECTRON_RUN_AS_NODE", seen["env"])

    def test_running_from_temp_and_missing_window_files_detection(self):
        self.assertTrue(winsys.running_from_temp(Path(tempfile.gettempdir()) / "stzb-warroom"))
        self.assertTrue(winsys.running_from_temp(Path("/var/archive/BNZ.6b0ce272177d35f5/stzb-warroom")))
        self.assertTrue(winsys.running_from_temp(Path("/var/archive/Rar$EXa1234/stzb-warroom")))
        self.assertFalse(winsys.running_from_temp(Path("/opt/stzb-warroom")))
        self.assertEqual(winsys.redact_path(r"C:\Users\Alice\Desktop\tool"), r"C:\Users\<user>\Desktop\tool")
        self.assertEqual(winsys.redact_path("/home/alice/work"), "/home/<user>/work")
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            self.assertEqual(len(winsys.window_missing_files(root)), 6)
            win = root / "window"
            app_dir = win / "resources" / "app"
            app_dir.mkdir(parents=True)
            (win / ("stzb-window.exe" if winsys.WINDOWS else "stzb-window")).write_bytes(b"exe")
            self.assertEqual(
                winsys.window_missing_files(root),
                ["icudtl.dat", "resources.pak", "v8_context_snapshot.bin",
                 "resources/app/package.json", "resources/app/main.js"],
            )
            (win / "icudtl.dat").write_bytes(b"icu")
            (win / "resources.pak").write_bytes(b"pak")
            (win / "v8_context_snapshot.bin").write_bytes(b"v8")
            (app_dir / "package.json").write_text("{}", encoding="utf-8")
            self.assertEqual(winsys.window_missing_files(root), ["resources/app/main.js"])
            (app_dir / "main.js").write_text("", encoding="utf-8")
            self.assertEqual(winsys.window_missing_files(root), [])
            info = winsys.window_install_info(root)
            self.assertTrue(info["exists"])
            self.assertFalse(info["has_bootstrap"])
            self.assertEqual(info["missing"], [])
            (app_dir / "bootstrap.js").write_text("", encoding="utf-8")
            self.assertTrue(winsys.window_install_info(root)["has_bootstrap"])

    def test_open_window_with_log_avoids_devnull_and_enables_electron_logging(self):
        seen = {}

        class DummyProc:
            pid = 23456
            stdout = io.BytesIO(b"line one\n")
            stderr = None

            def poll(self):
                return None

        def fake_popen(args, **kwargs):
            seen["args"] = args
            seen["kwargs"] = kwargs
            return DummyProc()

        logged = []
        done = threading.Event()

        def on_log(line):
            logged.append(line)
            done.set()

        with unittest.mock.patch.dict("os.environ", {"ST_ELECTRON": "/opt/electron/electron"}), \
             unittest.mock.patch.object(winsys.subprocess, "Popen", side_effect=fake_popen):
            winsys.open_window("http://127.0.0.1:1234/?k=abc", Path("/tmp/prof"),
                               extra_args=webui.SAFE_WINDOW_ARGS, on_log=on_log)
            self.assertTrue(done.wait(2))
        self.assertEqual(seen["kwargs"].get("stdout"), winsys.subprocess.PIPE)
        self.assertEqual(seen["kwargs"].get("stderr"), winsys.subprocess.STDOUT)
        self.assertEqual(seen["kwargs"]["env"].get("ELECTRON_ENABLE_LOGGING"), "1")
        self.assertEqual(logged, ["line one"])

    def test_safe_window_mode_clears_cache_and_persists_across_restarts(self):
        profile = self.app.state_dir / "window"
        (profile / "Cache").mkdir(parents=True)
        (profile / "Cache" / "data_0").write_bytes(b"corrupt")
        (profile / "GPUCache").mkdir(parents=True)
        (profile / "GPUCache" / "index").write_bytes(b"corrupt")
        keep_file = profile / "notices-window.json"
        keep_file.write_text('{"x": 10}', encoding="utf-8")

        class BadThenGood:
            def __init__(self, code):
                self.code = code

            def poll(self):
                return self.code

        ready = threading.Event()
        launches = []

        def fake_launcher(url, prof, extra_args=(), on_log=None):
            launches.append(tuple(extra_args))
            if extra_args:
                # Safe mode succeeds and connects a page.
                threading.Timer(0.03, self.window.page_open, ("safe-page",)).start()
                threading.Timer(0.06, ready.set).start()
                return BadThenGood(None)
            return BadThenGood(3)

        with unittest.mock.patch.object(webui, "WINDOW_READY_TIMEOUT", 1.0), \
             unittest.mock.patch.object(webui, "WINDOW_POLL_STEP", 0.02), \
             unittest.mock.patch.object(self.app, "send_diagnostics", return_value={"id": 9}):
            self.window._open_with_recovery(
                profile,
                launcher=fake_launcher,
                browser=lambda _url: None,
                close_all=lambda wait=False: None,
            )
            self.assertTrue(ready.wait(2))
            # Wait briefly for watch thread to finish persisting setting.
            deadline = time.monotonic() + 2
            while not self.app.window_safe() and time.monotonic() < deadline:
                time.sleep(0.02)
        self.assertEqual(launches, [(), webui.SAFE_WINDOW_ARGS])
        self.assertFalse((profile / "Cache").exists())
        self.assertFalse((profile / "GPUCache").exists())
        self.assertTrue(keep_file.is_file())
        self.assertTrue(self.app.window_safe())

        # A fresh App + Window reads settings.json and starts directly in safe mode.
        restarted_app = App(self.app.server, self.app.state_dir)
        restarted_win = webui.Window(restarted_app)
        self.addCleanup(restarted_win.server_close)
        self.assertTrue(restarted_win._safe_window)

    def test_window_handle_error_silences_connection_reset(self):
        buf = io.StringIO()
        with unittest.mock.patch.object(sys, "stderr", buf):
            try:
                raise ConnectionResetError(10054, "reset")
            except ConnectionResetError:
                self.window.handle_error(None, ("127.0.0.1", 12345))
        self.assertEqual(buf.getvalue(), "")

    def test_diagnostics_formats_none_pending_as_dash(self):
        with unittest.mock.patch.object(self.app.server.opener, "open", side_effect=OSError("offline")):
            text = self.app.diagnostics()
        self.assertIn("待上传 -", text)
        self.assertNotIn("待上传 None", text)

    def test_start_exits_skips_warning_while_pending_and_rate_limits_repeat_errors(self):
        stop = threading.Event()
        tok = "sta_" + "a" * 43
        self.app.accounts[tok] = {"state": "ok", "features": {"notices": True}}
        session = {"stop": stop, "tokens": [tok], "exits": []}
        self.app.session = session
        calls = []

        def fake_relays_of(server, tokens, scoped, errors, state):
            calls.append(1)
            if len(calls) == 1:
                state["pending"] = True
                return []
            if len(calls) <= 3:
                return []
            stop.set()
            return []

        with unittest.mock.patch.object(appmod, "RELAYS_EVERY", 0.01), \
             unittest.mock.patch.object(appmod.relay, "relays_of", side_effect=fake_relays_of):
            self.app._start_exits(session)
            self.assertTrue(stop.wait(2))
        warns = [entry["text"] for entry in self.app.logs if "暂时没有可用的手机线路" in entry["text"]]
        # Call 1 was pending (no warning); calls 2..3 repeated the same warning and were rate-limited to 1.
        self.assertEqual(len(warns), 1)

    def test_missing_window_files_falls_back_immediately_without_safe_retry(self):
        launches = []
        browser_urls = []
        diag_sent = threading.Event()
        diag_texts = []

        def fake_send():
            diag_texts.append(self.app.diagnostics())
            diag_sent.set()
            return {"id": 3}

        with unittest.mock.patch.object(winsys, "window_missing_files", return_value=["icudtl.dat"]), \
             unittest.mock.patch.object(winsys, "running_from_temp", return_value=False), \
             unittest.mock.patch.object(self.app, "send_diagnostics", side_effect=fake_send):
            self.assertTrue(self.app.snapshot()["settings"]["window_missing"])
            self.window._open_with_recovery(
                self.app.state_dir / "window",
                launcher=lambda *a, **kw: launches.append(a),
                browser=browser_urls.append,
                close_all=lambda wait=False: None,
            )
            self.assertTrue(diag_sent.wait(2))
        self.assertEqual(launches, [])
        self.assertEqual(browser_urls, [self.window.url])
        self.assertTrue(self.window._browser_fallback)
        self.assertIn("icudtl.dat", diag_texts[0])

    def test_missing_window_files_in_temp_dir_skips_auto_diagnostics(self):
        browser_urls = []
        sent = []
        with unittest.mock.patch.object(winsys, "window_missing_files", return_value=["stzb-window.exe"]), \
             unittest.mock.patch.object(winsys, "running_from_temp", return_value=True), \
             unittest.mock.patch.object(self.app, "send_diagnostics", side_effect=lambda **kw: sent.append(kw) or {"id": 4}):
            self.window._open_with_recovery(
                self.app.state_dir / "window",
                launcher=lambda *a, **kw: self.fail("should not launch"),
                browser=browser_urls.append,
                close_all=lambda wait=False: None,
            )
            time.sleep(0.05)
        self.assertEqual(browser_urls, [self.window.url])
        self.assertEqual(sent, [])

    def test_keep_banner_waits_while_main_window_is_cold_starting(self):
        opened = []
        self.allow_notices()
        self.app.settings["ui"] = {"desktop": True}
        self.window.banner_opener = lambda: opened.append(1)
        # Main window is currently launching: banner must not spawn a racing Electron process.
        with self.window.count_lock:
            self.window.opened_at = time.monotonic()
        self.window.keep_banner()
        self.assertEqual(opened, [])
        # Once the main page connects, keep_banner proceeds normally.
        self.window.page_open("main-page")
        self.window.keep_banner()
        self.assertEqual(opened, [1])

    def test_zero_exit_recovery_cleans_stale_windows_without_persisting_safe_mode(self):
        profile = self.app.state_dir / "window"
        profile.mkdir(parents=True, exist_ok=True)
        (profile / "lockfile").write_text("", encoding="utf-8")
        cleaned = []
        diag_sent = threading.Event()
        diag_reasons = []

        class Proc:
            def __init__(self, code):
                self.code = code

            def poll(self):
                return self.code

        def fake_launcher(url, prof, extra_args=(), on_log=None):
            if extra_args:
                threading.Timer(0.03, self.window.page_open, ("recovered",)).start()
                return Proc(None)
            return Proc(0)

        def fake_send(reason=None):
            diag_reasons.append(reason)
            diag_sent.set()
            return {"id": 11}

        with unittest.mock.patch.object(webui, "WINDOW_READY_TIMEOUT", 1.0), \
             unittest.mock.patch.object(webui, "WINDOW_ZERO_EXIT_GRACE", 0.04), \
             unittest.mock.patch.object(webui, "WINDOW_POLL_STEP", 0.02), \
             unittest.mock.patch.object(winsys, "cleanup_stale_windows", side_effect=lambda: cleaned.append(1) or 1), \
             unittest.mock.patch.object(self.app, "send_diagnostics", side_effect=fake_send):
            self.window._open_with_recovery(
                profile,
                launcher=fake_launcher,
                browser=lambda _url: None,
                close_all=lambda wait=False: None,
            )
            self.assertTrue(diag_sent.wait(2))
        self.assertEqual(cleaned, [1])
        self.assertFalse(self.app.window_safe())
        self.assertFalse(self.window._safe_window)
        self.assertTrue(diag_reasons and "退出码 0" in diag_reasons[0])

    def test_window_diagnostics_includes_boot_chrome_logs_and_filters_noise(self):
        profile = self.app.state_dir / "window"
        profile.mkdir(parents=True, exist_ok=True)
        boot_log, chrome_log = winsys.window_diag_paths(profile)
        boot_log.write_text("12:00:00.100 boot pid=99 http://127.0.0.1:9/?k=secret123\n12:00:00.200 single-instance-ok\n", encoding="utf-8")
        chrome_log.write_text(
            "libpng warning: iCCP: known incorrect sRGB profile\n"
            "[1:1:ERROR:gpu.cc:1] failed at C:\\Users\\Bob\\app sta_abcdefghijklmnopqrstuvwxyz\n",
            encoding="utf-8",
        )
        # _drain_window_stderr filters libpng iCCP noise and redacts paths/secrets.
        class FakeProc:
            stdout = io.BytesIO(
                b"libpng warning: iCCP: known incorrect sRGB profile\n"
                b"ERROR C:\\Users\\Bob\\x ?k=topsecret\n"
                b"ERROR C:\\Users\\Bob\\x ?k=topsecret\n"
            )
            stderr = None

        seen = []
        winsys._drain_window_stderr(FakeProc(), seen.append)
        self.assertEqual(seen, [r"ERROR C:\Users\<user>\x ?k=***"])

        self.app.window_diag = self.window.diag_lines
        self.window._record_window_attempt(profile, "普通", time.monotonic() - 1.5, "退出码 1", 1, None)
        text = self.app.diagnostics(reason="自动上报（测试）")
        self.assertIn("触发：自动上报（测试）", text)
        self.assertIn("运行位置：", text)
        self.assertIn("管理员权限：", text)
        self.assertIn("窗口状态：", text)
        self.assertIn("窗口诊断：", text)
        self.assertIn("启动追踪：", text)
        self.assertIn("single-instance-ok", text)
        self.assertIn("内核日志：", text)
        self.assertNotIn("secret123", text)
        self.assertNotIn("Bob", text)
        self.assertNotIn("sta_abcdefghijklmnopqrstuvwxyz", text)
        self.assertNotIn("libpng warning", text)

    def test_dumpcap_failure_without_stderr_reports_timeout_or_exit_code(self):
        from stzb_warroom import capture as capmod

        class SilentTimeoutProc:
            def __init__(self, code=None):
                self._code = code
                self.stdout = io.BytesIO(b"")
                self.stderr = io.BytesIO(b"")

            def poll(self):
                return self._code

            def terminate(self):
                self._code = 0

            def wait(self, timeout=None):
                return self._code

        cap = capmod.Capture(lambda *_: None, interface="eth0", dumpcap="dumpcap")
        with unittest.mock.patch.object(capmod.subprocess, "Popen", return_value=SilentTimeoutProc(code=1)):
            with self.assertRaisesRegex(RuntimeError, r"dumpcap did not start capturing: exit 1"):
                cap._run(timeout=0.1)
        # Simulate timeout while stderr pipe stays open and silent.
        unblock = threading.Event()

        class BlockingPipe:
            def __iter__(self):
                unblock.wait(2)
                return iter(())

            def close(self):
                unblock.set()

        class HungProc(SilentTimeoutProc):
            def __init__(self):
                super().__init__(code=None)
                self.stderr = BlockingPipe()

            def terminate(self):
                self._code = -15
                unblock.set()

        with unittest.mock.patch.object(capmod.subprocess, "Popen", return_value=HungProc()):
            with self.assertRaisesRegex(RuntimeError, r"dumpcap did not start capturing: timed out after 0\.05s"):
                cap._run(timeout=0.05)

    def test_wait_window_ready_extends_on_http_progress_and_reports_zero_exit(self):
        class HungProc:
            def poll(self):
                return None

        with self.window.count_lock:
            self.window._window_attempt += 1
            attempt = self.window._window_attempt
        threading.Timer(0.06, self.window.note_http_progress, ("/ui/app.js",)).start()
        threading.Timer(0.14, self.window.page_open, ("slow-page",)).start()
        with unittest.mock.patch.object(webui, "WINDOW_POLL_STEP", 0.02):
            ok, reason = self.window._wait_window_ready(HungProc(), attempt, 0.1)
        self.assertTrue(ok)
        self.assertIsNone(reason)

        self.window.page_gone("slow-page")
        with self.window.count_lock:
            self.window._window_attempt += 1
            attempt2 = self.window._window_attempt

        class ZeroExitProc:
            def poll(self):
                return 0

        with unittest.mock.patch.object(webui, "WINDOW_POLL_STEP", 0.02), \
             unittest.mock.patch.object(webui, "WINDOW_ZERO_EXIT_GRACE", 0.06):
            ok2, reason2 = self.window._wait_window_ready(ZeroExitProc(), attempt2, 5.0)
        self.assertFalse(ok2)
        self.assertIn("退出码 0", reason2)

        # Exit 0 (single-instance handoff) with active local HTTP progress waits for the live window instead of killing it.
        with self.window.count_lock:
            self.window._window_attempt += 1
            attempt3 = self.window._window_attempt
        threading.Timer(0.02, self.window.note_http_progress, ("/ui/app.js",)).start()
        threading.Timer(0.12, self.window.page_open, ("existing-page",)).start()
        with unittest.mock.patch.object(webui, "WINDOW_POLL_STEP", 0.02), \
             unittest.mock.patch.object(webui, "WINDOW_ZERO_EXIT_GRACE", 0.05), \
             unittest.mock.patch.object(webui, "WINDOW_PROGRESS_GRACE", 0.4):
            ok3, reason3 = self.window._wait_window_ready(ZeroExitProc(), attempt3, 1.0)
        self.assertTrue(ok3)
        self.assertIsNone(reason3)
        self.window.page_gone("existing-page")

    def test_remembered_safe_mode_cold_start_keeps_full_ready_timeout(self):
        observed_timeouts = []
        done = threading.Event()
        self.window._safe_window = True

        class DummyProc:
            def poll(self):
                return None

        def fake_wait(proc, attempt, timeout):
            observed_timeouts.append(timeout)
            done.set()
            return True, None

        with unittest.mock.patch.object(webui, "WINDOW_READY_TIMEOUT", 35), \
             unittest.mock.patch.object(webui, "WINDOW_RETRY_TIMEOUT", 20), \
             unittest.mock.patch.object(winsys, "window_missing_files", return_value=[]), \
             unittest.mock.patch.object(self.window, "_wait_window_ready", side_effect=fake_wait):
            self.window._open_with_recovery(
                self.app.state_dir / "window",
                launcher=lambda *a, **kw: DummyProc(),
                browser=lambda _u: None,
                close_all=lambda wait=False: None,
            )
            self.assertTrue(done.wait(2))
        self.assertEqual(observed_timeouts, [35])

    def test_only_the_ui_folder_is_served(self):
        self.assertEqual(self.request("GET", "/ui/app.css")[0], 200)
        self.assertEqual(self.request("GET", "/ui/classic.css")[0], 200)
        for path in ("/ui/../app.py", "/ui/%2e%2e/app.py", "/ui/missing.js"):
            with self.subTest(path=path):
                self.assertEqual(self.request("GET", path)[0], 404)

    def test_local_notify_toggle_mutes_one_account_without_touching_others(self):
        import hashlib
        tokens = ["sta_" + "a" * 43, "sta_" + "b" * 43]
        with self.app.lock:
            self.app.tokens[:] = tokens
            self.app.accounts.clear()
            self.app.accounts.update({
                tokens[0]: {"state": "ok", "approved": True, "role": {"id": 1, "label": "甲"}, "roles": [{"id": 1}], "features": {"notices": True}},
                tokens[1]: {"state": "ok", "approved": True, "role": {"id": 2, "label": "乙"}, "roles": [{"id": 2}], "features": {"notices": True}},
            })
        self.assertEqual([t["local_notify"] for t in self.app.snapshot()["tokens"]], [True, True])
        # Mute account 1: drops notices immediately, stops SSE roles/ready, keeps account 0 live, never stores raw token.
        self.window.act("set_local_notify", {"index": 1, "enabled": False})
        self.assertEqual([t["local_notify"] for t in self.app.snapshot()["tokens"]], [True, False])
        self.assertNotIn(tokens[1], json.dumps(self.app.settings))
        self.assertFalse(self.app.notify_ready(tokens[1])())
        self.assertEqual(self.app.notify_roles(tokens[1]), [])
        self.assertTrue(self.app.notify_ready(tokens[0])())
        self.assertEqual(self.app.notify_roles(tokens[0]), [1])
        self.app.notice_for(tokens[1])({"title": "盟友的点地", "level": "info"})
        self.app.notice_for(tokens[0])({"title": "我自己的点地", "level": "info"})
        self.assertEqual([n["title"] for n in self.app.notices], ["我自己的点地"])
        # Re-enabling drops stale cursor files for that token so old muted events are not replayed.
        key1 = hashlib.sha256(tokens[1].encode()).hexdigest()[:8]
        cursor = self.app.state_dir / f"notify-{key1}-2.json"
        cursor.write_text('{"epoch":"e","after":1}', encoding="utf-8")
        self.window.act("set_local_notify", {"index": 1, "enabled": True})
        self.assertFalse(cursor.exists())
        self.assertTrue(self.app.notify_ready(tokens[1])())
        self.assertEqual(self.app.notify_roles(tokens[1]), [2])
        self.assertEqual(App(FakeServer(), self.app.state_dir).settings.get("local_notify_off"), None)

    def test_bark_copy_sends_both_tokens_and_updates_target_binding(self):
        tokens = ["sta_" + "a" * 43, "sta_" + "b" * 43]
        with self.app.lock:
            self.app.tokens[:] = tokens
            self.app.accounts.clear()
            self.app.accounts.update({
                tokens[0]: {"state": "ok", "bark": {"bound": True, "kind": "ntfy", "address": "https://ntfy.example/abcd…"}},
                tokens[1]: {"state": "ok", "bark": {"bound": False}},
            })
        seen = []

        class Reply:
            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

            def read(self):
                return json.dumps({"bound": True, "kind": "ntfy", "address": "https://ntfy.example/abcd…"}).encode()

        def fake_open(path, token, body=None, timeout=40, method="GET"):
            seen.append((method, path, token, body))
            return Reply()

        self.app.server.open = fake_open
        result = self.window.act("bark_copy", {"index": 1, "source": 0})
        self.assertEqual(seen, [("POST", "/v1/client/bark", f"{tokens[1]},{tokens[0]}", {"copy": True})])
        self.assertTrue(result["bound"])
        self.assertTrue(self.app.accounts[tokens[1]]["bark"]["bound"])
        with self.assertRaisesRegex(ValueError, "另一个账号"):
            self.window.act("bark_copy", {"index": 0, "source": 0})
        with self.assertRaisesRegex(ValueError, "没有这个账号"):
            self.window.act("bark_copy", {"index": 1, "source": "0"})

    def test_live_coach_open_requires_enabled_account_and_returns_https_url(self):
        tokens = ["sta_" + "a" * 43, "sta_" + "b" * 43]
        with self.app.lock:
            self.app.tokens[:] = tokens
            self.app.accounts.clear()
            self.app.accounts.update({
                tokens[0]: {"state": "ok"},
                tokens[1]: {"state": "ok"},
            })
        with self.assertRaisesRegex(ValueError, "未开通"):
            self.window.act("live_coach_open", {})

        with self.app.lock:
            self.app.accounts[tokens[1]]["live_coach"] = True
        seen = []

        def fake_json(path, token, body=None, timeout=15):
            seen.append((path, token, body))
            if path == "/v1/client/live-coach/info":
                return {"name": "主播A", "friend_name": "主播A（备战区）", "live_window": "19:00 - 22:00", "slots": []}
            if path == "/v1/client/live-coach/window":
                return {"name": "主播A", "live_window": f"{body['live_start']} - {body['live_end']}", "slots": []}
            return {"ok": True, "url": "https://stzb.nzery.dev/live#o=tok_" + "x" * 36, "title": "工作台", "key": "lc:1", "layout": "portrait"}

        self.app.server.json = fake_json
        with self.assertRaisesRegex(ValueError, "未开通"):
            self.window.act("live_coach_open", {"index": 0})
        info = self.window.act("live_coach_info", {"index": 1})
        self.assertEqual(info["name"], "主播A")
        saved = self.window.act("live_coach_window", {"index": 1, "live_start": "18:00", "live_end": "21:00"})
        self.assertEqual(saved["live_window"], "18:00 - 21:00")
        res = self.window.act("live_coach_open", {"index": 1})
        self.assertEqual(seen, [
            ("/v1/client/live-coach/info", tokens[1], None),
            ("/v1/client/live-coach/window", tokens[1], {"live_start": "18:00", "live_end": "21:00"}),
            ("/v1/client/live-coach/open", tokens[1], {}),
        ])
        self.assertTrue(res["url"].startswith("https://stzb.nzery.dev/live#o=tok_"))
        self.assertEqual(res["key"], "lc:1")
        self.assertEqual(res["layout"], "portrait")

    def test_live_coach_mobile_open_and_remote_actions(self):
        tokens = ["sta_" + "m" * 43, "sta_" + "n" * 43]
        self.app.tokens = list(tokens)
        self.app.accounts = {
            tokens[0]: {"state": "ok", "live_coach": False},
            tokens[1]: {"state": "ok", "live_coach": True},
        }
        seen = []

        def fake_json(path, token, body=None, timeout=15):
            seen.append((path, token, body, timeout))
            if path == "/v1/client/live-coach/open":
                return {
                    "ok": True,
                    "url": "https://stzb.nzery.dev/live#o=tok_" + "a" * 36,
                    "mobile_url": "https://stzb.nzery.dev/live?mobile=1&layout=portrait#o=tok_" + "a" * 36,
                    "pair_url": "https://stzb.nzery.dev/live?mobile=1",
                    "pair_code": "482917",
                    "pair_expires_in": 120,
                    "title": "工作台",
                    "key": "lc:official",
                    "layout": "portrait",
                }
            if path.startswith("/v1/client/live-coach/remote") and body is None:
                return {"ok": True, "online": True, "age_sec": 0.5, "mode": "mobile", "rev": 7, "state_seq": 2, "playback": {"connected": True, "layout": "portrait"}}
            if path == "/v1/client/live-coach/remote" and body is not None:
                return {"ok": True, "seq": 3, "online": True}
            if path == "/v1/client/live-coach/queue" and body is not None:
                return {"rev": 8, "waiting_queue": [], "friend_queue": [], "history": [], "history_count": 0}
            raise AssertionError(f"unexpected {path}")

        self.app.server.json = fake_json
        with self.assertRaisesRegex(ValueError, "未开通"):
            self.window.act("live_coach_remote_poll", {"index": 0})
        with self.assertRaisesRegex(ValueError, "未开通"):
            self.window.act("live_coach_queue", {"index": 0, "body": {"action": "set_note", "id": "c1", "note": "a"}})
        with self.assertRaisesRegex(ValueError, "无效的操作指令"):
            self.window.act("live_coach_remote_cmd", {"index": 1, "cmd": "bad"})
        with self.assertRaisesRegex(ValueError, "无效的队列操作"):
            self.window.act("live_coach_queue", {"index": 1, "body": "bad"})
        with self.assertRaisesRegex(ValueError, "没有这个账号"):
            self.window.act("live_coach_remote_poll", {"index": "1"})

        mob = self.window.act("live_coach_open", {"index": 1, "mode": "mobile"})
        self.assertEqual(mob["mode"], "mobile")
        self.assertEqual(mob["pair_code"], "482917")
        self.assertEqual(mob["pair_url"], "https://stzb.nzery.dev/live?mobile=1")
        polled = self.window.act("live_coach_remote_poll", {"index": 1})
        self.assertTrue(polled["online"])
        self.assertEqual(polled["playback"]["layout"], "portrait")
        long_polled = self.window.act("live_coach_remote_poll", {"index": 1, "rev": 7, "state_seq": 2, "wait": 25, "history": False, "online": True})
        self.assertEqual(long_polled["rev"], 7)
        sent = self.window.act("live_coach_remote_cmd", {"index": 1, "cmd": {"type": "next"}})
        self.assertEqual(sent["seq"], 3)
        qres = self.window.act("live_coach_queue", {"index": 1, "body": {"action": "set_note", "id": "c1", "note": "抖音A"}})
        self.assertEqual(qres["rev"], 8)
        self.assertEqual(seen, [
            ("/v1/client/live-coach/open", tokens[1], {"mode": "mobile"}, 15),
            ("/v1/client/live-coach/remote", tokens[1], None, 12),
            ("/v1/client/live-coach/remote?rev=7&state_seq=2&wait=25&history=0&online=1", tokens[1], None, 37),
            ("/v1/client/live-coach/remote", tokens[1], {"cmd": {"type": "next"}}, 10),
            ("/v1/client/live-coach/queue", tokens[1], {"action": "set_note", "id": "c1", "note": "抖音A"}, 15),
        ])

    def test_live_coach_bgm_proxy_and_validation(self):
        tok = "sta_" + "b" * 43
        with self.app.lock:
            self.app.tokens = [tok]
            self.app.accounts[tok] = {"state": "ok", "live_coach": True}
        # Without renderer configured, silently reports unavailable
        self.assertEqual(self.window.act("live_coach_bgm", {"op": "status"}), {"available": False})
        with self.app.lock:
            self.app.settings["live_coach_renderer"] = "http://10.0.0.2:18080"
        calls = []

        def fake_req(base_url, path, body=None, timeout=15):
            calls.append((base_url, path, body))
            if path == "/api/bgm":
                return {"ok": True, "playing": True, "paused": False, "current_title": "测试曲A", "count": 2}
            if path == "/api/bgm/next":
                return {"ok": True, "playing": True, "paused": False, "current_title": "测试曲B", "count": 2}
            return {"ok": False, "error": "bad"}

        self.app._lan_renderer_request = fake_req
        st = self.window.act("live_coach_bgm", {"op": "status"})
        self.assertEqual(st, {"available": True, "playing": True, "paused": False, "title": "测试曲A", "count": 2})
        nxt = self.window.act("live_coach_bgm", {"op": "next"})
        self.assertEqual(nxt["title"], "测试曲B")
        self.assertEqual(calls, [
            ("http://10.0.0.2:18080", "/api/bgm", None),
            ("http://10.0.0.2:18080", "/api/bgm/next", {}),
        ])
        with self.assertRaisesRegex(ValueError, "不支持的音乐操作"):
            self.window.act("live_coach_bgm", {"op": "delete"})

    def test_logs_persist_rotate_and_reload_redacted(self):
        secret_tok = "sta_" + "z" * 43
        state_dir = self.app.state_dir
        self.app.log(f"测试日志 {secret_tok} https://hidden.example.test/a\n第二行 1.2.3.4", "warn")
        log_file = state_dir / appmod.LOG_FILE
        self.assertTrue(log_file.is_file())
        raw = log_file.read_text(encoding="utf-8")
        self.assertNotIn(secret_tok, raw)
        self.assertNotIn("hidden.example.test", raw)
        self.assertNotIn("1.2.3.4", raw)
        self.assertEqual(len(raw.splitlines()), 1)
        self.assertIn("[warn]", raw)

        # Rotate into app.log.1 once size threshold is reached.
        old_limit = appmod.LOG_MAX_BYTES
        appmod.LOG_MAX_BYTES = 180
        try:
            for i in range(6):
                self.app.log(f"轮转测试条目-{i}-" + "x" * 40, "info")
        finally:
            appmod.LOG_MAX_BYTES = old_limit
        backup = state_dir / f"{appmod.LOG_FILE}.1"
        self.assertTrue(backup.is_file())

        # Prepend pre-1970/bad timestamp and unredacted previous-day lines to verify safe reload.
        with open(backup, "r+", encoding="utf-8") as handle:
            old_text = handle.read()
            handle.seek(0)
            handle.write(
                "0001-01-01 00:00:00 [info] 无效早年时间\n"
                "1970-01-01 00:00:00 [info] 零时间戳\n"
                f"2026-01-02 03:04:05 [error] 旧日志 {secret_tok} 1.2.3.4\n"
                + old_text
            )

        reloaded = App(self.app.server, state_dir)
        # In-memory logs stay scoped to the new launch while persisted logs survive across restarts.
        self.assertEqual(list(reloaded.logs), [])
        persisted = reloaded._read_persisted_logs(60)
        texts = [entry["text"] for entry in persisted]
        self.assertTrue(any("旧日志" in t for t in texts))
        self.assertTrue(any("轮转测试条目-5-" in t for t in texts))
        self.assertFalse(any("无效早年时间" in t for t in texts))
        self.assertTrue(all(secret_tok not in t and "1.2.3.4" not in t for t in texts))
        diag = reloaded.diagnostics()
        self.assertIn("01-02 03:04:05 旧日志", diag)
        self.assertNotIn(secret_tok, diag)

        # Oversized log file (> LOG_MAX_BYTES * 2) seeks cleanly from the tail without crashing.
        huge = state_dir / appmod.LOG_FILE
        huge.write_text(("2026-01-03 01:02:03 [info] " + "a" * 200 + "\n") * 2600
                        + "2026-01-03 04:05:06 [warn] 尾部保留条目\n", encoding="utf-8")
        tail_entries = reloaded._read_persisted_logs(10)
        self.assertEqual(tail_entries[-1]["text"], "尾部保留条目")

    def test_personal_and_export_log_timeouts_and_errors(self):
        from stzb_warroom import api as apimod
        tok = "sta_" + "m" * 43
        with self.app.lock:
            self.app.tokens = [tok]
            self.app.accounts[tok] = {"state": "ok", "live_coach": True}
        self.app.server.json = lambda *_a, **_kw: (_ for _ in ()).throw(apimod.ConnectTimeout("connect timeout"))
        with self.assertRaisesRegex(ValueError, "超时"):
            self.app.personal(0, "recommend")
        self.assertIn("配队推荐失败：connect timed out", self.app.logs[-1]["text"])
        self.assertEqual(self.app.logs[-1]["level"], "warn")

        self.app.server.json = lambda *_a, **_kw: (_ for _ in ()).throw(TimeoutError("read timed out"))
        with self.assertRaisesRegex(ValueError, "超时"):
            self.app.personal(0, "players", {"name": "测试"})
        self.assertIn("玩家查询失败：timed out", self.app.logs[-1]["text"])

        def fail_504(*_a, **_kw):
            raise HTTPError("https://api.nzery.dev/v1/client/personal/recommend", 504, "Gateway Timeout", {}, io.BytesIO(b"{}"))

        self.app.server.json = fail_504
        with self.assertRaises(ValueError):
            self.app.personal(0, "recommend")
        self.assertIn("配队推荐失败：HTTP 504", self.app.logs[-1]["text"])

        self.app.server.json = lambda *_a, **_kw: (_ for _ in ()).throw(TimeoutError("export timed out"))
        with self.assertRaisesRegex(ValueError, "超时"):
            self.app.export(0, "attendance")
        self.assertIn("导出考勤表失败：timed out", self.app.logs[-1]["text"])

        # Slow personal request logs a neutral warning; live_coach logs 5xx/OSError but skips 404.
        old_slow = appmod.SLOW_REQUEST_SECONDS
        appmod.SLOW_REQUEST_SECONDS = 0.0
        try:
            self.app.server.json = lambda *_a, **_kw: {"cards": []}
            self.app.personal(0, "recommend")
            self.assertIn("配队推荐较慢", self.app.logs[-1]["text"])
        finally:
            appmod.SLOW_REQUEST_SECONDS = old_slow

        before = len(self.app.logs)
        self.app.server.json = lambda *_a, **_kw: (_ for _ in ()).throw(
            HTTPError("https://api.nzery.dev/v1/client/live-coach/info", 404, "Not Found", {}, io.BytesIO(b"{}"))
        )
        with self.assertRaises(ValueError):
            self.app.live_coach_info(0)
        self.assertEqual(len(self.app.logs), before)

        self.app.server.json = lambda *_a, **_kw: (_ for _ in ()).throw(
            HTTPError("https://api.nzery.dev/v1/client/live-coach/info", 502, "Bad Gateway", {}, io.BytesIO(b"{}"))
        )
        with self.assertRaises(ValueError):
            self.app.live_coach_info(0)
        self.assertIn("读取工作台失败：HTTP 502", self.app.logs[-1]["text"])


if __name__ == "__main__":
    unittest.main()


class MarkerTests(unittest.TestCase):
    @unittest.skipIf(sys.platform == "win32", "Windows keeps the folder's own permissions")
    def test_the_window_marker_is_for_this_user_only(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "window.json"
            path.write_text("old")
            path.chmod(0o644)  # left by an earlier version
            webui.write_private(path, '{"key": "k"}')
            self.assertEqual(path.read_text(), '{"key": "k"}')
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)


@unittest.skipUnless(winsys.WINDOWS, "the tray icon is Windows only")
class TrayTests(unittest.TestCase):
    def test_the_icon_comes_and_goes(self):
        opened = []
        tray = winsys.Tray("率土战局 测试", on_open=lambda: opened.append(1), on_quit=lambda: None)
        tray.start()
        self.assertTrue(tray.hwnd)
        tray._procedure(tray.hwnd, 0x8000 + 1, 0, 0x0202)  # a click on the icon
        self.assertEqual(opened, [1])
        tray.close()
        tray.thread.join(5)
        self.assertFalse(tray.thread.is_alive())


class NativeWebView2ShellTests(unittest.TestCase):
    def test_window_engine_and_missing_files_for_webview2(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            win = root / "window"
            win.mkdir()
            (win / "window.json").write_text('{"engine": "webview2", "version": "1.0.0"}', encoding="utf-8")
            self.assertEqual(winsys.window_engine(root), "webview2")
            exe_name = "stzb-window.exe" if winsys.WINDOWS else "stzb-window"
            self.assertEqual(winsys.window_missing_files(root), [exe_name])
            (win / exe_name).write_bytes(b"MZ")
            self.assertEqual(winsys.window_missing_files(root), [])
            info = winsys.window_install_info(root)
            self.assertEqual(info["engine"], "webview2")
            self.assertEqual(info["missing"], [])

    def test_exit_10_skips_safe_retry_and_falls_back_to_browser_with_live_boot_diag(self):
        class DeadProc:
            def __init__(self, code):
                self._code = code
                self._stzb_log_thread = None

            def poll(self):
                return self._code

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            profile = root / "window"
            profile.mkdir()
            boot_log, _ = winsys.window_diag_paths(profile)
            boot_log.write_text("12:00:00.000 boot pid=1 engine=1.0.0-webview2\n12:00:00.010 wv2-precheck found=false\n", encoding="utf-8")

            app = App(FakeServer(), root, opener=lambda *a, **k: Response(b"{}"))
            app.find_dumpcap = lambda: (None, ["nowhere"])
            app.find_pktmon = lambda: None
            window = webui.Window(app)
            self.addCleanup(window.server_close)

            launched = []
            browsed = []

            def fake_launcher(url, prof, extra_args=(), on_log=None):
                launched.append(extra_args)
                return DeadProc(webui.WINDOW_EXIT_NO_WEBVIEW2)

            with unittest.mock.patch.object(winsys, "window_missing_files", return_value=[]), \
                 unittest.mock.patch.object(winsys, "window_install_info", return_value={
                     "exists": True, "engine": "webview2", "file_count": 3, "exe_size": 4194304,
                     "has_bootstrap": False, "has_loader_dll": False,
                     "webview2": {"installed": False, "version": None, "channel": None, "scope": None},
                     "missing": [],
                 }), \
                 unittest.mock.patch.object(winsys, "cleanup_stale_windows", return_value=0), \
                 unittest.mock.patch.object(winsys, "window_process_count", return_value=0):
                window._open_with_recovery(profile, launcher=fake_launcher, browser=browsed.append, close_all=lambda **k: None)
                deadline = time.monotonic() + 3.0
                while not browsed and time.monotonic() < deadline:
                    time.sleep(0.05)

                self.assertEqual(len(launched), 1)  # Must NOT retry in safe mode on exit 10
                self.assertEqual(len(browsed), 1)
                diag = "\n".join(window.diag_lines())
                self.assertIn("引擎=webview2", diag)
                self.assertIn("系统WebView2=未安装", diag)
                self.assertIn("engine=1.0.0-webview2", diag)
                self.assertIn("退出码 10", diag)

    def test_notices_enabled_is_fail_closed_before_online_verification(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            plain_vault(self)
            # No tokens joined yet: fail-closed.
            empty = App(FakeServer(), root, opener=lambda *a, **k: Response(b"{}"))
            empty.find_dumpcap = lambda: (None, ["nowhere"])
            empty.find_pktmon = lambda: None
            self.assertFalse(empty.notices_enabled())
            self.assertFalse(empty.snapshot()["notices_enabled"])

            # Token saved, but initial online check fails (offline without features): still fail-closed.
            vault.save(root / "tokens.bin", GOOD)
            srv = FakeServer()
            srv.json = lambda *a, **k: (_ for _ in ()).throw(OSError("network unreachable"))
            app = App(srv, root, opener=lambda *a, **k: Response(b"{}"))
            app.find_dumpcap = lambda: (None, ["nowhere"])
            app.find_pktmon = lambda: None
            self.assertFalse(app.notices_enabled())
            app.check_accounts()
            self.assertEqual(app.accounts[GOOD]["state"], "offline")
            self.assertFalse(app.notices_enabled())
            self.assertFalse(app.snapshot()["notices_enabled"])

            # Once online verification confirms features.notices=True, it turns on and survives a transient offline blip.
            srv.json = FakeServer().json
            app.check_accounts()
            self.assertTrue(app.notices_enabled())
            srv.json = lambda *a, **k: (_ for _ in ()).throw(OSError("transient blip"))
            app.check_accounts()
            self.assertEqual(app.accounts[GOOD]["state"], "offline")
            self.assertTrue(app.notices_enabled())

            # When server revokes permission, it turns off immediately.
            srv.json = lambda *a, **k: {"name": "n", "approved": True, "role": ROLE, "bark": {"bound": False}, "features": {"notices": False}}
            app.check_accounts()
            self.assertFalse(app.notices_enabled())

    def test_banners_and_keep_banner_are_fail_closed_without_notice_permission(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            plain_vault(self)
            vault.save(root / "tokens.bin", GOOD)
            srv = FakeServer()
            srv.json = lambda *a, **k: {"name": "n", "approved": True, "role": ROLE, "bark": {"bound": False}, "features": {"notices": False}}
            app = App(srv, root, opener=lambda *a, **k: Response(b"{}"))
            app.find_dumpcap = lambda: (None, ["nowhere"])
            app.find_pktmon = lambda: None
            app.set_ui("desktop", True)
            app.check_accounts()
            self.assertFalse(app.notices_enabled())
            self.assertFalse(app.banner_test())
            self.assertEqual(list(app.banners), [])
            poll = app.banners_after(-1, timeout=0)
            self.assertFalse(poll["on"])
            self.assertEqual(poll["items"], [])

            window = webui.Window(app)
            self.addCleanup(window.server_close)
            opened = []
            window.banner_opener = lambda: opened.append(1)
            window.keep_banner()
            self.assertEqual(opened, [])

            # Once permission is granted, keep_banner and banner_test work normally.
            srv.json = FakeServer().json
            app.check_accounts()
            self.assertTrue(app.notices_enabled())
            self.assertTrue(app.banner_test())
            poll2 = app.banners_after(-1, timeout=0)
            self.assertTrue(poll2["on"])
            self.assertEqual(len(poll2["items"]), 1)
            window.keep_banner()
            self.assertEqual(opened, [1])

    def test_mixed_multi_account_permissions_and_st_window_exe_engine_detection(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            plain_vault(self)
            vault.save(root / "tokens.bin", f"{GOOD},{NEW}")
            srv = FakeServer()

            def mixed_status(path, token, body=None, timeout=45):
                if token == GOOD:
                    return {"name": "n1", "approved": True, "role": ROLE, "bark": {"bound": False}, "features": {"notices": False}}
                return {"name": "n2", "approved": True, "role": {"id": 8, "label": "乙 · 某盟 · 服务器 2"},
                        "bark": {"bound": False}, "features": {"notices": True}}

            srv.json = mixed_status
            app = App(srv, root, opener=lambda *a, **k: Response(b"{}"))
            app.find_dumpcap = lambda: (None, ["nowhere"])
            app.find_pktmon = lambda: None
            app.check_accounts()
            self.assertTrue(app.notices_enabled())
            self.assertFalse(app.notify_ready(GOOD)())
            self.assertTrue(app.notify_ready(NEW)())

            # ST_WINDOW_EXE override and fallback without window.json both resolve webview2 cleanly.
            ext_dir = root / "custom-shell"
            ext_dir.mkdir()
            exe_name = "stzb-window.exe" if winsys.WINDOWS else "stzb-window"
            ext_exe = ext_dir / exe_name
            ext_exe.write_bytes(b"MZ")
            with unittest.mock.patch.dict("os.environ", {"ST_WINDOW_EXE": str(ext_exe)}):
                self.assertEqual(winsys.window_command(), [str(ext_exe)])
                self.assertEqual(winsys.window_engine(), "webview2")
                self.assertEqual(winsys.window_missing_files(), [])
                self.assertEqual(winsys.window_install_info()["engine"], "webview2")

    def test_browser_fallback_tracks_missing_webview2_separately_from_launch_errors(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            plain_vault(self)
            vault.save(root / "tokens.bin", GOOD)
            app = App(FakeServer(), root, opener=lambda *a, **k: Response(b"{}"))
            window = webui.Window(app)
            self.addCleanup(window.server_close)
            opened = []

            class ExitedProc:
                def __init__(self, code):
                    self.code = code

                def poll(self):
                    return self.code

            # Exit code 10 (missing WebView2): _browser_fallback_no_wv2 becomes True.
            with unittest.mock.patch.object(winsys, "window_missing_files", return_value=[]), \
                    unittest.mock.patch.object(window, "_auto_report_window_issue", lambda *a, **k: None), \
                    unittest.mock.patch.object(webui, "WINDOW_READY_TIMEOUT", 1.0):
                window._open_with_recovery(
                    root / "window",
                    launcher=lambda *a, **k: ExitedProc(webui.WINDOW_EXIT_NO_WEBVIEW2),
                    browser=opened.append,
                    close_all=lambda **k: None,
                )
                deadline = time.monotonic() + 2.0
                while not opened and time.monotonic() < deadline:
                    time.sleep(0.02)
            self.assertEqual(opened, [window.url])
            self.assertTrue(window._browser_fallback)
            self.assertTrue(window._browser_fallback_no_wv2)

            # Launch OSError on a fresh window: _browser_fallback is True, but _browser_fallback_no_wv2 stays False.
            window2 = webui.Window(app)
            self.addCleanup(window2.server_close)
            opened2 = []
            with unittest.mock.patch.object(winsys, "window_missing_files", return_value=[]), \
                    unittest.mock.patch.object(window2, "_auto_report_window_issue", lambda *a, **k: None):
                window2._open_with_recovery(
                    root / "window",
                    launcher=lambda *a, **k: (_ for _ in ()).throw(OSError("exe blocked")),
                    browser=opened2.append,
                    close_all=lambda **k: None,
                )
            self.assertEqual(opened2, [window2.url])
            self.assertTrue(window2._browser_fallback)
            self.assertFalse(window2._browser_fallback_no_wv2)

    def test_live_coach_lan_renderer_validation_auth_and_direct_start_stop(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from stzb_warroom.app import normalize_lan_renderer_url

        # URL normalization & SSRF boundary checks
        self.assertEqual(normalize_lan_renderer_url(""), "")
        self.assertEqual(normalize_lan_renderer_url("10.0.0.2:18080"), "http://10.0.0.2:18080")
        self.assertEqual(normalize_lan_renderer_url("http://127.0.0.1:18080/"), "http://127.0.0.1:18080")
        with self.assertRaises(ValueError):
            normalize_lan_renderer_url("http://127.0.0.1:18080", own_port=18080)
        for bad in (
            "https://10.0.0.2:18080",
            "http://example.com:18080",
            "http://1.2.3.4:18080",
            "http://169.254.169.254:18080",
            "http://100.64.0.1:18080",
            "http://0.0.0.0:18080",
            "http://10.0.0.2",
            "http://10.0.0.2:18080/api",
            "http://user:pw@10.0.0.2:18080",
        ):
            with self.assertRaises(ValueError, msg=bad):
                normalize_lan_renderer_url(bad)

        received = []
        reply_view = {"mode": "same"}

        class FakeLanRenderer(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                return

            def do_POST(self):
                n = int(self.headers.get("Content-Length") or "0")
                body = json.loads(self.rfile.read(n).decode("utf-8")) if n else {}
                received.append((self.path, body))
                host = self.headers.get("Host") or f"127.0.0.1:{self.server.server_port}"
                if self.path == "/api/start":
                    if reply_view["mode"] == "redirect":
                        self.send_response(307)
                        self.send_header("Location", "http://1.2.3.4:80/steal")
                        self.end_headers()
                        return
                    if reply_view["mode"] == "same":
                        vurl = f"http://{host}/view"
                    elif reply_view["mode"] == "evil":
                        vurl = "http://10.0.0.99:9999/view"
                    else:
                        vurl = ""
                    out = {
                        "ok": True,
                        "running": True,
                        "layout": body.get("layout") or "landscape",
                        "width": 1440 if body.get("layout") == "classic43" else 1920,
                        "height": 1080,
                        "view_url": vurl,
                        "output_mode": "hdmi" if not vurl else "webrtc",
                    }
                elif self.path == "/api/stop":
                    out = {"ok": True}
                else:
                    self.send_response(404)
                    self.end_headers()
                    return
                raw = json.dumps(out).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        lan_srv = ThreadingHTTPServer(("127.0.0.1", 0), FakeLanRenderer)
        lan_thread = threading.Thread(target=lan_srv.serve_forever, daemon=True)
        lan_thread.start()
        self.addCleanup(lan_srv.shutdown)
        self.addCleanup(lan_srv.server_close)
        lan_base = f"http://127.0.0.1:{lan_srv.server_port}"

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            plain_vault(self)
            vault.save(root / "tokens.bin", GOOD)
            srv = FakeServer()
            orig_json = srv.json

            def coach_json(path, token, body=None, timeout=45):
                if path.startswith("/v1/client/status"):
                    base = orig_json(path, token, body=body, timeout=timeout)
                    base["live_coach"] = True
                    return base
                if path == "/v1/client/live-coach/open":
                    return {
                        "url": "https://stzb.nzery.dev/live#o=tok_testtoken0123456789012345678901",
                        "title": "直播配将",
                        "key": "lc:official",
                        "layout": "landscape",
                    }
                return orig_json(path, token, body=body, timeout=timeout)

            # Fail-closed: before live_coach=True is verified, snapshot hides renderer and all actions are rejected.
            app = App(srv, root, opener=lambda *a, **k: Response(b"{}"))
            self.assertNotIn("live_coach_renderer", app.snapshot()["settings"])
            with self.assertRaises(ValueError):
                app.live_coach_renderer_set(lan_base)
            with self.assertRaises(ValueError):
                app.live_coach_renderer_start(0)
            with self.assertRaises(ValueError):
                app.live_coach_renderer_stop(0)

            # Enable live_coach and verify end-to-end start/stop + open_url forwarding + view_url origin guard.
            srv.json = coach_json
            app.check_accounts()
            self.assertEqual(app.snapshot()["settings"].get("live_coach_renderer"), "")
            saved = app.live_coach_renderer_set(lan_base)
            self.assertEqual(saved["url"], lan_base)
            self.assertEqual(app.snapshot()["settings"].get("live_coach_renderer"), lan_base)

            res = app.live_coach_renderer_start(0, layout="classic43", preview=True)
            self.assertTrue(res["ok"])
            self.assertEqual(res["view_url"], f"{lan_base}/view")
            from stzb_warroom import privacy as privmod
            self.assertEqual(privmod.page_content(res)["view_url"], f"{lan_base}/view")
            self.assertEqual(privmod.page_content(app.snapshot())["settings"]["live_coach_renderer"], lan_base)
            self.assertEqual((res["width"], res["height"]), (1440, 1080))
            self.assertEqual(received[-1][0], "/api/start")
            self.assertEqual(received[-1][1]["layout"], "classic43")
            self.assertTrue(received[-1][1]["preview"])
            self.assertIn("#o=tok_", received[-1][1]["open_url"])

            # HTTP 307 redirect must be blocked (never forward session token to redirected host).
            reply_view["mode"] = "redirect"
            with self.assertRaisesRegex(ValueError, "重定向"):
                app.live_coach_renderer_start(0, layout="landscape")

            # Cross-origin view_url from a misbehaving renderer is stripped (SSRF/open-redirect guard).
            reply_view["mode"] = "evil"
            res_evil = app.live_coach_renderer_start(0, layout="landscape")
            self.assertEqual(res_evil["view_url"], "")

            # Future HDMI direct-output mode returns empty view_url cleanly.
            reply_view["mode"] = "hdmi"
            res_hdmi = app.live_coach_renderer_start(0, layout="landscape")
            self.assertEqual(res_hdmi["view_url"], "")
            self.assertEqual(res_hdmi["output_mode"], "hdmi")

            self.assertTrue(app.live_coach_renderer_stop(0)["ok"])
            self.assertEqual(received[-1][0], "/api/stop")

            # Clearing config removes setting cleanly.
            self.assertEqual(app.live_coach_renderer_set("")["url"], "")
            self.assertEqual(app.snapshot()["settings"].get("live_coach_renderer"), "")

    def test_notices_disabled_fail_closed_blocks_phone_exits_and_diag(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            plain_vault(self)
            vault.save(root / "tokens.bin", GOOD)
            srv = FakeServer()
            orig_json = srv.json

            state = {"on": False}

            def toggle_json(path, token, body=None, timeout=45):
                if path.startswith("/v1/client/status"):
                    base = orig_json(path, token, body=body, timeout=timeout)
                    base["features"] = {"notices": state["on"]}
                    return base
                return orig_json(path, token, body=body, timeout=timeout)

            class FakeExit:
                def __init__(self, origin):
                    self.origin, self.state, self.since, self.open_pipes, self.closed = origin, "online", 1.0, 0, False

                def close(self):
                    self.closed = True

            srv.json = toggle_json
            app = App(srv, root, opener=lambda *a, **k: Response(b"{}"))
            app.check_accounts()
            self.assertFalse(app.notices_enabled())
            session = {"stop": threading.Event(), "tokens": [GOOD], "exits": []}
            app.session = session
            made = []
            with unittest.mock.patch("stzb_warroom.app.relay.relays_of", return_value=["https://r.example"]) as relays_of, \
                    unittest.mock.patch("stzb_warroom.app.relay.start", side_effect=lambda origins, *_a, **_k: [
                        made.append(FakeExit(o)) or made[-1] for o in origins]):
                app._start_exits(session)
                time.sleep(0.05)
                relays_of.assert_not_called()
                self.assertNotIn("手机经本机", app.diagnostics())
                # Round-trip: False -> True wakes exits immediately and connects.
                state["on"] = True
                app.check_accounts()
                for _ in range(100):
                    if session["exits"]:
                        break
                    time.sleep(0.01)
                self.assertEqual(len(session["exits"]), 1)
                # Round-trip: True -> False stops and closes existing exits.
                state["on"] = False
                app.check_accounts()
                for _ in range(100):
                    if not session["exits"] and made[0].closed:
                        break
                    time.sleep(0.01)
                self.assertEqual(session["exits"], [])
                self.assertTrue(made[0].closed)
                app._stop_exits(session)
            session["stop"].set()
            self.assertNotIn("手机经本机：", app.diagnostics())

    def test_winpktmon_run_helper_validates_config_and_error_log(self):
        import os
        from stzb_warroom import winpktmon
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            bad_name = root / "other.json"
            bad_name.write_text("{}", encoding="utf-8")
            with self.assertRaises(ValueError):
                winpktmon.run_helper(str(bad_name))

            outside_log = root.parent / f"outside-{os.getpid()}.log"
            cfg = root / "pktmon-1.json"
            cfg.write_text(json.dumps({
                "port": 12345,
                "token": "abc",
                "game_port": 9999,
                "error_log": str(outside_log),
            }), encoding="utf-8")
            with self.assertRaises(ValueError):
                winpktmon.run_helper(str(cfg))
            self.assertFalse(outside_log.exists())

            cfg2 = root / "pktmon-2.json"
            cfg2.write_text(json.dumps({
                "port": 12345,
                "token": "abc",
                "game_port": 9999,
            }), encoding="utf-8")
            with self.assertRaises(ValueError):
                winpktmon.run_helper(str(cfg2))

            if hasattr(os, "symlink"):
                link = root / "pktmon-link.json"
                link.symlink_to(bad_name)
                with self.assertRaises(ValueError):
                    winpktmon.run_helper(str(link))

    def test_query_share_client_action_and_url_guard(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            plain_vault(self)
            vault.save(root / "tokens.bin", GOOD)
            srv = FakeServer()
            calls = []
            state = {"has_link": False, "url": None, "created_at": None}

            def qs_json(path, token, body=None, timeout=45):
                if path == "/v1/client/query-share":
                    calls.append((token, body))
                    if body is None:
                        return dict(state)
                    op = body.get("action")
                    if op == "ensure":
                        state.update(has_link=True, url="https://stzb.nzery.dev/" + "a" * 43 + "/",
                                     created_at="2027-01-01T07:00:00+00:00")
                    elif op == "reset":
                        state.update(has_link=True, url="https://stzb.nzery.dev/" + "b" * 43 + "/",
                                     created_at="2027-01-01T07:05:00+00:00")
                    elif op == "revoke":
                        state.update(has_link=False, url=None, created_at=None)
                    return dict(state)
                return FakeServer.json(srv, path, token, body=body, timeout=timeout)

            srv.json = qs_json
            app = App(srv, root, opener=lambda *a, **k: Response(b"{}"))
            win = webui.Window(app)
            self.addCleanup(win.server_close)

            self.assertEqual(win.act("query_share", {"index": 0}),
                             {"has_link": False, "url": None, "created_at": None})
            created = win.act("query_share", {"index": 0, "op": "ensure"})
            self.assertTrue(created["has_link"])
            self.assertTrue(created["url"].startswith("https://stzb.nzery.dev/"))
            rotated = win.act("query_share", {"index": 0, "op": "reset"})
            self.assertNotEqual(rotated["url"], created["url"])
            revoked = win.act("query_share", {"index": 0, "op": "revoke"})
            self.assertFalse(revoked["has_link"])
            with self.assertRaises(ValueError):
                win.act("query_share", {"index": 0, "op": "drop"})

            # Non-HTTPS URL returned by a misbehaving server is stripped.
            srv.json = lambda path, token, body=None, timeout=45: (
                {"has_link": True, "url": "javascript:alert(1)", "created_at": "now"}
                if path == "/v1/client/query-share" else {}
            )
            self.assertEqual(win.act("query_share", {"index": 0}),
                             {"has_link": False, "url": None, "created_at": None})

    def test_live_coach_recommend_action_and_outside_window(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            plain_vault(self)
            vault.save(root / "tokens.bin", GOOD)
            srv = FakeServer()
            seen = []

            def lc_json(path, token, body=None, timeout=45):
                if path.startswith("/v1/client/live-coach/recommend"):
                    seen.append((path, token))
                    if "card=standby" in path:
                        err_body = json.dumps({
                            "error": "当前不在直播时段（20:00-22:00）",
                            "outside_window": True,
                            "live_window": "20:00-22:00",
                            "grace_minutes": 15,
                        }).encode("utf-8")
                        raise HTTPError(path, 403, "Forbidden", {}, io.BytesIO(err_body))
                    if "card=rate" in path:
                        raise HTTPError(path, 429, "Too Many", {}, io.BytesIO(b'{"error":"too fast"}'))
                    if "card=gone" in path:
                        raise HTTPError(path, 404, "Not Found", {}, io.BytesIO(b'{"error":"not found"}'))
                    return {"empty": False, "view": "roster", "card": {"id": "c1"}, "teams": []}
                return FakeServer.json(srv, path, token, body=body, timeout=timeout)

            srv.json = lc_json
            app = App(srv, root, opener=lambda *a, **k: Response(b"{}"))
            tok0 = app.tokens[0]
            app.accounts[tok0] = {"approved": True, "live_coach": True}
            win = webui.Window(app)
            self.addCleanup(win.server_close)

            res = win.act("live_coach_recommend", {
                "index": 0, "card": "c1", "top": 4, "wander": True, "view": "gap", "must": 100001, "try_target": "t1",
            })
            self.assertEqual(res["card"]["id"], "c1")
            self.assertIn("card=c1", seen[0][0])
            self.assertIn("top=4", seen[0][0])
            self.assertIn("wander=1", seen[0][0])
            self.assertIn("view=gap", seen[0][0])
            self.assertIn("must=100001", seen[0][0])
            self.assertIn("try=t1", seen[0][0])

            # 403 outside_window returns structured payload cleanly instead of raising opaque error
            stby = win.act("live_coach_recommend", {"index": 0, "card": "standby"})
            self.assertTrue(stby.get("outside_window"))
            self.assertEqual(stby.get("live_window"), "20:00-22:00")

            # 429 and 404 raise clean ValueError
            with self.assertRaises(ValueError):
                win.act("live_coach_recommend", {"index": 0, "card": "rate"})
            with self.assertRaises(ValueError) as ctx404:
                win.act("live_coach_recommend", {"index": 0, "card": "gone"})
            self.assertIn("未开通", str(ctx404.exception))

            # Account without live_coach entitlement is rejected
            app.accounts[tok0] = {"approved": True, "live_coach": False}
            with self.assertRaises(ValueError):
                win.act("live_coach_recommend", {"index": 0, "card": "c1"})
