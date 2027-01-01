"""Folders and keyring entries around the change of name: same rule as electron/app-paths.cjs."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

from engine import app_paths, security
from engine.brand import FOLDER, SLUG

CJS = Path(__file__).resolve().parents[2] / "apps" / "desktop" / "electron" / "app-paths.cjs"


class Folders(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.home = Path(self._tmp.name)
        self.env = {"LOCALAPPDATA": str(self.home / "L"), "APPDATA": str(self.home / "R")}

    def tearDown(self):
        self._tmp.cleanup()

    def _vault(self, name):
        folder = name.folder if sys.platform in ("win32", "darwin") else name.unix
        return app_paths._bases(sys.platform, self.env, self.home)[0] / folder

    def _dirs(self):
        return app_paths.vault_dir(env=self.env, home=self.home), app_paths.token_dir(env=self.env, home=self.home)

    def test_folder_given_by_the_interface(self):
        former = self._vault(app_paths.FORMER[1])
        former.mkdir(parents=True)
        (former / "kept").write_text("x")
        given = self.home / "Own" / FOLDER
        self.env["KAONA_VAULT_DIR"] = str(given)
        self.assertEqual(self._dirs(), (given, given))

    def test_former_folder_until_the_migration_is_complete(self):
        fresh = self._dirs()
        former = self._vault(app_paths.FORMER[1])
        former.mkdir(parents=True)
        self.assertEqual(self._dirs(), fresh, "an empty folder does not count")
        (former / "secrets.dpapi").write_text("x")
        self.assertEqual(self._dirs()[0], former)
        fresh[0].mkdir(parents=True)
        (fresh[0] / "install-language.txt").write_text("1036")
        self.assertEqual(self._dirs()[0], former)
        (fresh[0] / app_paths.MARKER).write_text("{}")
        self.assertEqual(self._dirs(), fresh)

    @unittest.skipUnless(shutil.which("node"), "node")
    def test_same_answer_as_the_interface(self):
        app_data = app_paths._bases(sys.platform, self.env, self.home)[2]
        script = (
            f"const r=require({json.dumps(str(CJS))}).resolvePaths({{home:{json.dumps(str(self.home))},"
            f"env:{json.dumps(self.env)},appData:{json.dumps(str(app_data))}}});"
            "console.log(JSON.stringify([r.vault,r.token]))"
        )

        def check():
            out = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True).stdout
            self.assertEqual(json.loads(out), [str(p) for p in self._dirs()])

        check()
        interface = app_data / "Kaona Speech"
        interface.mkdir(parents=True)
        (interface / "Preferences").write_text("{}")
        check()
        kao, kaona = (self._vault(f) for f in app_paths.FORMER)

        def used(vault, seconds):
            db = vault / app_paths._DATABASE
            db.parent.mkdir(parents=True, exist_ok=True)
            db.write_text("x")
            os.utime(db, (seconds, seconds))

        used(kaona, 1000)
        check()
        used(kao, 2000)
        check()
        self.assertEqual(self._dirs()[0], kaona, "Kao Speak had not finished its migration")
        (kao / app_paths.MARKER).write_text("{}")
        check()
        self.assertEqual(self._dirs()[0], kao)
        used(kaona, 3000)
        check()
        self.assertEqual(self._dirs()[0], kaona, "used again since")
        current = kao.with_name(FOLDER if sys.platform in ("win32", "darwin") else SLUG)
        current.mkdir(parents=True)
        (current / app_paths.MARKER).write_text("{}")
        check()

    def test_token_also_written_where_older_programs_read_it(self):
        current, older, oldest = (self.home / n for n in ("now", "before", "long before"))
        older.mkdir()
        oldest.mkdir()
        with mock.patch.dict("os.environ", {}, clear=False) as env, \
                mock.patch.object(app_paths, "token_dir", return_value=current), \
                mock.patch.object(app_paths, "former_token_dirs", return_value=[older, oldest]):
            env.pop("KAONA_TOKEN_FILE", None)
            security.write_token_file("secret-token")
            for folder in (current, older, oldest):
                self.assertEqual((folder / "engine-token").read_text(), "secret-token")
            security.remove_token_file("secret-token")
        self.assertEqual([*current.iterdir(), *older.iterdir(), *oldest.iterdir()], [])


class Keyring(unittest.TestCase):
    def setUp(self):
        self.store = {}
        fake = types.ModuleType("keyring")
        fake.get_password = lambda service, entry: self.store.get((service, entry))
        fake.set_password = lambda service, entry, value: self.store.__setitem__((service, entry), value)
        self.fake = fake
        patcher = mock.patch.dict(sys.modules, {"keyring": fake})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_secret_of_the_former_name_is_copied_and_kept(self):
        self.store[("Kaona Speech", "api-keys")] = "k"
        self.assertEqual(app_paths.keyring_get("api-keys"), "k")
        self.assertEqual(self.store, {("Kaona Speech", "api-keys"): "k", ("Kaolu Voice", "api-keys"): "k"})
        app_paths.keyring_set("api-keys", "new")
        self.assertEqual(app_paths.keyring_get("api-keys"), "new")
        self.assertIsNone(app_paths.keyring_get("other"))

    def test_secret_of_the_name_in_use_wins_over_an_older_one(self):
        self.store[("Kaona Speech", "api-keys")] = "old"
        self.store[("Kao Speak", "api-keys")] = "new"
        kao, kaona = app_paths.FORMER
        for source, expected in ((kao, "new"), (kaona, "old")):
            self.store.pop(("Kaolu Voice", "api-keys"), None)
            with mock.patch.object(app_paths, "_resolve", return_value=types.SimpleNamespace(source=source)):
                self.assertEqual(app_paths.keyring_get("api-keys"), expected)

    def test_locked_keyring_is_an_error_not_an_absent_secret(self):
        def locked(service, _entry):
            if service == "Kaona Speech":
                raise RuntimeError("locked")

        self.fake.get_password = locked
        with self.assertRaises(RuntimeError):
            app_paths.keyring_get("vault_master_key_v1")
        self.assertEqual(self.store, {})


if __name__ == "__main__":
    unittest.main()
