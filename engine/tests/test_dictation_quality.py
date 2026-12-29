"""Offline dictation regressions. No model download, audio capture or API key."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

from engine.brain.asr_whisper import LocalWhisperEngine
from engine.brain.french_dictation import repair_french, faithful_local_result
from engine.brain.llm_polish import LLMPolishEngine, _needs_smart_compaction
from engine.brain.prompts import build_kaona_system_prompt, build_whisper_prompt_and_hotwords


class VocabularyTests(unittest.TestCase):
    def test_budget_and_context(self):
        rows = [dict(word=f"Terme{i}", frequency_used=i) for i in range(100)]
        rows += [
            dict(word="alias", replacement="Zelvoro", category="Studio"),
            dict(word="Novelys", source="auto_learn"),
            dict(word="ProjetX", source="workspace_sync"),
            dict(word="Inactif", is_active=0, frequency_used=999),
            dict(word="Trop de mots ici"),
        ]
        _, words = build_whisper_prompt_and_hotwords(rows, ["Terme1", "NOVELYS", "Fenêtre"], "Studio")
        terms = words.split(", ")
        self.assertEqual(len(terms), 26)
        self.assertEqual(len(set(words.casefold().split(", "))), 26)
        self.assertTrue({"Zelvoro", "Novelys", "ProjetX", "Terme1", "Terme99", "Fenêtre"} <= set(terms))
        self.assertFalse({"Inactif", "alias", "Trop de mots ici"} & set(terms))

    def test_personal_words_without_context(self):
        _, words = build_whisper_prompt_and_hotwords([
            dict(word="Zelvoro", source="manual"), dict(word="Novelys", source="auto_learn")
        ])
        self.assertEqual(words.split(", ")[:2], ["Zelvoro", "Novelys"])

    def test_compact_prompt(self):
        args = ([dict(word="Zelvoro")], [], {"tone_prompt": "Tutoyer"}, {"app_name": "Studio"})
        prompt = build_kaona_system_prompt(*args, compact_local=True, before_text="Avant")
        for term in ("Zelvoro", "Studio", "Tutoyer", "Avant"):
            self.assertIn(term, prompt)
        self.assertLess(len(prompt), len(build_kaona_system_prompt(*args)) // 2)


class CleanupTests(unittest.TestCase):
    def setUp(self):
        self.engine = LLMPolishEngine.__new__(LLMPolishEngine)
        self.engine._call_ollama = Mock(return_value="On se voit jeudi à 15 heures.")

    def clean(self, text, **settings):
        config = {"llm_provider": "ollama", "strict_local_only": True, **settings}
        return self.engine.polish(text, None, [], [], {}, {}, config, {})

    def test_short_correction_survives_truncation_guard(self):
        text = "On se voit mardi, non jeudi, à 15 heures."
        result = self.clean(text)
        self.assertEqual(result[0], "On se voit jeudi à 15 heures.")
        self.assertEqual(result[2], "turbo_local")
        self.engine._call_ollama.assert_not_called()
        self.assertEqual(self.engine._guard_against_truncation(text, "Jeudi.", False, True), text)

    def test_local_repair_without_model(self):
        for source, expected in [
            ("Je veux 15, pardon 50 licences.", "Je veux 50 licences."),
            ("Je veux quinze, pardon cinquante licences.", "Je veux cinquante licences."),
            ("Envoie le devis à Paul, enfin non, à Julie.", "Envoie le devis à Julie."),
            ("On se voit à 14h, non à 15h30.", "On se voit à 15h30."),
            ("Réserve le 12 mars, pardon le 14 avril.", "Réserve le 14 avril."),
            ("Le 13/04, pardon 23/04.", "Le 23/04."),
            ("Prévois le 12, pardon le 14.", "Prévois le 14."),
            ("Prévois mardi 12, non jeudi 14.", "Prévois jeudi 14."),
            ("Rendez-vous le 12/03, non le 15/04.", "Rendez-vous le 15/04."),
            ("Prépare 12 places, pardon 24 places.", "Prépare 24 places."),
            ("Le total est de 2,5, pardon 3,5 euros.", "Le total est de 3,5 euros."),
        ]:
            with self.subTest(source=source):
                self.assertEqual(self.clean(source)[0], expected)
        self.engine._call_ollama.assert_not_called()

    def test_multi_sentence_scope(self):
        text = "On se voit mardi, non jeudi. Je ne veux pas publier. Je veux 15, pardon 50 licences."
        self.assertEqual(repair_french(text), "On se voit jeudi. Je ne veux pas publier. Je veux 50 licences.")
        quoted = "Il dit « Bonjour. On se voit mardi, non jeudi. »"
        self.assertEqual(repair_french(quoted), quoted)

    def test_ambiguity_and_opt_out(self):
        for text in [
            "Mardi ou jeudi ?", "Il a dit « mardi, non jeudi ».",
            "Réponds à Paul, non à Julie.", "Pas mardi, non jeudi.",
            "Je veux 1 200, pardon 2 300 euros.", "Version 2.4.3, pardon 7.",
            "Le 13/04, pardon 23.", "Il faut vingt-cinq, pardon trente-deux.",
        ]:
            self.assertEqual(repair_french(text), text)
        text = "Je veux 15, pardon 50 licences."
        self.assertEqual(self.clean(text, resolve_backtracking=False)[0], text)

    def test_local_output_guard(self):
        for source, changed in [
            ("On se voit jeudi.", "On se voit mardi."),
            ("Garde les 50 licences.", "Garde les 15 licences."),
            ("Ne publie rien sur GitHub.", "Ne publiez rien sur GitHub."),
            ("Garde les deux dates.", "On garde les deux dates."),
            ("Vous avez le fichier.", "Tu as le fichier."),
            ("Les fichiers que tu as envoyés.", "Les fichiers que tu m’as envoyés."),
            ("Je ne veux pas publier.", "Je veux publier."),
        ]:
            self.assertFalse(faithful_local_result(source, changed))
        self.engine._call_ollama.return_value = "Envoie le devis à Paul."
        self.assertEqual(self.clean("Envoie le devis à Paul, enfin non, à Julie.",
                                    dictation_cleanup="always")[0], "Envoie le devis à Julie.")
        self.assertIn("tutoiement", self.engine._call_ollama.call_args.kwargs["system_prompt"])

    def test_modes(self):
        with patch("engine.brain.llm_polish.build_kaona_system_prompt") as prompt:
            self.clean("Je veux 15, pardon, 50 licences.", dictation_cleanup="instant")
            self.clean("Une phrase simple.")
            self.clean("Une phrase simple.", pipeline_mode="local_offline", dictation_cleanup="always")
            self.clean("Une phrase simple.", llm_provider="gemini", dictation_cleanup="always")
            self.clean("Je veux quinze, pardon cinquante licences.", resolve_backtracking=False)
            prompt.assert_not_called()
        self.engine._call_ollama.assert_not_called()
        self.clean("On se voit jeudi à 15 heures.", dictation_cleanup="always")
        self.engine._call_ollama.assert_called_once()

    def test_preload_requires_explicit_local_choice(self):
        self.engine.warmup_ollama_async = Mock()
        config = dict(llm_provider="ollama", ollama_model="chosen")
        self.engine.prepare_dictation_model(config)
        self.engine.warmup_ollama_async.assert_called_with("chosen", preload_vram=False)
        self.engine.prepare_dictation_model(dict(config, dictation_preload_ollama=True))
        self.engine.warmup_ollama_async.assert_called_with("chosen", preload_vram=True)
        self.engine.prepare_dictation_model(dict(config, dictation_preload_ollama=True, dictation_cleanup="instant"))
        self.engine.warmup_ollama_async.assert_called_with("chosen", preload_vram=False)

    def test_no_cloud_preview(self):
        self.engine._is_valid_gemini_key_format = Mock(return_value=True)
        for settings in ({"llm_provider": "ollama"}, {"dictation_cleanup": "instant"}):
            _, applied = self.engine.polish_live_preview(
                "On se voit demain.", [], settings, {"GEMINI_API_KEY": "fake"}
            )
            self.assertFalse(applied)
        self.engine._is_valid_gemini_key_format.assert_not_called()

    def test_routing_corpus(self):
        days = "lundi mardi mercredi jeudi vendredi samedi dimanche".split()
        pairs = [(a, b) for a in days for b in days if a != b]
        pairs += [("quinze", "cinquante"), ("15", "50"), ("12", "13"), ("trois", "six"),
                  ("12,5", "13,5"), ("30", "40"), ("dix", "vingt"), ("cent", "mille")]
        for a, b in pairs:
            for marker, expected in ((", non ", True), (", pardon, ", True),
                                     (" ou ", False), (" plutôt que ", False)):
                text = f"Je propose {a}{marker}{b}."
                with self.subTest(text=text):
                    self.assertEqual(_needs_smart_compaction(text, text), expected)


class ConfidenceTests(unittest.TestCase):
    def test_gpu_handoff_and_preview_isolation(self):
        engine = LocalWhisperEngine()
        engine._model = Mock()
        engine._device_used = "CUDA GPU"
        words = [SimpleNamespace(word=" Zelvoro,", probability=0.4),
                 SimpleNamespace(word=" jeudi", probability=0.95)]
        segment = SimpleNamespace(text="Zelvoro jeudi", start=0, end=1, words=words)
        engine._model.transcribe.return_value = ([segment], SimpleNamespace(language="fr"))
        audio = np.zeros(16000, dtype=np.float32)
        engine.transcribe(audio, [], word_confidence=True)
        self.assertTrue(engine._model.transcribe.call_args.kwargs["word_timestamps"])
        self.assertEqual(engine.last_low_conf_words, ["zelvoro"])
        engine.transcribe(audio, [], word_confidence=True, fast_preview=True)
        self.assertFalse(engine._model.transcribe.call_args.kwargs["word_timestamps"])
        self.assertEqual(engine.last_low_conf_words, [])
        engine.transcribe(audio, [])
        self.assertFalse(engine._model.transcribe.call_args.kwargs["word_timestamps"])
