"""Fiche 02 : la dictée ne remplace jamais un nom de la suite Kaona par un autre."""

import unittest

from engine.brain.lexicon import lexicon_engine

SUITE = ["Kaolu Suite", "Kaolu Lab", "Kaolu Sample", "Kaolu Voice", "Kaolu Files", "Kaolu Cam", "Kaolu Player",
         "Kaolu Capture", "Kaolu Ring", "Kaolu Clipboard", "Kaolu Account", "Kaolu ID"]
FORMER = {"Kaona Flow": "Kaolu Voice", "Kaona Speech": "Kaolu Voice", "Kaona Studio": "Kaolu Suite", "Kaona OS": "Kaolu Suite",
          "Kaona Frame": "Kaolu Lab", "Kaona Darkroom": "Kaolu Lab", "Kaona Lens": "Kaolu Cam", "Kaona Player": "Kaolu Player",
          "Kaona Files": "Kaolu Files", "Kaona Capture": "Kaolu Capture", "Kaona Wheel": "Kaolu Ring",
          "Kao Clip": "Kaolu Capture", "Kao Wheel": "Kaolu Ring", "Kaolu Clip": "Kaolu Capture", "Kaolu Wheel": "Kaolu Ring"}


def fix(text: str) -> str:
    return lexicon_engine.fix_brand_compounds_and_context(text)[0]


class SuiteNamesTests(unittest.TestCase):
    def test_every_suite_name_is_kept(self):
        for name in SUITE:
            self.assertEqual(fix(name), name)
            self.assertEqual(fix(f"ouvre {name} maintenant"), f"ouvre {name} maintenant")

    def test_files_never_becomes_lens_and_back(self):
        self.assertEqual(fix("dans Kaolu Files je range le PDF"), "dans Kaolu Files je range le PDF")
        self.assertEqual(fix("Kaolu Cam et Kaolu Files"), "Kaolu Cam et Kaolu Files")
        self.assertEqual(fix("kaona files"), "Kaolu Files")
        self.assertNotIn("Lens", fix("kaona files"))
        self.assertNotIn("Files", fix("kaona lens"))

    def test_former_names_give_the_current_ones(self):
        for former, name in FORMER.items():
            self.assertEqual(fix(former), name)
            self.assertEqual(fix(f"ouvre {former} maintenant"), f"ouvre {name} maintenant")

    def test_other_words_after_the_brand_are_kept(self):
        for text in ("Kao Corporation", "la marque Kao est connue", "Kaolu Rien", "Kaolu est prêt", "ce que Kaolu voit", "Kaolu Lac", "Kaona, ouvre la porte", "Kaonaya"):
            self.assertEqual(fix(text), text)

    def test_misheard_brand_and_names_of_the_previous_suite(self):
        for heard, name in {"Kaolou Voice": "Kaolu Voice", "caolu player": "Kaolu Player", "Kao lu Cam": "Kaolu Cam",
                            "Kao Speak": "Kaolu Voice", "Kao Lens": "Kaolu Cam", "Kao Lab": "Kaolu Lab",
                            "Kaona Voice": "Kaolu Voice"}.items():
            self.assertEqual(fix(heard), name)

    def test_sample_and_lab_are_two_apps(self):
        for heard in ("Kaolu Sample", "kaolu sample", "Kaona Sample", "Kaona Sampo", "Kaona Semple"):
            self.assertEqual(fix(f"ouvre {heard} maintenant"), "ouvre Kaolu Sample maintenant")
        self.assertEqual(fix("Kaolu Sample et Kaolu Lab"), "Kaolu Sample et Kaolu Lab")

    def test_wheel_is_not_reel(self):
        self.assertEqual(fix("Kaolu Wheel"), "Kaolu Ring")

    def test_everyday_words_are_not_the_apps(self):
        for text in ("Kaolu n'entend rien", "avec Kaolu rien ne change", "un clip pour Kaolu", "la capture est floue",
                     "tourne la molette, the wheel", "Kaolu Clipboard"):
            self.assertEqual(fix(text), text)

    def test_misheard_flow_still_snaps(self):
        self.assertEqual(fix("Kaona Flot"), "Kaolu Voice")


if __name__ == "__main__":
    unittest.main()
