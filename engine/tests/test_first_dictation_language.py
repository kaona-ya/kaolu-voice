"""The dictation language of a new install never forces English on somebody who speaks another language."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from engine.storage import db as storage


class FirstDictationLanguageTests(unittest.TestCase):
    def language_on(self, system):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(
            storage, "detect_system_ui_language", return_value={"language": system, "raw_locale": system, "source": "test"}
        ):
            return storage.DatabaseManager(Path(tmp) / "t.sqlite").get_settings()["whisper_language"]

    def test_the_language_is_heard_unless_the_system_is_french(self):
        self.assertEqual(self.language_on("en"), "auto")
        self.assertEqual(self.language_on("es"), "auto")
        self.assertEqual(self.language_on("fr"), "fr+en")

    def test_a_chosen_language_stays_after_a_restart(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "t.sqlite"
            storage.DatabaseManager(path).update_settings({"whisper_language": "en"})
            self.assertEqual(storage.DatabaseManager(path).get_settings()["whisper_language"], "en")


if __name__ == "__main__":
    unittest.main()
