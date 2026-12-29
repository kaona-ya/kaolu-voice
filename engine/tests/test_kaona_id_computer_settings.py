"""Which AI corrects the words, and in which mode, is chosen on each computer. The account in memory: no network."""
import unittest
from unittest import mock

from engine.sync import kaona_id
from engine.tests.test_meetings_notes_choice import AccountTestCase, now_ms


class ComputerSettingsTests(AccountTestCase):
    def settings_sent(self):
        return {i["id"]: i for i in self.account.sent("setting")}

    def test_they_are_neither_sent_nor_taken(self):
        db, sync = self.computer()
        db.update_settings({"llm_provider": "gemini", "pipeline_mode": "hybrid_turbo"})
        for key, value in (("llm_provider", "openai"), ("pipeline_mode", "cloud_max"), ("ui_theme", "light")):
            self.account.put("setting", kaona_id._key_id(key), {"key": key, "value": value}, now_ms() + 1000)
        sync._sync_items("t")
        settings = db.get_settings()
        self.assertEqual((settings["llm_provider"], settings["pipeline_mode"]), ("gemini", "hybrid_turbo"))
        self.assertEqual(settings["ui_theme"], "light", "the other settings still follow the account")
        for key in kaona_id.COMPUTER_SETTINGS:
            self.assertNotIn(kaona_id._key_id(key), self.settings_sent())

    def test_a_computer_that_shared_them_sends_no_deletion(self):
        shared = kaona_id.SHARED_SETTINGS | set(kaona_id.COMPUTER_SETTINGS)
        with mock.patch.object(kaona_id, "SHARED_SETTINGS", shared):
            _, sync = self.computer()
            sync._sync_items("t")
        ids = {kaona_id._key_id(k) for k in kaona_id.COMPUTER_SETTINGS}
        self.assertLessEqual(ids, set(self.settings_sent()))
        self.account.received.clear()
        _, updated = self.computer()
        updated._sync_items("t")
        self.assertFalse(ids & set(self.settings_sent()))
        self.assertFalse(any(self.account.rows[("setting", i)]["deleted"] for i in ids))


if __name__ == "__main__":
    unittest.main()
