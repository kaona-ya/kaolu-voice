"""The Android app's local rules, read from the Kotlin source: everyday sentences stay whole."""
import json
import re
import unittest
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
KOTLIN = ENGINE.parent / "apps/android/app/src/main/java/fr/lucasmoreau/kaonaspeech/KaonaSpeechEngine.kt"
KEEP = json.loads((Path(__file__).parent / "vectors" / "dictation_sentences.json").read_text(encoding="utf-8"))["keep"]


class AndroidLocalRulesTests(unittest.TestCase):
    def test_everyday_sentences_stay_whole(self):
        source = KOTLIN.read_text(encoding="utf-8")
        body = source[source.index("fun applyLocalKaonaRules") : source.index("fun detectAutoLearnCandidate")]
        rules = [(re.compile(p), r) for p, r in re.findall(r'Regex\("""\(\?i\)(.*?)"""\) to "([^"]*)"', body)]
        rules = [(re.compile(p.pattern, re.I), r) for p, r in rules]
        self.assertGreaterEqual(len(rules), 15, "rules found in the Kotlin source")
        sentences = KEEP + ["Nous nous voyons demain.", "Vous vous êtes trompés."]
        for sentence in sentences:
            out = sentence
            for pattern, replacement in rules:
                out = pattern.sub(replacement, out)
            with self.subTest(sentence=sentence):
                self.assertEqual(out, sentence)


if __name__ == "__main__":
    unittest.main()
