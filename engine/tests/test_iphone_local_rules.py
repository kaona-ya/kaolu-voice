"""The iPhone app's local rules, read from the Swift source: everyday sentences keep every word."""
import json
import re
import unittest
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
SWIFT = ENGINE.parent / "apps/ios/Shared/KaonaSharedConfig.swift"
VECTORS = json.loads((Path(__file__).parent / "vectors" / "dictation_sentences.json").read_text(encoding="utf-8"))
ESCAPES = {"\\\\": "\\", '\\"': '"'}


def _swift_string(literal: str) -> str:
    return re.sub(r'\\\\|\\"', lambda m: ESCAPES[m.group(0)], literal)


def _rules():
    source = SWIFT.read_text(encoding="utf-8")
    body = source[source.index("func applyLocalKaonaRules") :]
    body = body[body.index("let replacements") : body.index("for (pattern, repl) in replacements")]
    pairs = re.findall(r'\("((?:[^"\\]|\\.)*)", "((?:[^"\\]|\\.)*)"\)', body)
    rules = []
    for pattern, replacement in pairs:
        pattern = _swift_string(pattern)
        flags = re.I if pattern.startswith("(?i)") else 0
        pattern = pattern[4:] if flags else pattern
        rules.append((re.compile(pattern, flags), re.sub(r"\$(\d)", r"\\\1", _swift_string(replacement))))
    return rules


def _words(text: str):
    return re.findall(r"[\w'’-]+", text.lower())


class IPhoneLocalRulesTests(unittest.TestCase):
    def apply(self, text):
        for pattern, replacement in self.rules:
            text = pattern.sub(replacement, text)
        return text.strip()

    @classmethod
    def setUpClass(cls):
        cls.rules = _rules()

    def test_everyday_sentences_keep_every_word(self):
        self.assertGreaterEqual(len(self.rules), 30, "rules found in the Swift source")
        sentences = VECTORS["keep"] + ["Nous nous voyons demain.", "Vous vous êtes trompés.", "Ben arrive demain à midi."]
        for sentence in sentences:
            with self.subTest(sentence=sentence):
                self.assertEqual(_words(self.apply(sentence)), _words(sentence))

    def test_a_name_that_starts_with_a_dot_keeps_its_space(self):
        self.assertEqual(self.apply("Ouvre le fichier .env et regarde ."), "Ouvre le fichier .env et regarde.")

    def test_hesitations_are_still_removed(self):
        for sentence, expected in [
            ("Euh, je voulais te dire merci.", "je voulais te dire merci"),
            ("On part heu demain.", "on part demain"),
            ("C'est, hum, compliqué.", "c'est compliqué"),
            ("C'est compliqué, quoi.", "c'est compliqué"),
            ("Ben oui, je viens.", "oui je viens"),
            ("Je suis dans dans la rue.", "je suis dans la rue"),
            ("Il est sur sur la table.", "il est sur la table"),
            ("Je je je suis là.", "je suis là"),
            ("Prends la la voiture.", "prends la voiture"),
        ]:
            with self.subTest(sentence=sentence):
                self.assertEqual(_words(self.apply(sentence)), _words(expected))


if __name__ == "__main__":
    unittest.main()
