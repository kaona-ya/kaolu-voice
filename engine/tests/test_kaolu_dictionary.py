"""An existing dictionary receives the current names of the apps once, without losing the user's choices."""

import sqlite3
import unittest

from engine.storage.db import INITIAL_DICTIONARY_SEED, rename_suite_words

NOW = "2026-01-01T00:00:00+00:00"


class KaoluDictionaryTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.execute(
            "CREATE TABLE dictionary (id TEXT PRIMARY KEY, word TEXT UNIQUE, replacement TEXT, category TEXT, "
            "source TEXT, frequency_used INTEGER, is_active INTEGER, created_at TEXT)")
        rows = [("1", "Kaona Flow", None, 1), ("2", "Kona Speech", "Kaona Speech", 1), ("3", "Kaona Lens", None, 0),
                ("4", "Zorblax", "Zorblax Pro", 1), ("5", "Kao Speak", None, 1),
                ("6", "Kaona Wheel", None, 1), ("7", "Kona Capture", "Kaona Capture", 1), ("8", "Kaolu Clip", None, 1), ("9", "clip", None, 1)]
        self.db.executemany("INSERT INTO dictionary VALUES (?, ?, ?, 'x', 'user', 3, ?, 'then')", rows)

    def tearDown(self):
        self.db.close()

    def row(self, word):
        return self.db.execute("SELECT * FROM dictionary WHERE word=?", (word,)).fetchone()

    def test_former_names_are_corrected_and_the_rest_is_kept(self):
        rename_suite_words(self.db, NOW)
        self.assertEqual(self.row("Kaona Flow")["replacement"], "Kaolu Voice")
        self.assertEqual(self.row("Kona Speech")["replacement"], "Kaolu Voice")
        self.assertEqual((self.row("Kaona Lens")["replacement"], self.row("Kaona Lens")["is_active"]), ("Kaolu Cam", 0))
        self.assertEqual(self.row("Kao Speak")["replacement"], "Kaolu Voice")
        self.assertEqual(self.row("Kaona Wheel")["replacement"], "Kaolu Ring")
        self.assertEqual(self.row("Kona Capture")["replacement"], "Kaolu Capture")
        self.assertEqual(self.row("Kaolu Clip")["replacement"], "Kaolu Capture")
        self.assertIsNone(self.row("clip")["replacement"], "an everyday word is not the name of an app")
        self.assertEqual(self.row("Zorblax")["replacement"], "Zorblax Pro")
        self.assertEqual(self.row("Kaolu Voice")["replacement"], None)
        self.assertIsNone(self.row("Kaona Studio"), "a word the user removed does not come back")
        self.assertEqual(self.row("Kaona Flow")["frequency_used"], 3)

    def test_a_second_run_changes_nothing(self):
        rename_suite_words(self.db, NOW)
        before = [tuple(r) for r in self.db.execute("SELECT * FROM dictionary ORDER BY word")]
        rename_suite_words(self.db, NOW)
        self.assertEqual(before, [tuple(r) for r in self.db.execute("SELECT * FROM dictionary ORDER BY word")])

    def test_seed_has_no_duplicate(self):
        words = [w.casefold() for w, _, _ in INITIAL_DICTIONARY_SEED]
        self.assertEqual(len(words), len(set(words)))


if __name__ == "__main__":
    unittest.main()
