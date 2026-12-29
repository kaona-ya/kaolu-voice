"""The recording of a dictation goes to a cloud model in the Multimodal Audio mode, and in no other."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from engine.brain import llm_polish
from engine.brain.llm_polish import LLMPolishEngine


class AudioNeedsMultimodalTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        (Path(folder.name) / "dictation.wav").write_bytes(b"RIFF")
        patcher = patch.object(llm_polish, "DATA_DIR", Path(folder.name))
        patcher.start()
        self.addCleanup(patcher.stop)

    def polish(self, raw_text, mode):
        engine = LLMPolishEngine()
        engine._is_valid_gemini_key_format = Mock(return_value=True)
        engine._call_gemini = Mock(return_value="Bonjour Camille.")
        out = engine.polish(
            raw_text=raw_text, audio_rel_path="dictation.wav", dictionary_items=[], snippets=[], style_profile={},
            win_info={}, settings={"pipeline_mode": mode, "llm_provider": "gemini", "dictation_cleanup": "always"},
            api_keys={"GEMINI_API_KEY": "example"},
        )
        return out[0], [c.kwargs.get("audio_rel_path") for c in engine._call_gemini.call_args_list]

    def test_the_text_alone_is_sent_outside_the_multimodal_mode(self):
        text, audio = self.polish("bonjour camille", "hybrid_turbo")
        self.assertEqual(audio, [None])
        self.assertTrue(text)

    def test_nothing_is_sent_when_nothing_was_heard(self):
        self.assertEqual(self.polish("", "hybrid_turbo"), ("", []))

    def test_the_multimodal_mode_sends_the_recording(self):
        self.assertEqual(self.polish("", "multimodal_audio")[1], ["dictation.wav"])


if __name__ == "__main__":
    unittest.main()
