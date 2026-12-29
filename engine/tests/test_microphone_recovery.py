"""A microphone that freezes several times in one dictation is reopened each time. No real microphone."""
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from engine.audio import recorder as rec_mod

RATE = 16000
BLOCK = RATE // 50


def wait_for(condition, seconds=5.0):
    end = time.monotonic() + seconds
    while not condition() and time.monotonic() < end:
        time.sleep(0.01)
    return condition()


class FakeStream:
    """Gives a block every 5 ms until it is frozen, muted (zeros) or closed."""

    opened = []
    fail_next = 0
    level = 0.25

    def __init__(self, samplerate, channels, blocksize, callback, **_):
        if FakeStream.fail_next:
            FakeStream.fail_next -= 1
            raise OSError("no device")
        self.block, self.callback, self.level = blocksize, callback, FakeStream.level
        self.samplerate, self.active, self.frozen = samplerate, False, threading.Event()
        FakeStream.opened.append(self)

    def start(self):
        self.active = True
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def _run(self):
        while self.active and not self.frozen.is_set():
            self.callback(np.full((self.block, 1), self.level, dtype=np.float32), self.block, None, None)
            time.sleep(0.005)

    def abort(self, ignore_errors=True):
        self.active = False
        if threading.current_thread() is not self.thread:
            self.thread.join(1)

    close = abort


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        FakeStream.opened, FakeStream.fail_next, FakeStream.level = [], 0, 0.25
        self.device = {"index": 1, "name": "Test microphone", "default_samplerate": RATE, "channels": 1}
        for target, name, value in (
            (rec_mod, "AUDIO_DIR", self.dir),
            (rec_mod, "ACTIVE_WAL_PCM", self.dir / "active_session.f32"),
            (rec_mod, "ACTIVE_WAL_META", self.dir / "active_session.json"),
            (rec_mod, "resolve_best_input_device", lambda **_: dict(self.device)),
            (rec_mod, "set_maudio_endpoint_samplerate", lambda *_: False),
            (rec_mod, "inspect_windows_mmdevice_rate", lambda *_: {}),
            (rec_mod.sd, "InputStream", FakeStream),
            (rec_mod.AudioRecorder, "RECOVERY_WAIT_SEC", 0.05),
            (rec_mod.AudioRecorder, "RECOVERY_WAIT_MAX_SEC", 0.2),
        ):
            patcher = patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.events = []
        self.rec = rec_mod.AudioRecorder(on_watchdog_event=lambda kind, text: self.events.append(kind))
        self.addCleanup(self.rec.shutdown)

    def blocks(self):
        return len(self.rec._recorded_chunks)

    def hears_again(self, more=20):
        start = self.blocks()
        return wait_for(lambda: self.blocks() >= start + more)

    def test_every_freeze_of_a_dictation_is_recovered(self):
        self.rec.start_recording()
        for number in range(1, 5):
            self.assertTrue(self.hears_again(), f"sound before freeze {number}")
            count = len(FakeStream.opened)
            FakeStream.opened[-1].frozen.set()
            self.assertTrue(wait_for(lambda: len(FakeStream.opened) > count), f"reopened after freeze {number}")
        self.assertTrue(self.hears_again(), "sound after the last freeze")
        kept = self.blocks()
        audio, _, duration, recoveries = self.rec.stop_recording()
        # A busy computer can add one of its own.
        self.assertGreaterEqual(recoveries, 4)
        self.assertGreaterEqual(audio.size, kept * BLOCK)
        self.assertGreaterEqual(duration, kept * 0.02 - 0.01)

    def test_a_reopening_that_fails_is_tried_again(self):
        self.rec.start_recording()
        self.assertTrue(self.hears_again())
        FakeStream.fail_next = 4  # the device and the default one, twice
        FakeStream.opened[-1].frozen.set()
        self.assertTrue(wait_for(lambda: self.events.count("watchdog_error") >= 2))
        self.assertTrue(self.hears_again(), "sound once the device is back")
        self.assertIn("watchdog_reopen", self.events)

    def test_a_microphone_switched_off_is_not_reopened_for_ever(self):
        FakeStream.level = 0.0
        self.rec.start_recording()
        self.assertTrue(wait_for(lambda: self.rec._silent_reopenings == 3, 10))
        # Blocks without sound count for time: a stall, on a busy computer, is the only other reason to reopen.
        count, stalls = len(FakeStream.opened), len(self.events)
        time.sleep(1.5)
        self.assertLessEqual(len(FakeStream.opened) - count, max(1, len(self.events) - stalls))
        # Switched on again: the same stream gives sound, and a later freeze is recovered.
        FakeStream.level = FakeStream.opened[-1].level = 0.25
        self.assertTrue(self.hears_again(40))
        count = len(FakeStream.opened)
        FakeStream.opened[-1].frozen.set()
        self.assertTrue(wait_for(lambda: len(FakeStream.opened) > count))

    def test_the_microphone_stays_closed_after_shutdown(self):
        self.rec.start_recording()
        self.assertTrue(self.hears_again())
        self.rec.shutdown()
        count = len(FakeStream.opened)
        self.rec._recover_from_stall("late")
        time.sleep(0.4)
        self.assertEqual(len(FakeStream.opened), count)
        self.assertIsNone(self.rec._stream)

    def test_a_recording_that_just_ended_does_not_reopen_the_microphone(self):
        self.rec.start_recording()
        self.assertTrue(self.hears_again())
        self.rec.stop_recording()
        with self.rec._lock:
            self.rec._close_stream()
            count = len(FakeStream.opened)
        self.rec._recover_from_stall("late", only_while_recording=True)
        self.assertEqual(len(FakeStream.opened), count)
        self.assertIsNone(self.rec._stream)

    def test_the_recording_keeps_one_rate(self):
        self.rec.start_recording()
        self.assertTrue(self.hears_again(40))
        self.device["default_samplerate"] = 48000
        FakeStream.opened[-1].frozen.set()
        self.assertTrue(wait_for(lambda: len(FakeStream.opened) >= 2))
        self.assertTrue(self.hears_again(40))
        self.assertTrue(wait_for(lambda: self.rec._wal_chunk_idx > 60))
        with self.rec._lock:
            self.assertEqual({c.size for c in self.rec._recorded_chunks}, {960})
            blocks = self.blocks()
        backup = np.fromfile(rec_mod.ACTIVE_WAL_PCM, dtype=np.float32)
        self.assertEqual(json.loads(rec_mod.ACTIVE_WAL_META.read_text(encoding="utf-8"))["samplerate"], 48000)
        self.assertEqual(backup.size % 960, 0)
        # Only the few samples at the join may differ.
        self.assertLess(np.count_nonzero(np.abs(backup[2000:-2000] - 0.25) > 0.02), 20)
        audio, _, duration, _ = self.rec.stop_recording()
        self.assertGreaterEqual(duration, blocks * 0.02 - 0.01)
        self.assertAlmostEqual(audio.size / 16000, duration, delta=0.05)


if __name__ == "__main__":
    unittest.main()
