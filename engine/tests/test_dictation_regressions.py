"""French dictation regressions and fallback labels. No model, audio device or API key."""
import threading
import unittest
from unittest.mock import Mock, patch

import numpy as np

from engine.audio.recorder import AudioRecorder
from engine.brain.llm_polish import MODEL_REJECTED, PROVIDER_FALLBACK, LLMPolishEngine


def _echo(**kw):
    return kw.get("user_prompt", "").replace("Dictée : ", "", 1)


class FrenchCasesTests(unittest.TestCase):
    def setUp(self):
        self.engine = LLMPolishEngine.__new__(LLMPolishEngine)
        self.engine._call_ollama = Mock(side_effect=_echo)

    def clean(self, text, mode="smart", **extra):
        config = {"llm_provider": "ollama", "strict_local_only": True, "ollama_model": "local-test",
                  "dictation_cleanup": mode, **extra}
        return self.engine.polish(text, None, [], [], {}, {}, config, {})

    def test_required_cases_in_both_modes(self):
        cases = [
            ("On se voit mardi, non jeudi, à 15h.", "On se voit jeudi à 15h."),
            ("Je veux 15, pardon 50 licences.", "Je veux 50 licences."),
            ("Envoie le devis à Paul, enfin non, à Julie.", "Envoie le devis à Julie."),
            ("On hésite entre mardi et jeudi.", "On hésite entre mardi et jeudi."),
            ("Ne publie rien sur GitHub.", "Ne publie rien sur GitHub."),
            ("Il a dit « je viens mardi, non jeudi ».", "Il a dit « je viens mardi, non jeudi »."),
            ("Tu peux venir mardi, non jeudi. Mais ne dis rien à Paul.",
             "Tu peux venir jeudi. Mais ne dis rien à Paul."),
            ("On se voit mardi, non jeudi. Je ne veux pas que tu publies 15 licences.",
             "On se voit jeudi. Je ne veux pas que tu publies 15 licences."),
        ]
        for mode in ("smart", "always"):
            for source, expected in cases:
                with self.subTest(mode=mode, source=source):
                    self.assertEqual(self.clean(source, mode)[0], expected)

    def test_false_positives_keep_every_value(self):
        for source in (
            "Il y a 15, non pas 50 personnes.",
            "J'ai vu Paul, non ? Il était là.",
            "Mardi, non, ça ne va pas.",
            "Non, je ne viens pas mardi.",
            "Le score est 3, non 4, non 5.",
            "Je veux 1 200, non 1 300 euros.",
        ):
            for mode in ("smart", "always"):
                with self.subTest(mode=mode, source=source):
                    self.assertEqual(self.clean(source, mode)[0], source)

    def test_fallback_labels(self):
        text, _, provider, model, _ = self.clean("Une phrase simple.")
        self.assertEqual((provider, model), ("turbo_local", "deterministic+lexicon"))
        _, _, provider, model, _ = self.clean("Une phrase simple.", "always")
        self.assertEqual((provider, model), ("ollama", "local-test"))

        self.engine._call_ollama = Mock(return_value="Je ne veux pas publier les 50 licences.")
        text, _, provider, model, _ = self.clean("Je ne veux pas publier les 15 licences.", "always")
        self.assertEqual(text, "Je ne veux pas publier les 15 licences.")
        self.assertEqual((provider, model), ("turbo_local", MODEL_REJECTED))

        self.engine._call_ollama = Mock(side_effect=ConnectionError("no local server"))
        text, _, provider, model, _ = self.clean("Une phrase simple.", "always")
        self.assertEqual(text, "Une phrase simple.")
        self.assertEqual((provider, model), ("turbo_local", PROVIDER_FALLBACK))


class StrictLocalTests(unittest.TestCase):
    """Strict local mode with cloud keys saved and Ollama down: nothing leaves the computer."""

    KEYS = {"GEMINI_API_KEY": "AIza-test", "OPENAI_API_KEY": "sk-test", "ANTHROPIC_API_KEY": "sk-ant-test",
            "DEEPSEEK_API_KEY": "sk-test", "XAI_API_KEY": "xai-test"}

    def setUp(self):
        self.engine = LLMPolishEngine.__new__(LLMPolishEngine)
        self.engine._call_ollama = Mock(side_effect=ConnectionError("no local server"))
        self.cloud = []
        for name in ("_call_gemini", "_call_openai_compatible", "_call_claude"):
            setattr(self.engine, name, Mock(side_effect=lambda *a, _n=name, **k: self.cloud.append(_n)))
        self.engine._is_valid_gemini_key_format = Mock(return_value=True)

    def test_no_cloud_call(self):
        for provider in ("gemini", "openai", "anthropic", "deepseek", "ollama"):
            for mode in ("smart", "always"):
                config = {"llm_provider": provider, "strict_local_only": True, "dictation_cleanup": mode}
                with self.subTest(provider=provider, mode=mode):
                    out = self.engine.polish("Je veux 15, pardon 50 licences et on se voit demain.",
                                             None, [], [], {}, {}, config, self.KEYS)
                    self.assertIn("50 licences", out[0])
                    self.assertIn(out[2], ("local", "turbo_local"))
                    _, applied = self.engine.polish_live_preview(
                        "On se voit demain matin.", [], config, self.KEYS)
                    self.assertFalse(applied)
        self.assertEqual(self.cloud, [])


class StreamFrontierTests(unittest.TestCase):
    """At 8, 15, 16, 30 and 60 s the accepted prefix plus the replayed tail is the whole take."""

    def stop(self, seconds, committed):
        rec = AudioRecorder.__new__(AudioRecorder)
        rec._lock = threading.RLock()
        rec._device_samplerate = 16000
        rec._watchdog_recoveries_current = 0
        rec._streamed_chunk_idx = committed + 400  # one more block popped, still decoding
        samples = seconds * 16000
        audio = (np.arange(samples, dtype=np.float32) % 997) / 997.0
        rec._recorded_chunks = [audio[i:i + 320] for i in range(0, samples, 320)]
        with patch("engine.audio.recorder.threading.Thread"):
            out, _, duration, _ = rec.stop_recording(
                defer_wav_write=True, fast_tail_only=committed > 0, committed_chunk_idx=committed
            )
        return rec, out, duration, audio

    def test_frontiers(self):
        for seconds in (8, 15, 16, 30, 60):
            for committed in (0, 400, 800, 1600, 2400):
                if committed * 320 >= seconds * 16000:
                    continue
                with self.subTest(seconds=seconds, committed=committed):
                    rec, out, duration, audio = self.stop(seconds, committed)
                    self.assertAlmostEqual(duration, seconds, places=2)
                    if seconds > 15 and committed:
                        self.assertTrue(rec._last_stop_was_fast_tail)
                        np.testing.assert_array_equal(rec.get_last_tail_16k(), audio[committed * 320:])
                    else:
                        self.assertFalse(rec._last_stop_was_fast_tail)
                        np.testing.assert_array_equal(out, audio)


if __name__ == "__main__":
    unittest.main()
