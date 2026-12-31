"""Restoring a backup: merging never puts an older version back, and nothing starts without the safety copy."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from engine.storage import vault_backup as vault
from engine.storage.db import DatabaseManager

BEFORE, BACKUP, AFTER = "2030-01-01T10:00:00+00:00", "2030-01-02T10:00:00+00:00", "2030-01-03T10:00:00Z"


class VaultRestoreTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        for name, value in (("AUDIO_DIR", self.root / "audio"), ("AUTO_SNAPSHOT_DIR", self.root / "snaps")):
            patch = mock.patch.object(vault, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        (self.root / "audio").mkdir()
        self.db = self.computer("a")

    def computer(self, name):
        return DatabaseManager(self.root / f"{name}.sqlite")

    def sql(self, db, query, *values):
        conn = db._connect()
        try:
            rows = [tuple(r) for r in conn.execute(query, values).fetchall()]
            conn.commit()
            return rows
        finally:
            conn.close()

    def note(self, db, note_id, text, when):
        db.upsert_note(text, title=note_id, note_id=note_id)
        self.sql(db, "UPDATE notes SET updated_at=? WHERE id=?", when, note_id)

    def meeting(self, db, title, lines, when):
        db.upsert_conference({
            "id": "m", "title": title, "participants": ["Vous"], "status": "completed", "full_transcript": "",
            "segments": [{"id": f"s{i}", "speaker": "Vous", "text": f"ligne {i}"} for i in range(lines)],
        })
        self.sql(db, "UPDATE conferences SET updated_at=? WHERE id='m'", when)

    def notes(self, db):
        return dict(self.sql(db, "SELECT id, content FROM notes"))

    def restore(self, db, raw, mode="merge"):
        return vault.restore_vault_backup(db, raw, mode)

    def test_merging_keeps_what_changed_after_the_backup(self):
        self.note(self.db, "n1", "ancien", BACKUP)
        self.note(self.db, "n2", "effacée ensuite", BACKUP)
        self.meeting(self.db, "Ancien titre", 3, BACKUP)
        raw = vault.create_vault_backup(self.db)[0]
        self.note(self.db, "n1", "nouveau", AFTER)
        self.note(self.db, "n3", "écrite ensuite", AFTER)
        self.sql(self.db, "DELETE FROM notes WHERE id='n2'")
        self.meeting(self.db, "Nouveau titre", 50, AFTER)
        self.assertTrue(self.restore(self.db, raw)["pre_restore_snapshot"])
        self.assertEqual(self.notes(self.db), {"n1": "nouveau", "n2": "effacée ensuite", "n3": "écrite ensuite"})
        found = self.db.get_conference("m")
        self.assertEqual((found["title"], len(found["segments"])), ("Nouveau titre", 50))

    def test_merging_takes_the_later_version_of_the_backup(self):
        other = self.computer("b")
        self.note(other, "n1", "ancien", BEFORE)
        self.meeting(other, "Ancien titre", 3, BEFORE)
        self.note(self.db, "n1", "plus récent", BACKUP)
        self.meeting(self.db, "Titre récent", 9, BACKUP)
        self.sql(other, "UPDATE conferences SET audio_path='audio/m.wav'")
        self.restore(other, vault.create_vault_backup(self.db)[0])
        self.assertEqual(self.notes(other), {"n1": "plus récent"})
        self.assertEqual(len(other.get_conference("m")["segments"]), 9)
        self.assertEqual(other.get_conference("m")["audio_path"], "audio/m.wav")

    def test_words_changed_here_stay_and_a_new_computer_takes_the_backup(self):
        starter = self.sql(self.db, "SELECT word FROM dictionary WHERE source='seed' ORDER BY word")[0][0]
        style = self.sql(self.db, "SELECT id FROM style_profiles ORDER BY id")[0][0]
        self.db.upsert_dictionary_word("camillou", "Camillou")
        self.sql(self.db, "UPDATE dictionary SET replacement='Réglé' WHERE word=?", starter)
        self.sql(self.db, "UPDATE style_profiles SET tone_prompt='Mon ton', updated_at=? WHERE id=?", BEFORE, style)
        raw = vault.create_vault_backup(self.db)[0]
        words = "SELECT replacement FROM dictionary WHERE word=? COLLATE NOCASE"
        tone = "SELECT tone_prompt FROM style_profiles WHERE id=?"

        new = self.computer("b")
        self.restore(new, raw)
        self.assertEqual(self.sql(new, words, "camillou"), [("Camillou",)])
        self.assertEqual(self.sql(new, words, starter), [("Réglé",)])
        self.assertEqual(self.sql(new, tone, style), [("Mon ton",)])

        self.sql(self.db, "UPDATE dictionary SET replacement='Camille' WHERE word='camillou'")
        self.restore(self.db, raw)
        self.assertEqual(self.sql(self.db, words, "camillou"), [("Camille",)])

    def test_replacing_goes_back_to_the_backup(self):
        self.note(self.db, "n1", "ancien", BACKUP)
        raw = vault.create_vault_backup(self.db)[0]
        self.note(self.db, "n1", "nouveau", AFTER)
        self.note(self.db, "n3", "écrite ensuite", AFTER)
        self.restore(self.db, raw, "replace")
        self.assertEqual(self.notes(self.db), {"n1": "ancien"})

    def test_nothing_changes_without_the_safety_copy(self):
        self.note(self.db, "n1", "ancien", BACKUP)
        raw = vault.create_vault_backup(self.db)[0]
        self.note(self.db, "n1", "nouveau", AFTER)
        for mode in ("merge", "replace"):
            with mock.patch.object(vault, "_create_pre_restore_snapshot", return_value=None):
                with self.assertRaises(RuntimeError):
                    self.restore(self.db, raw, mode)
        self.assertEqual(self.notes(self.db), {"n1": "nouveau"})


if __name__ == "__main__":
    unittest.main()
