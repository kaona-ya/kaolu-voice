"""Variants learned from verified corrections. Temporary database, no audio, no network."""
import inspect
import sys
import tempfile
import unittest
from pathlib import Path

from engine.brain.learned_variants import (
    ambiguity,
    confirmable_pair,
    learning_mode,
    observe_correction,
    similarity,
    sounds_alike,
)
from engine.shared.cursor_text import _is_valid_correction_pair
from engine.storage.db import DEFAULT_SETTINGS, DatabaseManager


class LearnedVariantTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = DatabaseManager(Path(self.tmp.name) / "test.db")
        self.db.upsert_dictionary_word("BrumeLink", source="manual")
        self.settings = dict(DEFAULT_SETTINGS)

    def tearDown(self):
        self.tmp.cleanup()

    def observe(self, dictation_id, original="Brumelinc", corrected="BrumeLink", verified=True, **settings):
        return observe_correction(self.db, {**self.settings, **settings}, original, corrected, dictation_id, verified)

    def rule(self, word):
        return next((r for r in self.db.list_dictionary() if r["word"].casefold() == word.casefold()), None)

    def test_pair_shape(self):
        self.assertTrue(_is_valid_correction_pair("Brumelinc", "BrumeLink"))
        self.assertTrue(sounds_alike("Brumelinc", "BrumeLink"))
        self.assertTrue(sounds_alike("Brume Link", "BrumeLink"))
        rows = self.db.list_dictionary()
        self.assertEqual(confirmable_pair("Brumelinc.", "BrumeLink", rows), ("Brumelinc", "BrumeLink"))
        for old, new in (
            ("Brumelinc", "Inconnu"),        # target not in the dictionary
            ("mardi", "BrumeLink"),          # function word or date
            ("Brumelinc2", "BrumeLink"),     # numbers
            ("site.com/x", "BrumeLink"),     # paths and addresses
            ("Banane", "BrumeLink"),         # does not sound alike
            ("BrumeLink", "BrumeLink"),
        ):
            with self.subTest(old=old, new=new):
                self.assertIsNone(confirmable_pair(old, new, rows))

    def test_two_dictations_activate_the_rule(self):
        self.assertEqual(self.observe("d1")["status"], "counting")
        self.assertIsNone(self.rule("Brumelinc"))
        outcome = self.observe("d2")
        self.assertEqual(outcome["status"], "learned")
        saved = outcome["rule"]
        self.assertEqual((saved["word"], saved["replacement"], saved["source"]), ("Brumelinc", "BrumeLink", "auto_learn"))
        self.assertEqual(self.db.list_variant_observations(), [])

    def test_same_dictation_counts_once(self):
        # Field observer, then a history edit, then a second click: one dictation.
        self.assertEqual(self.observe("d1")["status"], "counting")
        for _ in range(3):
            self.assertIsNone(self.observe("d1"))
        self.assertEqual(self.db.list_variant_observations()[0]["confirmations"], 1)
        self.assertEqual(self.observe("d2")["status"], "learned")

    def test_one_dictation_never_makes_two_observations(self):
        # Two different corrections inside the same dictation: only the first one is counted.
        self.db.upsert_dictionary_word("BrumeSync", source="manual")
        self.assertIsNotNone(self.observe("d1"))
        self.assertIsNone(self.observe("d1", original="Brumesinc", corrected="BrumeSync"))
        self.assertIsNone(self.observe("d1", original="brumelinc"))
        rows = self.db.list_variant_observations()
        self.assertEqual([(r["original"], r["confirmations"]) for r in rows], [("Brumelinc", 1)])
        conn = self.db._connect()
        try:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM variant_dictations WHERE dictation_id='d1'").fetchone()[0], 1)
        finally:
            conn.close()
        # An older dictation edited again later still counts once.
        self.observe("d2", original="Brumesinc", corrected="BrumeSync")
        self.assertIsNone(self.observe("d1", original="Brumesinc", corrected="BrumeSync"))
        self.assertIsNone(self.rule("Brumesinc"))

    def test_unverified_or_disabled_never_counts(self):
        self.assertIsNone(self.observe("d1", verified=False))
        self.assertIsNone(self.observe("d2", verified=False))
        self.assertIsNone(self.observe(None))
        self.assertIsNone(self.observe("d3", variant_learning="off"))
        self.assertIsNone(self.observe("d4", auto_learn_dictionary=False))
        self.assertEqual(self.db.list_variant_observations(), [])

    def test_modes(self):
        self.assertEqual(learning_mode(DEFAULT_SETTINGS), "auto")
        self.assertEqual(learning_mode({"variant_learning": "manual"}), "manual")
        self.assertEqual(learning_mode({"variant_learning": "n'importe"}), "auto")
        self.assertEqual(learning_mode({"variant_learning": "auto", "auto_learn_dictionary": False}), "off")

    def test_manual_mode_waits_for_validation(self):
        self.observe("d1", variant_learning="manual")
        outcome = self.observe("d2", variant_learning="manual")
        self.assertEqual((outcome["status"], outcome["reason"]), ("pending", "manual_mode"))
        self.assertIsNone(self.rule("Brumelinc"))
        pending = self.db.list_variant_observations()
        self.assertEqual((pending[0]["status"], pending[0]["confirmations"]), ("pending", 2))
        # A third dictation does not activate it either.
        self.assertEqual(self.observe("d3", variant_learning="manual")["status"], "pending")
        self.assertIsNone(self.rule("Brumelinc"))

    def test_ambiguous_pairs_wait_for_validation(self):
        rows = self.db.list_dictionary()
        self.assertEqual(ambiguity("Brumelinc", "BrumeLink", rows), "")
        self.assertEqual(ambiguity("Brume Link", "BrumeLink", rows), "")
        self.assertEqual(ambiguity("Brumelix", "BrumeLink", rows), "loosely_similar")
        self.assertEqual(ambiguity("Brumelinc", "BrumeLink", rows, conflicted=True), "conflicting_targets")
        self.assertEqual(ambiguity("Brumelinc", "BrumeLink", rows, uses=3), "word_in_use")
        self.db.upsert_dictionary_word("BrumeLinx", source="manual")
        self.assertEqual(ambiguity("Brumelinc", "BrumeLink", self.db.list_dictionary()), "several_targets")

    def test_loosely_similar_pair_stays_pending(self):
        self.assertTrue(0.80 <= similarity("Brumelix", "BrumeLink") < 0.85)
        self.observe("d1", original="Brumelix")
        outcome = self.observe("d2", original="Brumelix")
        self.assertEqual((outcome["status"], outcome["reason"]), ("pending", "loosely_similar"))
        self.assertIsNone(self.rule("Brumelix"))

    def test_word_kept_elsewhere_stays_pending(self):
        # The heard form is a word the user keeps in other dictations: replacing it may change meaning.
        for i in range(3):
            self.db.add_history_entry({"id": f"h{i}", "raw_text": "x", "polished_text": f"Le Brumelinc numéro {i} reste."})
        self.observe("d1")
        outcome = self.observe("d2")
        self.assertEqual((outcome["status"], outcome["reason"]), ("pending", "word_in_use"))

    def test_conflicting_targets_stay_pending(self):
        # Same heard form, corrected two different ways: never activated alone.
        self.db.upsert_dictionary_word("BrumeSync", source="manual")
        self.assertEqual(self.observe("d1", corrected="BrumeSync")["status"], "counting")
        self.observe("d2")
        outcome = self.observe("d3")
        self.assertEqual((outcome["status"], outcome["reason"]), ("pending", "conflicting_targets"))

    def test_negations_numbers_and_function_words_are_never_learned(self):
        self.db.upsert_dictionary_word("Jamaïque", source="manual")
        for old in ("jamais", "pas", "deux", "Brumelinc 2"):
            with self.subTest(old=old):
                self.assertIsNone(self.observe(f"n-{old}", original=old, corrected="Jamaïque"))
                self.assertIsNone(self.observe(f"m-{old}", original=old, corrected="Jamaïque"))

    def test_validate_or_refuse_a_pending_variant(self):
        self.observe("d1", variant_learning="manual")
        self.observe("d2", variant_learning="manual")
        self.db.reject_variant("Brumelinc")
        self.assertEqual(self.db.list_variant_observations(), [])
        self.assertIsNone(self.observe("d3"))
        self.assertIsNone(self.observe("d4"))
        self.assertIsNone(self.rule("Brumelinc"))

    def test_manual_entry_wins_even_when_disabled(self):
        manual = self.db.upsert_dictionary_word("Brumelinc", replacement="Brumelinc Pro", source="manual")
        conn = self.db._connect()
        try:
            conn.execute("UPDATE dictionary SET is_active=0 WHERE id=?", (manual["id"],))
            conn.commit()
        finally:
            conn.close()
        self.observe("d1")
        self.assertIsNone(self.observe("d2"))
        row = self.rule("Brumelinc")
        self.assertEqual((row["replacement"], row["source"], row["is_active"]), ("Brumelinc Pro", "manual", 0))

    def test_other_target_starts_over(self):
        self.db.upsert_dictionary_word("BrumeSync", source="manual")
        self.observe("d1")
        self.observe("d2", original="Brumelinc", corrected="BrumeSync")
        self.assertEqual(self.db.list_variant_observations()[0]["confirmations"], 1)

    def test_forget_resets_the_counter(self):
        self.observe("d1")
        self.assertEqual(self.db.forget_variant_observations("BRUMELINC"), 1)
        self.assertEqual(self.observe("d2")["status"], "counting")
        self.assertEqual(self.observe("d3")["status"], "learned")

    def test_undoing_a_learned_rule_refuses_it_for_good(self):
        self.observe("d1")
        saved = self.observe("d2")["rule"]
        self.assertTrue(self.db.delete_dictionary_word(saved["id"]))
        for i in range(3, 7):
            self.assertIsNone(self.observe(f"d{i}"))
        self.assertIsNone(self.rule("Brumelinc"))

    def test_deleting_a_manual_entry_only_resets(self):
        manual = self.db.upsert_dictionary_word("Brumelinc", replacement="BrumeLink", source="manual")
        self.assertTrue(self.db.delete_dictionary_word(manual["id"]))
        self.assertEqual(self.observe("d1")["status"], "counting")

    def test_learned_rule_can_be_edited_or_disabled(self):
        self.observe("d1")
        saved = self.observe("d2")["rule"]
        self.db.upsert_dictionary_word("Brumelinc", replacement="BrumeLink Pro", source="manual")
        row = self.rule("Brumelinc")
        self.assertEqual((row["id"], row["replacement"]), (saved["id"], "BrumeLink Pro"))
        self.assertEqual(self.db.set_dictionary_active(saved["id"], False)["is_active"], 0)
        # Paused, the word stays reserved: two more corrections do not bring it back.
        self.assertIsNone(self.observe("d3"))
        self.assertIsNone(self.observe("d4"))
        self.assertEqual(self.rule("Brumelinc")["is_active"], 0)
        self.assertEqual(self.db.set_dictionary_active(saved["id"], True)["is_active"], 1)

    @unittest.skipUnless(sys.platform == "win32", "Windows")
    def test_only_the_field_layer_is_verified(self):
        from engine.win32 import injector
        src = inspect.getsource(injector._observe_post_dictation_corrections)
        self.assertEqual(src.count("verified=True"), 1)
        self.assertLess(src.index("verified=True"), src.index("Layer 2"))


    def test_learned_rule_spares_addresses_and_paths(self):
        from engine.brain.prompts import apply_deterministic_rules
        rows = [dict(word="Brumelinc", replacement="BrumeLink", is_active=1, source="auto_learn")]
        for text, expected in (
            ("J'utilise Brumelinc.", "J'utilise BrumeLink."),
            ("Brumelinc, puis rien.", "BrumeLink, puis rien."),
            ("Va sur brumelinc.org pour voir.", "Va sur brumelinc.org pour voir."),
            ("Le fichier /x/Brumelinc.txt reste.", "Le fichier /x/Brumelinc.txt reste."),
            ("Écris à contact@brumelinc demain.", "Écris à contact@brumelinc demain."),
        ):
            with self.subTest(text=text):
                self.assertEqual(apply_deterministic_rules(text, rows, [])[0], expected)


if __name__ == "__main__":
    unittest.main()
