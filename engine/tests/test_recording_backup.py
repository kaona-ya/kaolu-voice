"""The live backup of a dictation is deleted only once the final WAV exists and reads back. No microphone."""
import tempfile
import threading
import unittest
import wave
from collections import deque
from pathlib import Path
from unittest.mock import patch

import numpy as np

from engine.audio import recorder as rec_mod
from engine.storage.db import DatabaseManager

RATE = 16000


class BackupTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        for name, value in (("AUDIO_DIR", self.dir), ("ACTIVE_WAL_PCM", self.dir / "active_session.f32"),
                            ("ACTIVE_WAL_META", self.dir / "active_session.json")):
            patcher = patch.object(rec_mod, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.rec = rec_mod.AudioRecorder.__new__(rec_mod.AudioRecorder)
        self.rec._lock = threading.RLock()
        self.rec._device_samplerate = RATE
        self.rec._watchdog_recoveries_current = 0
        self.rec._streamed_chunk_idx = 0

    def speak(self, seconds=2, flushed=True):
        audio = np.full(seconds * RATE, 0.5, dtype=np.float32)
        self.rec._recorded_chunks = [audio[i:i + 320] for i in range(0, audio.size, 320)]
        self.rec._wal_chunk_idx = len(self.rec._recorded_chunks) if flushed else 0
        self.rec._is_recording = True
        rec_mod.ACTIVE_WAL_PCM.write_bytes(audio.tobytes() if flushed else b"")
        rec_mod.ACTIVE_WAL_META.write_text('{"samplerate": %d, "started_at": 1}' % RATE, encoding="utf-8")

    def backups(self):
        return sorted(self.dir.glob("held_*.f32")) + sorted(self.dir.glob("active_session.f32"))

    def disk_full(self):
        return patch.object(rec_mod.AudioRecorder, "write_wav_16k", side_effect=OSError(28, "No space left"))

    def finish_background(self):
        for thread in threading.enumerate():
            if thread.name.startswith("Deferred"):
                thread.join(10)

    def test_backup_goes_once_the_wav_reads_back(self):
        for defer in (False, True):
            with self.subTest(defer=defer):
                self.speak()
                _, path, _, _ = self.rec.stop_recording(defer_wav_write=defer)
                self.finish_background()
                with wave.open(str(self.dir / Path(path).name), "rb") as wf:
                    self.assertEqual(wf.getnframes(), 2 * RATE)
                self.assertEqual(self.backups(), [])

    def test_full_disk_keeps_the_backup(self):
        for defer in (False, True):
            with self.subTest(defer=defer), self.disk_full():
                before = len(self.backups())
                self.speak(flushed=False)
                self.rec.stop_recording(defer_wav_write=defer)
                self.finish_background()
                self.assertEqual(len(self.backups()), before + 1)
                # The blocks not yet flushed are in the backup too.
                self.assertEqual(max(p.stat().st_size for p in self.backups()), 2 * RATE * 4)

    def test_a_backup_write_in_progress_does_not_leave_a_second_copy(self):
        self.speak(flushed=False)
        entered, release = threading.Event(), threading.Event()
        real_open = open

        def slow_open(path, mode="r", *args, **kwargs):
            handle = real_open(path, mode, *args, **kwargs)
            if mode == "ab" and threading.current_thread().name == "flush":
                entered.set()
                release.wait(5)
            return handle

        with patch("builtins.open", slow_open):
            flush = threading.Thread(target=self.rec._flush_wal_chunks, name="flush")
            flush.start()
            self.assertTrue(entered.wait(5))
            threading.Timer(0.2, release.set).start()
            self.rec.stop_recording()
            flush.join(5)
        self.assertEqual(self.backups(), [])

    def test_cancel_on_a_full_disk_keeps_the_backup(self):
        self.speak()
        with self.disk_full():
            self.assertIsNone(self.rec.cancel_recording()[0])
        self.assertEqual(len(self.backups()), 1)

    def test_next_recording_does_not_overwrite_a_kept_backup(self):
        self.speak()
        self.rec._stream = type("Stream", (), {"active": True})()
        self.rec._preroll_chunks = deque()
        self.rec._active_device = None
        self.rec.start_recording()
        self.assertIn(2 * RATE * 4, [p.stat().st_size for p in self.backups()])

    def test_recovery_reads_a_half_written_last_sample(self):
        self.speak()
        with open(rec_mod.ACTIVE_WAL_PCM, "ab") as f:
            f.write(b"\x01\x02")
        [item] = self.rec.recover_interrupted_sessions()
        self.assertEqual(item["duration_sec"], 2.0)
        self.assertEqual(len(self.backups()), 1, "kept until the caller has saved the entry")
        self.rec.discard_wal(item["wal_path"])
        self.assertEqual(self.backups(), [])

    def test_failed_recovery_keeps_the_backup_for_next_time(self):
        for failure in (self.disk_full(), patch.object(rec_mod.Path, "read_bytes", side_effect=MemoryError)):
            with self.subTest(), failure:
                self.speak()
                self.assertEqual(self.rec.recover_interrupted_sessions(), [])
                self.assertGreaterEqual(len(self.backups()), 1)
        self.assertEqual(len(self.rec.recover_interrupted_sessions()), 2, "both recordings are still there")

    def restore(self, db):
        rec_mod.restore_interrupted_dictations(self.rec, db)

    def database(self):
        return DatabaseManager(self.dir / "flow.db")

    def wavs(self):
        return sorted(p.name for p in self.dir.glob("*.wav"))

    def test_a_failing_database_does_not_pile_up_copies(self):
        self.speak()
        db = self.database()
        with patch.object(db, "add_recoverable_dictation", side_effect=OSError):
            for _ in range(3):
                self.restore(db)
        self.assertEqual((len(self.wavs()), len(self.backups())), (1, 1))
        self.restore(db)
        self.assertEqual((len(self.wavs()), len(self.backups())), (1, 0))
        self.assertEqual(len(db.list_recoverable_dictations()), 1)

    def test_one_failing_entry_does_not_block_the_others(self):
        for _ in range(3):
            self.speak()
            self.rec._hold_wal()
        db = self.database()
        add, calls = db.add_recoverable_dictation, []

        def first_fails(**kwargs):
            calls.append(1)
            if len(calls) == 1:
                raise OSError
            return add(**kwargs)

        with patch.object(db, "add_recoverable_dictation", side_effect=first_fails):
            self.restore(db)
        self.assertEqual(len(db.list_recoverable_dictations()), 2)
        self.assertEqual(len(self.backups()), 1)

    def test_an_unreadable_sample_rate_is_set_aside_and_reported(self):
        self.speak()
        rec_mod.ACTIVE_WAL_META.write_text('{"samplerate": "x"}', encoding="utf-8")
        db = self.database()
        with patch.object(db, "log_maudio_event") as log:
            self.restore(db)
            self.restore(db)
        self.assertEqual(log.call_count, 1)
        self.assertEqual(self.backups(), [])
        self.assertEqual(len(list(self.dir.glob("unreadable_*.f32"))), 1)

    def test_a_delivered_dictation_is_not_offered_again(self):
        for defer in (False, True):
            with self.subTest(defer=defer):
                db = DatabaseManager(self.dir / f"flow{defer}.db")
                self.speak()
                with self.disk_full():
                    _, path, _, _ = self.rec.stop_recording(defer_wav_write=defer)
                    self.finish_background()
                db.add_history_entry({"raw_text": "a", "polished_text": "a", "audio_path": path})
                self.restore(db)
                self.assertEqual(db.list_recoverable_dictations(), [])
                self.assertEqual(self.backups(), [])
                self.assertIn(Path(path).name, self.wavs(), "the history entry gets its audio back")

    def test_a_delivered_then_deleted_dictation_does_not_come_back(self):
        self.speak()
        with self.disk_full():
            _, path, _, _ = self.rec.stop_recording()
        self.rec.mark_delivered(path)
        db = self.database()
        self.restore(db)
        self.assertEqual((db.list_recoverable_dictations(), self.backups(), self.wavs()), ([], [], []))

    def test_a_dictation_already_offered_is_not_offered_twice(self):
        self.speak()
        with self.disk_full():
            _, path, _, _ = self.rec.stop_recording()
        db = self.database()
        db.add_recoverable_dictation(audio_path=path, duration_sec=2)
        self.restore(db)
        self.assertEqual(len(db.list_recoverable_dictations()), 1)
        self.assertIn(Path(path).name, self.wavs())

    def test_a_failed_flush_is_written_the_next_time(self):
        self.speak(flushed=False)
        real_open = open

        class HalfWritten:
            def __init__(self, handle):
                self.handle = handle

            def __enter__(self):
                return self

            def __exit__(self, *_):
                self.handle.close()

            def __getattr__(self, name):
                return getattr(self.handle, name)

            def write(self, data):
                self.handle.write(data[:1000])
                self.handle.flush()
                raise OSError(28, "No space left")

        def broken(path, mode="r", *args, **kwargs):
            handle = real_open(path, mode, *args, **kwargs)
            return HalfWritten(handle) if "b" in mode and mode != "rb" else handle

        with patch("builtins.open", broken):
            self.rec._flush_wal_chunks()
        self.rec._flush_wal_chunks()
        self.assertEqual(rec_mod.ACTIVE_WAL_PCM.stat().st_size, 2 * RATE * 4)

    def test_a_recording_that_must_not_be_kept_never_reaches_the_disk(self):
        for flushed in (True, False):
            for stop in ("stop_recording", "cancel_recording"):
                with self.subTest(stop=stop, flushed=flushed):
                    self.speak(flushed=flushed)
                    out = getattr(self.rec, stop)(keep_audio=False)
                    self.finish_background()
                    self.assertEqual(list(self.dir.iterdir()), [])
                    if stop == "stop_recording":
                        self.assertEqual((out[0].size, out[1]), (2 * RATE, None))
                        self.assertEqual(self.rec.get_last_tail_16k().size, 0)
                    else:
                        self.assertIsNone(out[0])

    def test_a_forgotten_recording_does_not_come_back(self):
        write, may_write = rec_mod.AudioRecorder.write_wav_16k, threading.Event()

        def slow(path, audio):
            may_write.wait(5)
            write(path, audio)

        for seconds, options in ((2, {}), (20, {"fast_tail_only": True, "committed_chunk_idx": 500})):
            with self.subTest(seconds=seconds):
                may_write.clear()
                self.speak(seconds)
                with patch.object(rec_mod.AudioRecorder, "write_wav_16k", side_effect=slow):
                    audio, path, _, _ = self.rec.stop_recording(defer_wav_write=True, **options)
                    self.assertEqual(bool(self.rec._last_stop_was_fast_tail), bool(options))
                    self.rec.forget_recording(path)
                    may_write.set()
                    self.finish_background()
                self.rec.rewrite_archive(self.dir / Path(path).name, audio)
                self.assertEqual(list(self.dir.iterdir()), [])

    def test_a_paused_backup_writes_nothing_until_it_resumes(self):
        self.speak(flushed=False)
        self.rec.pause_backup(discard=True)
        self.rec._flush_wal_chunks()
        self.assertEqual(list(self.dir.iterdir()), [])
        self.rec.resume_backup()
        self.rec._flush_wal_chunks()
        self.assertEqual(rec_mod.ACTIVE_WAL_PCM.stat().st_size, 2 * RATE * 4)

    def test_a_silenced_passage_is_silent_in_memory_and_in_the_backup(self):
        for flushed in (True, False):
            with self.subTest(flushed=flushed):
                self.speak(flushed=flushed)
                self.rec.silence_since(50)
                self.rec._flush_wal_chunks()
                on_disk = np.fromfile(rec_mod.ACTIVE_WAL_PCM, dtype=np.float32)
                for audio in (np.concatenate(self.rec._recorded_chunks), on_disk):
                    self.assertEqual(audio.size, 2 * RATE)
                    self.assertTrue((audio[: 50 * 320] == 0.5).all())
                    self.assertFalse(audio[50 * 320:].any())


if __name__ == "__main__":
    unittest.main()
