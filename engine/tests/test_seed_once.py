"""Starter words, snippets and styles the user deleted do not come back. Temporary database."""
import tempfile
import unittest
from pathlib import Path

from engine.storage.db import DatabaseManager


class SeedOnceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "t.sqlite"

    def test_deleted_entries_stay_deleted_after_restart(self):
        db = DatabaseManager(self.path)
        word = db.list_dictionary()[0]
        snippet = db.list_snippets()[0]
        style = next(p for p in db.list_style_profiles() if p["id"] != "default")
        self.assertTrue(db.delete_dictionary_word(word["id"]))
        self.assertTrue(db.delete_snippet(snippet["id"]))
        self.assertTrue(db.delete_style_profile(style["id"]))
        db = DatabaseManager(self.path)
        self.assertNotIn(word["word"], [w["word"] for w in db.list_dictionary()])
        self.assertNotIn(snippet["trigger_phrase"], [s["trigger_phrase"] for s in db.list_snippets()])
        self.assertNotIn(style["id"], [p["id"] for p in db.list_style_profiles()])

    def test_emptied_lists_stay_empty(self):
        db = DatabaseManager(self.path)
        for item in db.list_dictionary():
            db.delete_dictionary_word(item["id"])
        for item in db.list_snippets():
            db.delete_snippet(item["id"])
        db = DatabaseManager(self.path)
        self.assertEqual((db.list_dictionary(), db.list_snippets()), ([], []))


if __name__ == "__main__":
    unittest.main()
