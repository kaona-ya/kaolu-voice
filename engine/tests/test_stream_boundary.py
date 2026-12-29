"""Simulate stop while a popped audio block still awaits transcription."""
import threading
import unittest
from unittest.mock import patch

import numpy as np

from engine.audio.recorder import AudioRecorder
from engine.audio.studio_voice import StudioVoiceEnhancer, StudioVoiceLiveStream
from engine.brain.llm_polish import LLMPolishEngine
from engine.tests.test_password_field_dictation import DictationCase, wait_for


class StreamBoundaryTests(unittest.TestCase):
    def stop(self, committed, samples=320000):
        rec = AudioRecorder.__new__(AudioRecorder)
        rec._lock = threading.RLock()
        rec._device_samplerate = 16000
        rec._watchdog_recoveries_current = 0
        # First 8s accepted, next 8s popped but not yet transcribed.
        rec._streamed_chunk_idx = 800
        audio = np.full(samples, 0.5, dtype=np.float32)
        audio[128000:256000] = 0.75
        rec._recorded_chunks = [audio[i:i + 320] for i in range(0, samples, 320)]
        with patch("engine.audio.recorder.threading.Thread"):
            out, _, duration, _ = rec.stop_recording(
                defer_wav_write=True, fast_tail_only=True, committed_chunk_idx=committed
            )
        return rec, out, duration, audio

    def test_inflight_segment_replayed(self):
        rec, out, _, audio = self.stop(400)
        self.assertTrue(rec._last_stop_was_fast_tail)
        self.assertEqual(len(out), 48000)
        np.testing.assert_array_equal(rec.get_last_tail_16k(), audio[128000:])

    def test_no_committed_text_means_full_audio(self):
        rec, out, _, audio = self.stop(0)
        self.assertFalse(rec._last_stop_was_fast_tail)
        np.testing.assert_array_equal(out, audio)

    def test_committed_prefix_is_not_processed_twice(self):
        rec, _, _, audio = self.stop(800)
        np.testing.assert_array_equal(rec.get_last_tail_16k(), audio[256000:])

    def test_rounding_at_fifteen_seconds_keeps_whole_recording(self):
        rec, out, duration, audio = self.stop(400, 240032)
        self.assertEqual(duration, 15.0)
        self.assertFalse(rec._last_stop_was_fast_tail)
        np.testing.assert_array_equal(out, audio)


class LongPauseTests(DictationCase):
    """A block without words is read again with what follows: the live reading goes on, no sound is skipped."""

    def test_the_reading_goes_on_after_a_silent_block(self):
        lengths = []

        def transcribe(**kwargs):
            if kwargs.get("fast_preview"):
                return "", 1
            lengths.append(kwargs["audio_16k"].size)
            return ("" if len(lengths) == 1 else f"part {len(lengths)}"), 1

        self.whisper.transcribe.side_effect = transcribe
        self.recorder._agc_peak_env = 0.5
        loud, quiet = np.full(320, 0.5, dtype=np.float32), np.zeros(320, dtype=np.float32)

        def talk():
            self.recorder._recorded_chunks = [loud] * 450 + [quiet] * 20
            self.recorder._wal_chunk_idx = 0
            self.recorder._backup_paused = False
            self.recorder._is_recording = True

        self.recorder.start_recording = talk
        self.start()
        self.assertTrue(wait_for(lambda: len(lengths) == 1))
        self.assertEqual(self.c._committed_chunk_idx, 0)
        with self.recorder._lock:
            self.recorder._recorded_chunks += [loud] * 450 + [quiet] * 20
        self.assertTrue(wait_for(lambda: self.c._streamed_segments == ["part 2"]))
        self.assertGreater(lengths[1], 900 * 320, "the first block is read again with the second")
        self.assertGreater(self.c._committed_chunk_idx, 900)
        self.c.cancel_dictation()


class LivePreviewTests(DictationCase):
    """The preview reads the sentence from its first word, not only its last seconds."""

    def test_the_preview_keeps_the_beginning_of_a_long_sentence(self):
        read = []

        def transcribe(**kwargs):
            if kwargs.get("fast_preview"):
                read.append(kwargs["audio_16k"].size)
                return "whole sentence", 1
            return "", 1

        self.whisper.transcribe.side_effect = transcribe
        self.recorder._agc_peak_env = 0.5
        loud = np.full(320, 0.5, dtype=np.float32)

        def talk():
            self.recorder._recorded_chunks = [loud] * 1000  # 20 s without a pause
            self.recorder._wal_chunk_idx = 0
            self.recorder._backup_paused = False
            self.recorder._is_recording = True

        self.recorder.start_recording = talk
        self.whisper._device_used = "CUDA GPU"
        self.start()
        self.assertTrue(wait_for(lambda: read))
        self.assertEqual(read[0], 1000 * 320)
        self.c.cancel_dictation()

        read.clear()
        self.whisper._device_used = "CPU Local (int8)"
        self.start()
        self.assertFalse(wait_for(lambda: read, 1.5), "too long to read again without a graphics card")
        self.c.cancel_dictation()

    def test_a_live_correction_keeps_what_was_heard(self):
        alike = LLMPolishEngine._sounds_alike
        self.assertTrue(alike("on c'est vu hier et ils on parler", "On s'est vus hier et ils ont parlé."))
        self.assertFalse(alike("on se retrouve demain à dix heures", "Merci d'avoir regardé cette vidéo !"))

    def test_a_word_is_shown_once_two_readings_agree(self):
        readings = ["Thanks for watching", "We meet to", "We meet tomorrow at", "We meet tomorrow, at noon"]
        count = []

        def transcribe(**kwargs):
            count.append(1)
            with self.recorder._lock:
                self.recorder._recorded_chunks += [np.full(320, 0.5, dtype=np.float32)] * 25
            return readings[min(len(count), len(readings)) - 1], 1

        self.whisper.transcribe.side_effect = transcribe
        self.settings["live_pill_realtime_correction"] = False
        self.recorder._agc_peak_env = 0.5
        self.start()
        shown = lambda: [m["partial"] for m in self.sent if m["type"] == "live_transcript" and m["partial"]]
        self.assertTrue(wait_for(lambda: "We meet tomorrow, at noon" in shown()))
        self.c.cancel_dictation()
        self.assertEqual(shown()[:3], ["We meet", "We meet tomorrow, at", "We meet tomorrow, at noon"])


class _Session:
    """Gives each frame back unchanged and counts them."""

    def __init__(self):
        self.frames = 0

    def run(self, _, feed):
        self.frames += 1
        return feed["mix"], feed["conv_cache"], feed["tra_cache"], feed["inter_cache"]


class EnhancedTailTests(unittest.TestCase):
    RATE = 16000

    def setUp(self):
        self.parent = StudioVoiceEnhancer()
        self.parent._session = self.session = _Session()
        self.audio = np.random.default_rng(1).normal(0, 0.1, self.RATE * 40).astype(np.float32)
        self.live = StudioVoiceLiveStream(self.parent)

    def test_only_the_end_is_left_to_do(self):
        self.live.feed_16k(self.audio[:-self.RATE])
        before = self.session.frames
        start = self.RATE * 10
        out = self.live.finalize_tail(self.audio[start:], start)
        self.assertEqual(out.size, self.audio.size - start)
        self.assertLess(self.session.frames - before, 80)
        whole = StudioVoiceLiveStream(self.parent)
        whole.feed_16k(self.audio[:-self.RATE])
        np.testing.assert_allclose(out, whole.finalize(self.audio[-self.RATE:])[start:], atol=1e-6)

    def test_a_late_block_is_ignored(self):
        self.live.feed_16k(self.audio)
        self.assertIsNotNone(self.live.finalize_tail(self.audio[320:], 320))
        fed = self.live._total_fed
        self.live.feed_16k(self.audio[:320])
        self.assertEqual(self.live._total_fed, fed)

    def test_a_gap_before_the_tail_is_refused(self):
        self.live.feed_16k(self.audio[:320])
        self.assertIsNone(self.live.finalize_tail(self.audio[640:], 640))


if __name__ == "__main__":
    unittest.main()
