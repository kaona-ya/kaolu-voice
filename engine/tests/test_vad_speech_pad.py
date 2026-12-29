"""The VAD keeps at least 400 ms of audio around speech so word onsets and endings survive."""
import unittest
from unittest import mock

import numpy as np

from engine.brain import asr_whisper as aw


class _FakeModel:
    def __init__(self):
        self.vad_parameters = []

    def transcribe(self, audio, **kw):
        self.vad_parameters.append(kw.get("vad_parameters"))
        return iter(()), mock.Mock(language="fr")


AUDIO = np.full(16000 * 2, 0.05, dtype=np.float32)


class VadSpeechPadTest(unittest.TestCase):
    def _run(self, **kw):
        eng = aw.LocalWhisperEngine()
        eng._model = _FakeModel()
        eng._device_used = "CUDA GPU"
        eng._transcribe_impl(AUDIO, dictionary_items=[], **kw)
        return eng._model.vad_parameters

    def test_dictation_keeps_at_least_400_ms(self):
        for params in self._run():
            self.assertGreaterEqual(params["speech_pad_ms"], 400)

    def test_whispering_mode_keeps_at_least_400_ms(self):
        for params in self._run(whispering_mode=True):
            self.assertGreaterEqual(params["speech_pad_ms"], 400)

    def test_missing_span_recovery_keeps_at_least_400_ms(self):
        eng = aw.LocalWhisperEngine()
        eng._model = _FakeModel()
        eng._transcribe_missing_span(AUDIO, "fr", None)
        self.assertGreaterEqual(eng._model.vad_parameters[0]["speech_pad_ms"], 400)


if __name__ == "__main__":
    unittest.main()
