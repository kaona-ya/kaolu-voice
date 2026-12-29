"""The names of the project folders join the dictionary on an administrator's account only."""
import ast
import asyncio
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from engine import mobile_gateway
from engine.shared import workspace

MAIN = Path(mobile_gateway.__file__).with_name("main.py")


def check_update_handler(coordinator, sync):
    """The handler of engine/main.py (too heavy to import in a test), with this coordinator."""
    tree = ast.parse(MAIN.read_text(encoding="utf-8"))
    node = next(n for n in tree.body if getattr(n, "name", "") == "api_check_update")
    node.decorator_list = []
    scope = {
        "coordinator": coordinator, "kaona_id_sync": sync, "KAONA_VERSION": "1.0.0", "KAONA_BUILD_TAG": "test",
        "add_project_names": workspace.add_project_names,
    }
    exec(compile(ast.Module([node], []), str(MAIN), "exec"), scope)
    return scope["api_check_update"]


class ProjectNamesTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        for name in ("Atelier Bleu", "carnet", ".cache", "_old", "ab"):
            (self.root / name).mkdir()
        (self.root / "notes.txt").write_text("x", encoding="utf-8")
        patch = mock.patch.object(workspace, "discover_project_roots", lambda extra=None: [self.root])
        patch.start()
        self.addCleanup(patch.stop)
        self.words = [{"word": "Carnet"}]
        self.db = mock.Mock()
        self.db.get_settings.return_value = {}
        self.db.list_dictionary.side_effect = lambda: list(self.words)
        self.db.upsert_dictionary_word.side_effect = lambda **w: self.words.append(w)

        async def check(strict_local_only=False):
            return {"update_available": False}

        self.coordinator = SimpleNamespace(db=self.db, updater=SimpleNamespace(check_for_updates=check))

    def ask(self, sync):
        return asyncio.run(check_update_handler(self.coordinator, sync)())

    def test_nobody_else_gets_them(self):
        for sync in (None, mock.Mock(status=lambda: {"is_admin": False})):
            out = self.ask(sync)
            self.assertEqual(out["synced_projects"], 0)
            self.assertNotIn("Dictionnaire", out["message"])
        self.db.upsert_dictionary_word.assert_not_called()

    def test_an_administrator_gets_the_new_ones_once(self):
        admin = mock.Mock(status=lambda: {"is_admin": True})
        self.assertEqual(self.ask(admin)["synced_projects"], 1)
        self.assertEqual([w["word"] for w in self.words], ["Carnet", "Atelier Bleu"])
        self.assertEqual(self.words[1]["source"], "workspace_sync")
        self.assertEqual(self.ask(admin)["synced_projects"], 0)


if __name__ == "__main__":
    unittest.main()
