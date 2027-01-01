"""Updates: finding the newest release, downloading only the code, and the launcher running it."""

import hashlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import unittest.mock
import zipfile
from pathlib import Path

from stzb_warroom import update

ROOT = Path(__file__).resolve().parents[1]
SITE = "https://site.test"


class Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def code(files):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        for name, text in files.items():
            archive.writestr(name, text)
    return data.getvalue()


GOOD = code({"stzb_warroom/__init__.py": "", "stzb_warroom/__main__.py": "def main(argv): return 'new'\n",
             "stzb_warroom/webui.py": "", "stzb_warroom/ui/index.html": "<html>",
             "electron/main.js": "// updated window\n", "electron/window-preload.js": "// preload\n"})


def index(app=GOOD, runtime="r1", version="9.0.0"):
    return {"version": version, "runtime": runtime,
            "full": {"file": f"stzb-warroom-{version}-windows.zip", "size": 10, "sha256": "a" * 64},
            "app": {"file": f"stzb-warroom-{version}-app.zip", "size": len(app),
                    "sha256": hashlib.sha256(app).hexdigest()}}


class Opener:
    """The site's latest.json and files, and GitHub's release; `down` names what does not answer."""

    def __init__(self, files, down=()):
        self.files, self.down, self.opened, self.agents = files, down, [], []

    def __call__(self, request, timeout=None):
        url = request.full_url
        self.opened.append(url)
        self.agents.append(request.get_header("User-agent"))
        if any(url.startswith(prefix) for prefix in self.down) or url not in self.files:
            raise OSError("unreachable")
        value = self.files[url]
        return Response(value if isinstance(value, bytes) else json.dumps(value).encode())


class LatestTests(unittest.TestCase):
    def setUp(self):
        for patcher in (
            unittest.mock.patch.object(update, "site", lambda: SITE + "/"),
            unittest.mock.patch.object(update, "SITE_RETRY_DELAY", 0),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_the_site_is_asked_first_and_its_files_are_beside_its_index(self):
        opener = Opener({SITE + "/download/latest.json": index()})
        release = update.latest(opener)
        self.assertEqual(release["version"], "9.0.0")
        self.assertEqual(release["url"], SITE + "/download/stzb-warroom-9.0.0-windows.zip")
        self.assertEqual(release["app"]["url"], SITE + "/download/stzb-warroom-9.0.0-app.zip")
        self.assertEqual(release["runtime"], "r1")
        self.assertEqual(release["notes"], "")
        self.assertTrue(opener.agents[0].startswith(f"stzb-warroom/{update.__version__} ("))

    def test_transient_site_failure_retries_before_falling_back_to_github(self):
        calls = []

        def flaky(request, timeout=None):
            calls.append(request.full_url)
            if len(calls) == 1:
                raise OSError("temporary packet loss")
            return Response(json.dumps(index()).encode())

        release = update.latest(flaky)
        self.assertEqual(calls, [SITE + "/download/latest.json", SITE + "/download/latest.json"])
        self.assertEqual(release["runtime"], "r1")
        self.assertEqual(release["app"]["url"], SITE + "/download/stzb-warroom-9.0.0-app.zip")

    def test_github_when_the_site_does_not_answer(self):
        opener = Opener({update.GITHUB: {"tag_name": "v9.1.0", "html_url": "page", "body": "本次更新……"}}, down=(SITE,))
        self.assertEqual(update.latest(opener), {"version": "9.1.0", "runtime": None, "url": "page", "app": None,
                                                 "notes": "本次更新……"})
        with self.assertRaisesRegex(ValueError, "检查更新失败"):
            update.latest(Opener({}))

    def test_github_fallback_reads_release_json_for_incremental_update(self):
        base = "https://github.com" + update.GITHUB_DOWNLOAD_PATH + "v9.2.0/"
        app_sha = hashlib.sha256(GOOD).hexdigest()
        tr_bytes = b"zip-transport"
        tr_sha = hashlib.sha256(tr_bytes).hexdigest()
        exe_sha = "b" * 64
        meta = {
            "version": "9.2.0",
            "runtime": "r1",
            "files": {
                "full": {"name": "stzb-warroom-windows.zip", "size": 100, "sha256": "a" * 64},
                "app": {"name": "stzb-warroom-app.zip", "size": len(GOOD), "sha256": app_sha},
                "transport": {"name": "stzb-warroom-transport.zip", "size": len(tr_bytes),
                              "sha256": tr_sha, "exe_sha256": exe_sha},
            },
        }
        gh_api = {
            "tag_name": "v9.2.0",
            "html_url": "https://github.com/nzery/stzb-warroom/releases/tag/v9.2.0",
            "body": "新增功能",
            "assets": [
                {"name": "release.json", "browser_download_url": base + "release.json"},
                {"name": "stzb-warroom-app.zip", "browser_download_url": base + "stzb-warroom-app.zip"},
                {"name": "stzb-warroom-transport.zip", "browser_download_url": base + "stzb-warroom-transport.zip"},
                {"name": "stzb-warroom-windows.zip", "browser_download_url": base + "stzb-warroom-windows.zip"},
            ],
        }
        opener = Opener({update.GITHUB: gh_api, base + "release.json": meta}, down=(SITE,))
        release = update.latest(opener)
        self.assertEqual(release["version"], "9.2.0")
        self.assertEqual(release["runtime"], "r1")
        self.assertEqual(release["url"], base + "stzb-warroom-windows.zip")
        self.assertEqual(release["app"], {"url": base + "stzb-warroom-app.zip", "sha256": app_sha, "size": len(GOOD)})
        self.assertEqual(release["transport"], {"url": base + "stzb-warroom-transport.zip", "sha256": tr_sha,
                                                "size": len(tr_bytes), "exe_sha256": exe_sha})
        self.assertEqual(release["notes"], "新增功能")

        # Broken transport entry degrades only transport=None while preserving app & runtime.
        bad_tr_meta = json.loads(json.dumps(meta))
        bad_tr_meta["files"]["transport"]["exe_sha256"] = "not-a-sha"
        opener_tr = Opener({update.GITHUB: gh_api, base + "release.json": bad_tr_meta}, down=(SITE,))
        release_tr = update.latest(opener_tr)
        self.assertEqual(release_tr["runtime"], "r1")
        self.assertEqual(release_tr["app"]["sha256"], app_sha)
        self.assertIsNone(release_tr["transport"])

    def test_malformed_site_json_falls_back_without_retry(self):
        opener = Opener({
            SITE + "/download/latest.json": b"{broken",
            update.GITHUB: {"tag_name": "v9.1.0", "html_url": "page", "body": ""},
        })
        release = update.latest(opener)
        self.assertEqual(release["version"], "9.1.0")
        self.assertEqual(opener.opened.count(SITE + "/download/latest.json"), 1)

    def test_github_fallback_rejects_untrusted_asset_urls_and_mismatched_metadata(self):
        base = "https://github.com" + update.GITHUB_DOWNLOAD_PATH + "v9.2.0/"
        app_sha = hashlib.sha256(GOOD).hexdigest()
        # Untrusted or path-traversal release.json URLs must not be fetched.
        for bad_url in (
            "https://evil.test/release.json",
            "https://github.com/nzery/stzb-warroom/releases/download/v9.2.0/../../../../evil/repo/releases/download/v1/release.json",
            "https://github.com/nzery/stzb-warroom/releases/download/v9.2.0/%2e%2e/release.json",
            base + "release.json?foo=1",
        ):
            evil_api = {
                "tag_name": "v9.2.0",
                "html_url": "https://github.com/nzery/stzb-warroom/releases/tag/v9.2.0",
                "body": "",
                "assets": [{"name": "release.json", "browser_download_url": bad_url}],
            }
            opener = Opener({update.GITHUB: evil_api, bad_url: {"version": "9.2.0", "runtime": "r1"}}, down=(SITE,))
            release = update.latest(opener)
            self.assertIsNone(release["runtime"], bad_url)
            self.assertIsNone(release["app"], bad_url)
            self.assertNotIn(bad_url, opener.opened, bad_url)

        gh_api = {
            "tag_name": "v9.2.0",
            "html_url": "https://github.com/nzery/stzb-warroom/releases/tag/v9.2.0",
            "body": "",
            "assets": [
                {"name": "release.json", "browser_download_url": base + "release.json"},
                {"name": "stzb-warroom-app.zip", "browser_download_url": base + "stzb-warroom-app.zip"},
            ],
        }
        # Mismatched version, empty app dict, bool size, or oversized release.json all degrade safely.
        for bad_meta in (
            {"version": "9.1.9", "runtime": "r1",
             "files": {"app": {"name": "stzb-warroom-app.zip", "size": len(GOOD), "sha256": app_sha}}},
            {"version": "9.2.0", "runtime": "r1", "files": {"app": {}}},
            {"version": "9.2.0", "runtime": "r1",
             "files": {"app": {"name": "stzb-warroom-app.zip", "size": True, "sha256": app_sha}}},
            b"x" * (update.GITHUB_META_LIMIT + 10),
        ):
            opener2 = Opener({update.GITHUB: gh_api, base + "release.json": bad_meta}, down=(SITE,))
            release2 = update.latest(opener2)
            self.assertIsNone(release2["runtime"])
            self.assertIsNone(release2["app"])

    def test_runtime_unknown_only_flags_packaged_builds_missing_release_runtime(self):
        with unittest.mock.patch.object(update, "packaged", lambda: {"runtime": "r1"}):
            self.assertFalse(update.runtime_unknown({"version": "9.0.0", "runtime": None}))
            with unittest.mock.patch.object(sys, "frozen", True, create=True):
                self.assertTrue(update.runtime_unknown({"version": "9.0.0", "runtime": None}))
                self.assertFalse(update.runtime_unknown({"version": "9.0.0", "runtime": "r1"}))
                self.assertFalse(update.runtime_unknown({"version": "9.0.0", "runtime": "r2"}))
        with unittest.mock.patch.object(update, "packaged", lambda: {}), \
                unittest.mock.patch.object(sys, "frozen", True, create=True):
            self.assertFalse(update.runtime_unknown({"version": "9.0.0", "runtime": None}))

    def test_the_release_notes_come_along_without_the_changelog_link(self):
        notes = "本次更新新增通知设置。\r\n\r\n- 第一条\r\n\r\n**Full Changelog**: https://x/compare/a...b"
        opener = Opener({SITE + "/download/latest.json": dict(index(), notes=notes)})
        self.assertEqual(update.latest(opener)["notes"], "本次更新新增通知设置。\n\n- 第一条")
        self.assertEqual(update.notes("x" * 9000), "x" * update.NOTES_LIMIT)
        self.assertEqual(update.notes(None), "")

    def test_a_file_elsewhere_is_refused(self):
        bad = index()
        bad["app"]["file"] = "../../evil.zip"
        opener = Opener({SITE + "/download/latest.json": bad, update.GITHUB: {"tag_name": "v9.0.0"}})
        self.assertIsNone(update.latest(opener)["app"])


class InstallTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.place = Path(folder.name) / "app"
        self.opener = Opener({SITE + "/download/stzb-warroom-9.0.0-app.zip": GOOD})

    def release(self, app=GOOD):
        with unittest.mock.patch.object(update, "site", lambda: SITE):
            return update._from_site(SITE + "/download/latest.json", index(app))

    def test_only_a_package_on_the_same_runtime_downloads_the_code(self):
        release = self.release()
        with unittest.mock.patch.object(update, "packaged", lambda: {"runtime": "r1"}):
            self.assertFalse(update.code_only(release, self.place))  # from source
            with unittest.mock.patch.object(sys, "frozen", True, create=True):
                self.assertTrue(update.code_only(release, self.place))
                self.assertFalse(update.code_only(dict(release, runtime="r2"), self.place))
                self.place.mkdir()
                (self.place / "failed.json").write_text(json.dumps({"version": "9.0.0"}))
                self.assertFalse(update.code_only(release, self.place))

    def test_a_newer_version_the_launcher_could_not_start_is_told(self):
        self.assertIsNone(update.load_failed(self.place))  # nothing failed
        self.place.mkdir()
        (self.place / "failed.json").write_text(json.dumps({"version": "9.0.0", "runtime": "r1"}))
        with unittest.mock.patch.object(update, "__version__", "8.0.0"):
            self.assertEqual(update.load_failed(self.place), "9.0.0")  # the exe's older code runs
        with unittest.mock.patch.object(update, "__version__", "9.0.1"):
            self.assertIsNone(update.load_failed(self.place))  # since updated past it
        (self.place / "failed.json").write_text("{")
        self.assertIsNone(update.load_failed(self.place))

    def test_the_code_is_checked_unpacked_and_named_current(self):
        (self.place / "8.0.0" / "stzb_warroom").mkdir(parents=True)
        update.install(self.release(), self.opener, self.place)
        self.assertTrue((self.place / "9.0.0" / "stzb_warroom" / "ui" / "index.html").is_file())
        self.assertTrue((self.place / "9.0.0" / "electron" / "main.js").is_file())
        self.assertEqual(json.loads((self.place / "current.json").read_text()), {"version": "9.0.0", "runtime": "r1"})
        self.assertFalse((self.place / "8.0.0").exists())
        self.assertTrue(update.installed(self.release(), self.place))
        update.install(self.release(), Opener({}), self.place)  # already there: nothing downloaded

    def test_a_damaged_or_strange_download_is_refused(self):
        release = self.release()
        release["app"]["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "不完整"):
            update.install(release, self.opener, self.place)
        evil = code({"stzb_warroom/__main__.py": "", "../evil.py": ""})
        opener = Opener({SITE + "/download/stzb-warroom-9.0.0-app.zip": evil})
        with self.assertRaisesRegex(ValueError, "内容不对"):
            update.install(self.release(evil), opener, self.place)
        bad_electron = code({"stzb_warroom/__main__.py": "", "electron/sub/evil.js": ""})
        opener2 = Opener({SITE + "/download/stzb-warroom-9.0.0-app.zip": bad_electron})
        with self.assertRaisesRegex(ValueError, "内容不对"):
            update.install(self.release(bad_electron), opener2, self.place)
        bad_ext = code({"stzb_warroom/__main__.py": "", "electron/evil.exe": ""})
        opener3 = Opener({SITE + "/download/stzb-warroom-9.0.0-app.zip": bad_ext})
        with self.assertRaisesRegex(ValueError, "内容不对"):
            update.install(self.release(bad_ext), opener3, self.place)
        self.assertFalse((self.place / "current.json").exists())


def launcher():
    spec = importlib.util.spec_from_file_location("launcher_under_test", ROOT / "packaging" / "windows" / "launcher.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class LauncherTests(unittest.TestCase):
    """The launcher, as in the exe: config.json beside it, updates under LOCALAPPDATA."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        (self.root / "package").mkdir()
        (self.root / "package" / "config.json").write_text(json.dumps({"version": "1.0.0", "runtime": "r1"}))
        self.updates = self.root / "local" / "stzb-warroom" / "app"
        for patcher in (unittest.mock.patch.object(sys, "executable", str(self.root / "package" / "stzb-warroom.exe")),
                        unittest.mock.patch.dict("os.environ", {"LOCALAPPDATA": str(self.root / "local")})):
            patcher.start()
            self.addCleanup(patcher.stop)
        saved = {name: module for name, module in sys.modules.items() if name.split(".")[0] == "stzb_warroom"}
        finders = list(sys.meta_path)

        def restore():
            sys.meta_path[:] = finders
            self.forget()
            sys.modules.update(saved)

        self.addCleanup(restore)
        self.launcher = launcher()

    def downloaded(self, version="2.0.0", runtime="r1", main="def main(argv): return ('new', argv)\n"):
        package = self.updates / version / "stzb_warroom"
        package.mkdir(parents=True)
        for name, text in (("__init__.py", ""), ("__main__.py", main), ("webui.py", "")):
            (package / name).write_text(text)
        (self.updates / "current.json").write_text(json.dumps({"version": version, "runtime": runtime}))

    def forget(self):
        for name in [name for name in sys.modules if name.split(".")[0] == "stzb_warroom"]:
            del sys.modules[name]

    def test_newer_code_for_this_runtime_runs(self):
        self.downloaded()
        self.forget()
        self.assertEqual(self.launcher.load()(["gui"]), ("new", ["gui"]))
        self.assertEqual(Path(sys.modules["stzb_warroom"].__file__).parent.parent, self.updates / "2.0.0")

    def test_other_runtimes_and_older_code_are_ignored(self):
        self.downloaded(runtime="r2")
        self.assertIsNone(self.launcher.downloaded())
        (self.updates / "current.json").write_text(json.dumps({"version": "0.9.0", "runtime": "r1"}))
        self.assertIsNone(self.launcher.downloaded())

    def test_pktmon_helper_skips_downloaded_code_and_loads_builtin(self):
        self.downloaded()
        self.forget()
        with unittest.mock.patch.object(sys, "argv", ["stzb-warroom.exe", "pktmon-helper", "pktmon-1.json"]):
            main = self.launcher.load()
        self.assertEqual(main.__module__, "stzb_warroom.__main__")
        self.assertEqual(Path(sys.modules["stzb_warroom"].__file__).parent, ROOT / "stzb_warroom")

    def test_code_that_does_not_import_falls_back_and_is_not_tried_again(self):
        self.downloaded(main="raise ImportError('a module this exe lacks')\n")
        self.forget()
        main = self.launcher.load()
        self.assertEqual(main.__module__, "stzb_warroom.__main__")
        self.assertEqual(Path(sys.modules["stzb_warroom"].__file__).parent, ROOT / "stzb_warroom")
        self.assertFalse((self.updates / "current.json").exists())
        self.assertEqual(json.loads((self.updates / "failed.json").read_text())["version"], "2.0.0")


class RuntimeTests(unittest.TestCase):
    """The runtime build.ps1 puts in config.json: the same for two builds that differ only in the code."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        spec = importlib.util.spec_from_file_location("release_under_test", ROOT / "packaging" / "windows" / "release.py")
        self.release = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.release)
        patcher = unittest.mock.patch.dict(sys.modules, {"PyInstaller": unittest.mock.Mock(__version__="6.22.3")})
        patcher.start()
        self.addCleanup(patcher.stop)

    def build(self, name, modules, main_js="// window", bootstrap_js="// boot"):
        package, work = self.root / name / "dist", self.root / name / "work"
        for path, text in (("_internal/base_library.zip", "x"), ("_internal/python312.dll", "x"),
                           ("_internal/stzb_warroom/ui/index.html", name), ("window/stzb-window.exe", name),
                           ("window/resources/app/main.js", main_js),
                           ("window/resources/app/bootstrap.js", bootstrap_js),
                           ("window/resources/app/package.json", '{"main":"bootstrap.js"}'),
                           ("stzb-warroom.exe", name)):
            (package / path).parent.mkdir(parents=True, exist_ok=True)
            (package / path).write_text(text)
        work.mkdir(parents=True)
        toc = [(module, f"C:\\py\\{module}.py", "PYMODULE") for module in modules]
        (work / "PYZ-00.toc").write_text(repr(("C:\\work\\PYZ-00.pyz", toc)))
        return self.release.runtime(package, work, "44.5.1")

    def test_only_what_the_code_cannot_change_counts(self):
        base = ["json", "stzb_warroom", "stzb_warroom.app"] + [f"m{n}" for n in range(20)]
        first = self.build("a", base)
        self.assertEqual(self.build("b", base + ["stzb_warroom.update"]), first)
        self.assertEqual(self.build("d", base, main_js="// changed"), first)  # electron/main.js hot-updates
        self.assertNotEqual(self.build("c", base + ["sqlite3"]), first)
        self.assertNotEqual(self.build("f", base, bootstrap_js="// changed"), first)
        with self.assertRaises(SystemExit):
            self.build("e", ["json"])

    def test_webview2_runtime_is_stable_across_code_only_releases(self):
        base = ["json", "stzb_warroom", "stzb_warroom.app"] + [f"m{n}" for n in range(20)]

        def build_wv2(name, modules, exe_bytes=b"MZ-v1", ui_text="v1"):
            package, work = self.root / name / "dist", self.root / name / "work"
            for rel, data in (
                ("_internal/base_library.zip", b"x"),
                ("_internal/python312.dll", b"x"),
                ("_internal/stzb_warroom/ui/index.html", ui_text.encode()),
                ("window/stzb-window.exe", exe_bytes),
                ("window/window.json", b'{"engine":"webview2"}'),
                ("window/icon.ico", b"ico"),
                ("stzb-warroom.exe", name.encode()),
            ):
                p = package / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(data)
            work.mkdir(parents=True)
            toc = [(module, f"C:\\py\\{module}.py", "PYMODULE") for module in modules]
            (work / "PYZ-00.toc").write_text(repr(("C:\\work\\PYZ-00.pyz", toc)))
            return self.release.runtime(package, work, "", window_engine="webview2")

        r1 = build_wv2("wv1", base, exe_bytes=b"MZ-v1", ui_text="1.40.56")
        r2 = build_wv2("wv2", base + ["stzb_warroom.newmod"], exe_bytes=b"MZ-v1", ui_text="1.40.57")
        r3 = build_wv2("wv3", base, exe_bytes=b"MZ-v2-changed", ui_text="1.40.57")
        self.assertEqual(r1, r2)  # Python/UI-only release must preserve runtime for app.zip incremental updates
        self.assertNotEqual(r1, r3)  # Native shell exe change invalidates runtime
        # Guard build.ps1 so webview2 never stamps $Version, VCS metadata, or Go buildid into stzb-window.exe.
        build_ps1 = (ROOT / "packaging" / "windows" / "build.ps1").read_text(encoding="utf-8")
        self.assertIn('$winMeta = @{ engine = "webview2" }', build_ps1)
        self.assertIn('$winPeVersion = if ($WindowEngine -eq "webview2") { "1.0.0" } else { $Version }', build_ps1)
        self.assertIn('-buildvcs=false', build_ps1)
        self.assertIn('-buildid=', build_ps1)

    def test_code_zip_includes_hot_updatable_electron_scripts(self):
        archive_path = self.root / "app.zip"
        self.release.code_zip(archive_path)
        with zipfile.ZipFile(archive_path) as archive:
            names = set(archive.namelist())
        self.assertIn("stzb_warroom/__main__.py", names)
        for name in self.release.ELECTRON_HOT_FILES:
            self.assertIn(f"electron/{name}", names)

    @unittest.skipUnless(shutil.which("node"), "node is needed to test window-bootstrap.js")
    def test_window_bootstrap_loads_matching_update_and_falls_back_on_error(self):
        pkg = self.root / "pkg"
        app_dir = pkg / "window" / "resources" / "app"
        app_dir.mkdir(parents=True)
        (pkg / "config.json").write_text(json.dumps({"version": "1.39.1", "runtime": "r1"}))
        (app_dir / "main.js").write_text("module.exports = 'builtin';\n")
        local = self.root / "local"
        updates = local / "stzb-warroom" / "app"
        (updates / "1.39.2" / "electron").mkdir(parents=True)
        (updates / "1.39.2" / "electron" / "main.js").write_text("module.exports = 'downloaded-1.39.2';\n")
        (updates / "1.39.3" / "electron").mkdir(parents=True)
        (updates / "1.39.3" / "electron" / "main.js").write_text("throw new Error('broken update');\n")
        script = (
            "const bs = require(process.argv[1]);\n"
            "const appDir = process.argv[2], local = process.argv[3];\n"
            "console.log(bs.boot(appDir, { LOCALAPPDATA: local }));\n"
        )
        bootstrap = str(ROOT / "packaging" / "windows" / "window-bootstrap.js")

        def run_boot():
            out = subprocess.check_output(
                ["node", "-e", script, bootstrap, str(app_dir), str(local)],
                text=True, stderr=subprocess.PIPE,
            )
            return out.strip()

        # No current.json -> built-in
        self.assertEqual(run_boot(), "builtin")
        # Mismatched runtime -> built-in
        (updates / "current.json").write_text(json.dumps({"version": "1.39.2", "runtime": "other"}))
        self.assertEqual(run_boot(), "builtin")
        # Matching runtime & newer version -> downloaded
        (updates / "current.json").write_text(json.dumps({"version": "1.39.2", "runtime": "r1"}))
        self.assertEqual(run_boot(), "downloaded-1.39.2")
        # Broken downloaded main.js -> falls back to built-in
        (updates / "current.json").write_text(json.dumps({"version": "1.39.3", "runtime": "r1"}))
        self.assertEqual(run_boot(), "builtin")
        # Traversal version -> ignored, built-in
        (updates / "current.json").write_text(json.dumps({"version": "../1.39.2", "runtime": "r1"}))
        self.assertEqual(run_boot(), "builtin")

    def test_transport_does_not_invalidate_runtime_and_installs_incrementally(self):
        base = ["json", "stzb_warroom", "stzb_warroom.app"] + [f"m{i}" for i in range(20)]
        first = self.build("tr_a", base)
        pkg_b = self.root / "tr_a" / "dist"
        work_b = self.root / "tr_a" / "work"
        (pkg_b / "transport").mkdir(parents=True)
        exe_bytes = b"MZ-fake-transport-v1"
        (pkg_b / "transport" / "stzb-transport.exe").write_bytes(exe_bytes)
        # Adding transport/stzb-transport.exe keeps runtime unchanged.
        self.assertEqual(self.release.runtime(pkg_b, work_b, "44.5.1"), first)

        tr_zip_path = self.root / "stzb-warroom-transport.zip"
        exe_sha = self.release.transport_zip(pkg_b, tr_zip_path)
        self.assertEqual(exe_sha, hashlib.sha256(exe_bytes).hexdigest())
        zip_bytes = tr_zip_path.read_bytes()
        zip_sha = hashlib.sha256(zip_bytes).hexdigest()

        place = self.root / "state_transport"
        release = {
            "version": "1.40.0",
            "transport": {
                "url": "https://example.test/download/stzb-warroom-1.40.0-transport.zip",
                "size": len(zip_bytes),
                "sha256": zip_sha,
                "exe_sha256": exe_sha,
            },
        }
        # Matching bundled exe skips download.
        self.assertTrue(update.transport_installed(release, place=place, bundled=pkg_b / "transport" / "stzb-transport.exe"))
        # Without bundled exe, install_transport downloads, verifies, and activates it.
        self.assertFalse(update.transport_installed(release, place=place, bundled=self.root / "missing.exe"))
        calls = []

        def fake_open(req, timeout=0):
            calls.append(req.full_url)
            return io.BytesIO(zip_bytes)

        installed_path = update.install_transport(release, fake_open, place=place, bundled=self.root / "missing.exe")
        self.assertEqual(len(calls), 1)
        self.assertIsNotNone(installed_path)
        self.assertEqual(installed_path.read_bytes(), exe_bytes)
        self.assertTrue(update.transport_installed(release, place=place, bundled=self.root / "missing.exe"))
        self.assertEqual(update.transport_binary(place), installed_path)

        # Second call is a no-op.
        update.install_transport(release, fake_open, place=place, bundled=self.root / "missing.exe")
        self.assertEqual(len(calls), 1)

        update.mark_transport_failed(exe_sha, "offline", place)
        installed_path.write_bytes(b"broken")
        self.assertFalse(update.transport_installed(release, place, self.root / "missing.exe"))
        repaired = update.install_transport(release, fake_open, place, self.root / "missing.exe")
        self.assertEqual(repaired.read_bytes(), exe_bytes)
        self.assertIsNone(update.transport_failed(place))
        self.assertEqual(len(calls), 2)

        # Tampered exe content inside zip is rejected.
        bad_release = {
            "version": "1.40.1",
            "transport": {
                "url": "https://example.test/download/bad.zip",
                "size": len(zip_bytes),
                "sha256": zip_sha,
                "exe_sha256": "0" * 64,
            },
        }
        with self.assertRaises(ValueError):
            update.install_transport(bad_release, fake_open, place=place, bundled=self.root / "missing.exe")

    def test_build_ps1_pins_transport_version_independent_of_client_version(self):
        script = (ROOT / "packaging" / "windows" / "build.ps1").read_text(encoding="utf-8")
        marker = "if ($Transport) {"
        self.assertIn(marker, script)
        section = script.split(marker, 1)[1].split("if ($LASTEXITCODE) { throw \"rcedit transport failed\" }", 1)[0]
        self.assertIn("--set-file-version $trVersion --set-product-version $trVersion", section)
        self.assertNotIn("$Version", section)

    def test_prune_storage_cleans_old_updates_transports_tmps_and_crash_dumps(self):
        root = self.root / "state"
        app_dir = root / "app"
        for ver in ("1.40.8", "1.40.9", "1.40.10", "1.40.11"):
            d = app_dir / ver / "stzb_warroom"
            d.mkdir(parents=True)
            (d / "__main__.py").write_text("# ok", encoding="utf-8")
        (app_dir / "1.40.12.new").mkdir(parents=True)
        (app_dir / "current.json").write_text(json.dumps({"version": "1.40.11", "runtime": "r"}), encoding="utf-8")
        (app_dir / "current.json.tmp").write_text("partial", encoding="utf-8")
        (app_dir / "failed.json").write_text(json.dumps({"version": "1.40.9"}), encoding="utf-8")

        tr_dir = root / "transport"
        old_bytes = b"exe-old"
        cur_bytes = b"exe-cur"
        old_sha = hashlib.sha256(old_bytes).hexdigest()
        cur_sha = hashlib.sha256(cur_bytes).hexdigest()
        for sha, payload in ((old_sha, old_bytes), (cur_sha, cur_bytes)):
            slot_dir = tr_dir / sha[:16]
            slot_dir.mkdir(parents=True)
            (slot_dir / update.TRANSPORT_EXE).write_bytes(payload)
        (tr_dir / "cccc.new").mkdir(parents=True)
        (tr_dir / "current.json").write_text(json.dumps({"sha256": cur_sha, "file": update.TRANSPORT_EXE}), encoding="utf-8")
        (tr_dir / "failed.json.tmp").write_text("partial", encoding="utf-8")

        now = 2_000_000_000.0
        stale_tmp = root / "settings.json.tmp"
        fresh_tmp = root / "window.json.tmp"
        stale_tmp.write_text("x", encoding="utf-8")
        fresh_tmp.write_text("x", encoding="utf-8")
        os.utime(stale_tmp, (now - 1200, now - 1200))
        os.utime(fresh_tmp, (now - 30, now - 30))

        crash_dir = root / "window" / "Crashpad" / "reports"
        crash_dir.mkdir(parents=True)
        old_dmp = crash_dir / "old.dmp"
        new_dmp = crash_dir / "new.dmp"
        old_dmp.write_bytes(b"old")
        new_dmp.write_bytes(b"new")
        os.utime(old_dmp, (now - 8 * 86400, now - 8 * 86400))
        os.utime(new_dmp, (now - 3600, now - 3600))

        update.prune_storage(
            root,
            current_version="1.40.10",
            running_ver="1.40.10",
            active_transport=tr_dir / cur_sha[:16] / update.TRANSPORT_EXE,
            bundled_transport=self.root / "missing.exe",
            now=now,
        )
        # Keep currently running 1.40.10 and pending newer 1.40.11; remove 1.40.8, 1.40.9, .new, .tmp, stale failed.json
        self.assertTrue((app_dir / "1.40.10").is_dir())
        self.assertTrue((app_dir / "1.40.11").is_dir())
        self.assertFalse((app_dir / "1.40.8").exists())
        self.assertFalse((app_dir / "1.40.9").exists())
        self.assertFalse((app_dir / "1.40.12.new").exists())
        self.assertFalse((app_dir / "current.json.tmp").exists())
        self.assertFalse((app_dir / "failed.json").exists())

        # Transport keeps active/current slot only; old slot + .new + .tmp removed
        self.assertTrue((tr_dir / cur_sha[:16]).is_dir())
        self.assertFalse((tr_dir / old_sha[:16]).exists())
        self.assertFalse((tr_dir / "cccc.new").exists())
        self.assertFalse((tr_dir / "failed.json.tmp").exists())

        # Stale root tmp and >7d crash dump removed; fresh ones kept
        self.assertFalse(stale_tmp.exists())
        self.assertTrue(fresh_tmp.exists())
        self.assertFalse(old_dmp.exists())
        self.assertTrue(new_dmp.exists())

        # Once user installs a full package whose bundled transport matches current.json (and active is bundled),
        # the redundant incremental transport copy is also pruned.
        bundled = self.root / "bundled-transport.exe"
        bundled.write_bytes((tr_dir / cur_sha[:16] / update.TRANSPORT_EXE).read_bytes())
        update.prune_storage(
            root,
            current_version="1.40.12",
            running_ver=None,
            active_transport=bundled,
            bundled_transport=bundled,
            now=now,
        )
        self.assertFalse((app_dir / "current.json").exists())
        self.assertFalse((app_dir / "1.40.10").exists())
        self.assertFalse((app_dir / "1.40.11").exists())
        self.assertFalse((tr_dir / "current.json").exists())
        self.assertFalse((tr_dir / cur_sha[:16]).exists())


class UpdateSecurityTests(unittest.TestCase):
    def test_from_site_rejects_unsafe_filenames_and_schemes(self):
        good_sha = "a" * 64
        good_rel = {
            "version": "1.0.0",
            "full": {"file": "full-1.0.zip", "sha256": good_sha, "size": 100},
            "app": {"file": "app-1.0.zip", "sha256": good_sha, "size": 50},
        }
        parsed = update._from_site("https://stzb.nzery.dev/download/latest.json", good_rel)
        self.assertEqual(parsed["app"]["url"], "https://stzb.nzery.dev/download/app-1.0.zip")
        for bad in ("", "data:text/plain,abc", "file:///etc/passwd", "a/b.zip", "..\\x.zip", "app 1.zip"):
            bad_rel = {
                "version": "1.0.0",
                "full": {"file": bad, "sha256": good_sha, "size": 100},
            }
            with self.assertRaises(ValueError, msg=bad):
                update._from_site("https://stzb.nzery.dev/download/latest.json", bad_rel)

    def test_version_rejects_whitespace_and_garbage(self):
        self.assertEqual(update.version("1.40.58"), (1, 40, 58))
        for bad in ("1.2.3 ", " 1.2.3", "1.2.3\n", "1.2.a", "", None):
            self.assertEqual(update.version(bad), (), msg=repr(bad))

    def test_wireshark_url_rejects_untrusted_host(self):
        class FakeResp:
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def read(self, n=-1):
                return json.dumps({"url": "https://evil.example/ws.exe"}).encode()

        with unittest.mock.patch("stzb_warroom.update.site", return_value="https://stzb.nzery.dev"):
            self.assertEqual(update.wireshark_url(lambda req, timeout=15: FakeResp()),
                             "https://stzb.nzery.dev/download/Wireshark-x64.exe")

            class GoodResp(FakeResp):
                def read(self, n=-1):
                    return json.dumps({"url": "https://2.na.dl.wireshark.org/win64/Wireshark-4.4.exe"}).encode()

            self.assertEqual(update.wireshark_url(lambda req, timeout=15: GoodResp()),
                             "https://2.na.dl.wireshark.org/win64/Wireshark-4.4.exe")

    def test_redirect_handler_blocks_downgrade_and_foreign_host(self):
        import urllib.request
        handler = update._SafeUpdateRedirect()
        req = urllib.request.Request("https://stzb.nzery.dev/download/app.zip")
        with unittest.mock.patch("stzb_warroom.update.site", return_value="https://stzb.nzery.dev"):
            with self.assertRaises(ValueError):
                handler.redirect_request(req, None, 302, "Found", {}, "http://stzb.nzery.dev/download/app.zip")
            with self.assertRaises(ValueError):
                handler.redirect_request(req, None, 302, "Found", {}, "https://evil.example/app.zip")
            allowed = handler.redirect_request(req, None, 302, "Found", {}, "https://objects.githubusercontent.com/a/b.zip")
            self.assertEqual(allowed.full_url, "https://objects.githubusercontent.com/a/b.zip")

    def test_restricted_opener_preserves_caller_opener_and_headers(self):
        import urllib.error
        from stzb_warroom import api
        with unittest.mock.patch.object(api, "_find_transport_binary", return_value=None):
            srv = api.Server("https://api.nzery.dev")
        orig_handlers = list(srv.opener.handlers)
        safe_open = update._restricted_opener(srv.opener.open)
        safe_dir = safe_open.__self__
        self.assertIsNot(safe_dir, srv.opener)
        # Original server opener handlers must never have their .parent mutated.
        for h in orig_handlers:
            self.assertIs(h.parent, srv.opener)
        self.assertEqual(dict(safe_dir.addheaders), dict(srv.opener.addheaders))
        for bad_url in ("file:///etc/passwd", "data:text/plain,abc", "http://stzb.nzery.dev/download/latest.json"):
            with self.assertRaises(urllib.error.URLError, msg=bad_url):
                safe_open(bad_url, timeout=1)

    def test_launcher_is_pktmon_helper_check(self):
        lmod = launcher()
        with unittest.mock.patch.object(sys, "argv", ["stzb-warroom.exe", "pktmon-helper", "cfg.json"]):
            self.assertTrue(lmod._is_pktmon_helper())
        with unittest.mock.patch.object(sys, "argv", ["stzb-warroom.exe", "--background"]):
            self.assertFalse(lmod._is_pktmon_helper())


if __name__ == "__main__":
    unittest.main()
