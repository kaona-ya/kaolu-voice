"""Everyday sentences through the local cleanup: what was said is what comes out. No model, audio or key."""
import json
import re
import unittest
from pathlib import Path

from engine.brain.prompts import apply_deterministic_rules

CASES = json.loads((Path(__file__).parent / "vectors" / "dictation_sentences.json").read_text(encoding="utf-8"))


def clean(text):
    # Spacing before "?" and "!" follows the French convention whatever the input: not a change of words.
    return re.sub(r"\s+(?=[?!])", "", apply_deterministic_rules(text, [], [])[0])


def expected(text):
    return re.sub(r"\s+(?=[?!])", "", text)


class DictationSentenceTests(unittest.TestCase):
    def test_enough_sentences(self):
        self.assertGreaterEqual(len(CASES["keep"]) + len(CASES["change"]), 200)

    def test_sentences_come_out_unchanged(self):
        for sentence in CASES["keep"]:
            with self.subTest(sentence=sentence):
                self.assertEqual(clean(sentence), expected(sentence))

    def test_hesitations_and_stutters_are_still_removed(self):
        for source, want in CASES["change"]:
            with self.subTest(source=source):
                self.assertEqual(clean(source), expected(want))

    def test_french_spacing_is_kept(self):
        for sentence in ("Tu fais quoi ?", "Il veut quoi ?", "Devine quoi !"):
            self.assertEqual(apply_deterministic_rules(sentence, [], [])[0], sentence)

    def test_decoder_loops_are_still_removed(self):
        self.assertEqual(clean("On arrive ce soir. Merci. Merci. Merci. Merci. Merci. Merci."), "On arrive ce soir.")
        self.assertEqual(clean("Closed Captioning, Closed Captioning, Closed Captioning"), "")

    def test_a_repeated_word_never_leaves_nothing(self):
        for word in ("Merci", "Oui", "Au revoir"):
            for times in range(2, 12):
                for sep in (" ", ", ", ". "):
                    with self.subTest(word=word, times=times, sep=sep):
                        self.assertIn(word.lower(), clean(sep.join([word] * times) + ".").lower())


if __name__ == "__main__":
    unittest.main()
