"""A dictation into a password field is heard on this computer, typed as heard, and kept nowhere."""
import ast
import base64
import builtins
import functools
import json
import tempfile
import threading
import time
import typing
import unittest
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import numpy as np

from engine.audio import recorder as rec_mod
from engine.shared.password_field import PasswordFieldWatch
from engine.tests.test_mobile_signing import _GatewayCase

MAIN = Path(rec_mod.__file__).parents[1] / "main.py"
RATE = 16000
WORDS = "blue horse seven"
METHODS = {
    "start_dictation", "stop_dictation_and_inject", "cancel_dictation", "_reset_live_typing_session",
    "_rollback_live_typed_text", "_push_live_cursor_chunk", "_join_streamed_asr_segments",
    "_agreed_words",
    "_new_field_watch", "_hush_dictation", "_dictation_window", "_finish_private_dictation",
    "_deliver_private_dictation", "_forget_dictation", "_back_to_rest", "_show_conference_again", "_drop_live_typed_text",
}


def main_class():
    """The coordinator of engine/main.py, too heavy to import in a test."""
    tree = ast.parse(MAIN.read_text(encoding="utf-8"))
    return next(n for n in tree.body if getattr(n, "name", "") == "KaonaCoordinator")


def run_code(node, scope):
    """Runs this part of engine/main.py. Whatever `scope` does not give it is a double."""
    for name in {n.id for n in ast.walk(node) if isinstance(n, ast.Name)} - set(dir(builtins)) - {"self"}:
        scope.setdefault(name, getattr(typing, name, None) or mock.MagicMock(name=name))
    exec(compile(ast.Module([node], []), str(MAIN), "exec"), scope)
    return scope[node.name]


def wait_for(condition, seconds=5):
    end = time.monotonic() + seconds
    while not condition() and time.monotonic() < end:
        time.sleep(0.02)
    return condition()


class DictationCase(unittest.TestCase):
    """The real start, stop, cancel and recorder. No microphone, no window, no paste."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name) / "audio"
        self.dir.mkdir()
        for name, value in (("AUDIO_DIR", self.dir), ("ACTIVE_WAL_PCM", self.dir / "active_session.f32"),
                            ("ACTIVE_WAL_META", self.dir / "active_session.json")):
            patcher = mock.patch.object(rec_mod, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = mock.patch("webbrowser.open")
        self.web_search = patcher.start()
        self.addCleanup(patcher.stop)
        patcher = mock.patch.object(PasswordFieldWatch, "_running", {})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.field = False  # what the system says of the focused field
        self.settings = {"live_pill_streaming": True}
        self.sent = []
        self.inject = mock.Mock()
        self.quick_action = mock.Mock(return_value=(None, ""))
        self.capture = mock.Mock(side_effect=self.take_picture)
        self.translate_to = None
        self.scope = {
            "np": np, "time": time, "threading": threading, "functools": functools, "uuid": uuid, "Path": Path,
            "DATA_DIR": self.dir.parent, "PasswordFieldWatch": PasswordFieldWatch,
            "focused_field_is_password": self.ask_field,
            "get_active_window_info": lambda: {"hwnd": 7, "app_exe": "example.exe", "app_name": "Example", "window_title": "Sign in"},
            "match_style_profile": lambda win, profiles: {"id": "default", "name": "Universal"},
            "try_read_uia_selection_and_context": lambda: {},
            "extract_window_ax_context": lambda hwnd, max_ms: [],
            "analyze_terminal_intonation": lambda audio: {"intonation": "neutral"},
            "apply_deterministic_rules": lambda text, *a, **k: (text, []),
            "detect_quick_action_voice_command": self.quick_action,
            "detect_translation_voice_trigger": lambda text, **k: (self.translate_to, text),
            "is_untranslated": lambda model: False,
            "capture_screen_rectangle": self.capture,
            "is_spoken_selection_instruction": lambda text: False,
            "is_spoken_selection_question": lambda text: False,
            "is_cursor_in_editable_text_field": lambda **k: True,
            "inject_text_at_cursor": self.inject,
        }
        node = main_class()
        node.body = [n for n in node.body if getattr(n, "name", "") in METHODS]
        cls = run_code(node, self.scope)
        self.recorder = rec_mod.AudioRecorder.__new__(rec_mod.AudioRecorder)
        for name, value in (("_lock", threading.RLock()), ("_device_samplerate", RATE), ("_watchdog_recoveries_current", 0),
                            ("_streamed_chunk_idx", 0), ("_recorded_chunks", []), ("_wal_chunk_idx", 0), ("_is_recording", False),
                            ("_active_device", None)):
            setattr(self.recorder, name, value)
        self.recorder.start_recording = self.speak
        self.db = mock.Mock()
        self.db.get_settings.side_effect = lambda: dict(self.settings)
        self.db.get_api_keys.return_value = {"GEMINI_API_KEY": "example"}
        for name in ("list_dictionary", "list_snippets", "list_style_profiles"):
            getattr(self.db, name).return_value = []
        self.db.add_recoverable_dictation.side_effect = lambda **k: {"id": "r1", **k}
        self.db.add_history_entry.side_effect = lambda entry: {"id": "h1", "timestamp_ms": 1, **entry}
        self.llm = mock.Mock()
        self.llm.polish.return_value = ("Blue horse, seven.", 5, "gemini", "m", [])
        self.llm.polish_live_preview.return_value = ("Blue horse, seven.", True)
        self.llm.translate_text.return_value = ("Cheval bleu, sept.", "gemini", "m", 5)
        self.whisper = mock.Mock(last_low_conf_words=[])
        self.whisper.transcribe.return_value = (WORDS, 12)
        self.c = cls.__new__(cls)
        self.c.__dict__.update(
            db=self.db, llm=self.llm, whisper=self.whisper, recorder=self.recorder, memory=mock.Mock(),
            studio_voice=mock.Mock(), audio_ducker=mock.Mock(), recovery=mock.Mock(),
            hotkeys=mock.Mock(_handsfree_active=False), ws_manager=SimpleNamespace(broadcast_threadsafe=self.sent.append),
            transform_prompt_architect=mock.Mock(return_value={"structured_prompt": "Blue horse, seven."}),
            _ensure_pill_topmost_win32=mock.Mock(), _on_auto_learn_suggestion=mock.Mock(), _lock=threading.RLock(), _streaming_asr_lock=threading.Lock(),
            _live_typing_lock=threading.Lock(), _abort_live_preview=threading.Event(), _context_enriched_ev=threading.Event(),
            state="idle", current_mode="dictation", vision_aware_active=False, vision_aware_bounds={}, target_win_info={},
            last_external_win_info={}, active_style={}, selected_context=None, cursor_before_text=None, cursor_after_text=None,
            current_ax_context=[], _streamed_segments=[], _streamed_low_conf=[], _committed_chunk_idx=0, _active_sv_stream=None,
            _active_conference_id=None, _conf_title="Meeting", _conf_participants=["You"], _sub_dictation_active=False,
            _sub_dictation_start_chunk=0, _field_watch=None,
        )
        self.c._reset_live_typing_session()

    def ask_field(self, win, ask_browsers=True):
        return self.field

    def answer_after(self, seconds):
        """The app says what the field is when it is asked, `seconds` later."""
        def ask(win, ask_browsers=True):
            field = self.field
            time.sleep(seconds)
            return field

        self.scope["focused_field_is_password"] = ask

    def take_picture(self, **kwargs):
        (self.dir.parent / "area.png").write_bytes(b"x")
        return {"image_rel_path": "area.png"}

    def enter_password_field_during_transcription(self):
        def transcribe(**kwargs):
            self.field = True
            return WORDS, 12

        self.whisper.transcribe.side_effect = transcribe

    def speak(self, seconds=3):
        self.recorder._recorded_chunks = [np.full(320, 0.5, dtype=np.float32) for _ in range(seconds * 50)]
        self.recorder._wal_chunk_idx = 0
        self.recorder._backup_paused = False
        self.recorder._is_recording = True
        self.recorder._flush_wal_chunks()

    def start(self):
        self.c.start_dictation()
        self.assertTrue(self.c._context_enriched_ev.wait(5))

    def finish_background(self):
        for thread in threading.enumerate():
            if thread.name.startswith(("Deferred", "StudioVoiceWav", "LivePill", "LiveStream")):
                thread.join(10)

    def files(self):
        self.finish_background()
        return sorted(p.name for p in self.dir.iterdir())

    def assert_private(self):
        """Typed as heard, by no language model, and not a trace of it."""
        self.inject.assert_called_once()
        self.assertEqual(self.inject.call_args.kwargs["text"], WORDS)
        self.assertIs(self.inject.call_args.kwargs.get("private"), True)
        self.assert_nothing_kept()

    def assert_nothing_kept(self):
        self.web_search.assert_not_called()
        self.assertEqual(self.files(), [], "the sound stays on the disk")
        self.db.add_history_entry.assert_not_called()
        self.c.memory.upsert_single_item.assert_not_called()
        self.assertEqual(self.db.delete_recoverable_dictation.call_count, self.db.add_recoverable_dictation.call_count)
        self.assertNotIn("horse", str(self.sent).lower(), "the words reach the windows of the app")
        self.assertEqual(self.c._streamed_segments, [])


class StopTests(DictationCase):
    def test_a_password_field_from_the_start(self):
        self.field = True
        self.start()
        self.assertTrue(wait_for(lambda: self.files_now() == []), "the live backup stays on the disk")
        out = self.c.stop_dictation_and_inject()
        self.assertEqual(out["state"], "injected")
        self.assert_private()
        self.db.add_recoverable_dictation.assert_not_called()
        self.assertEqual(self.llm.method_calls, [], "a language model is asked")
        self.assertEqual(self.c.state, "idle")

    def test_a_paste_refused_by_windows_is_not_announced_as_done(self):
        self.inject.return_value = ""
        self.field = True
        self.start()
        self.assertEqual(self.c.stop_dictation_and_inject()["state"], "idle")
        self.assert_private()

    def files_now(self):
        return sorted(p.name for p in self.dir.iterdir())

    def test_a_password_field_left_before_the_end(self):
        self.field = True
        self.start()
        self.field = False
        self.c.stop_dictation_and_inject()
        self.assert_private()
        self.assertEqual(self.llm.method_calls, [], "a language model is asked")

    def test_a_password_field_entered_while_speaking(self):
        self.start()
        self.field = True
        self.c.stop_dictation_and_inject()
        self.assert_private()
        self.assertEqual(self.llm.method_calls, [], "a language model is asked")

    def test_a_password_field_entered_while_the_words_are_written_down(self):
        self.start()
        self.enter_password_field_during_transcription()
        self.c.stop_dictation_and_inject()
        self.assert_private()
        self.assertEqual(self.llm.method_calls, [], "a language model is asked")
        self.quick_action.assert_not_called()

    def test_a_password_field_entered_while_the_words_are_corrected(self):
        self.start()

        def polish(**kwargs):
            self.field = True
            return "Blue horse, seven.", 5, "gemini", "m", []

        self.llm.polish.side_effect = polish
        self.c.stop_dictation_and_inject()
        self.assert_private()

    def test_the_words_are_not_translated(self):
        self.translate_to = "fr"
        for late in (False, True):
            with self.subTest(late=late):
                self.inject.reset_mock()
                self.field = not late
                self.start()
                self.enter_password_field_during_transcription()
                self.c.stop_dictation_and_inject()
                self.assert_private()
                self.assertEqual(self.llm.method_calls, [], "a language model is asked")

    def test_the_vision_mode_reads_nothing(self):
        for late in (False, True):
            with self.subTest(late=late):
                self.inject.reset_mock()
                self.field = not late
                self.start()
                self.c.vision_aware_active = True
                self.enter_password_field_during_transcription()
                self.c.stop_dictation_and_inject()
                self.assert_private()
                self.assertEqual(self.capture.called, late)
                self.assertFalse((self.dir.parent / "area.png").exists(), "the picture stays on the disk")
                self.c.transform_prompt_architect.assert_not_called()

    def test_the_mode_that_sends_the_sound_listens_on_this_computer(self):
        self.settings["pipeline_mode"] = "multimodal_audio"
        self.field = True
        self.start()
        self.c.stop_dictation_and_inject()
        self.whisper.transcribe.assert_called()
        self.assert_private()
        self.assertEqual(self.llm.method_calls, [], "a language model is asked")

    def test_the_cleaned_up_sound_does_not_come_back(self):
        self.settings["studio_voice_enabled"] = True
        self.c.studio_voice.create_live_stream.return_value = None
        self.c.studio_voice.enhance_16k.side_effect = lambda audio, **k: (audio, {})
        self.start()
        self.enter_password_field_during_transcription()
        self.c.stop_dictation_and_inject()
        self.assert_private()

    def test_an_error_keeps_nothing_to_recover(self):
        for late in (False, True):
            with self.subTest(late=late):
                self.field = not late
                self.start()

                def transcribe(**kwargs):
                    self.field = True
                    raise RuntimeError("no decoder")

                self.whisper.transcribe.side_effect = transcribe
                out = self.c.stop_dictation_and_inject()
                self.assertEqual((out["state"], out["recoverable"]), ("error", None))
                self.inject.assert_not_called()
                self.assert_nothing_kept()
                self.assertEqual(self.c.state, "idle")

    def test_no_answer_from_the_app_keeps_the_words_on_this_computer(self):
        self.field = None
        self.quick_action.return_value = ("search_google", WORDS)
        self.start()
        self.c.stop_dictation_and_inject()
        self.assertIs(self.llm.polish.call_args.kwargs["settings"].get("strict_local_only"), True)
        self.web_search.assert_not_called()
        self.inject.assert_called_once()

    def assert_typed_and_not_kept(self):
        """Corrected on this computer and typed, without a trace. No learning from the keys typed next either."""
        self.inject.assert_called_once()
        self.assertEqual(self.inject.call_args.kwargs["text"], "Blue horse, seven.")
        self.assertIsNone(self.inject.call_args.kwargs["on_auto_learn_suggestion"])
        self.assert_nothing_kept()
        self.assertEqual(self.c.state, "idle")

    def test_no_answer_from_the_app_keeps_nothing(self):
        self.field = None
        self.start()
        self.assertEqual(self.c.stop_dictation_and_inject()["state"], "injected")
        self.assert_typed_and_not_kept()

    def test_an_app_that_stops_answering_before_the_paste_keeps_nothing(self):
        self.start()

        def polish(**kwargs):
            self.field = None
            return "Blue horse, seven.", 5, "gemini", "m", []

        self.llm.polish.side_effect = polish
        self.c.stop_dictation_and_inject()
        self.assert_typed_and_not_kept()

    def test_no_answer_keeps_no_trace_of_a_voice_command_nor_of_a_question(self):
        self.llm.answer_selection_question.return_value = ("An answer.", "local", "m", 5)
        self.c.add_to_context_basket = mock.Mock(return_value={"ok": True, "count": 1})
        for action in ("context_basket", None):
            with self.subTest(action=action):
                self.field = None
                self.quick_action.return_value = (action, "")
                self.scope["is_spoken_selection_question"] = lambda text: True
                self.start()
                self.c.selected_context = "Some text"
                self.c.stop_dictation_and_inject()
                self.db.add_history_entry.assert_not_called()
                self.assertEqual(self.files(), [])
                self.assertEqual(self.db.delete_recoverable_dictation.call_count, self.db.add_recoverable_dictation.call_count)
                self.assertNotIn("history_updated", str(self.sent))

    def test_no_answer_and_an_error_keep_nothing_to_recover(self):
        self.field = None
        self.whisper.transcribe.side_effect = RuntimeError("no decoder")
        self.start()
        out = self.c.stop_dictation_and_inject()
        self.assertEqual((out["state"], out["recoverable"]), ("error", None))
        self.assert_nothing_kept()

    def test_an_error_in_an_ordinary_field_leaves_it_to_recover(self):
        self.whisper.transcribe.side_effect = RuntimeError("no decoder")
        self.start()
        self.assertEqual(self.c.stop_dictation_and_inject()["recoverable"]["id"], "r1")

    def test_a_slow_answer_before_the_paste_still_counts(self):
        self.start()
        answers = [None, False]

        def polish(**kwargs):
            self.scope["focused_field_is_password"] = lambda win, **k: answers.pop(0) if answers else False
            return "Blue horse, seven.", 5, "gemini", "m", []

        self.llm.polish.side_effect = polish
        self.c.stop_dictation_and_inject()
        self.db.add_history_entry.assert_called_once()

    def test_a_slow_app_with_an_ordinary_field_is_kept_as_usual(self):
        dictations = 0
        for seconds in (0.4, 0.8):
            for transcription in (0, 0.2, 0.6):
                with self.subTest(answers_in=seconds, transcription=transcription):
                    self.answer_after(seconds)
                    self.whisper.transcribe.side_effect = lambda **k: time.sleep(transcription) or (WORDS, 12)
                    self.start()
                    self.c.stop_dictation_and_inject()
                    dictations += 1
                    self.assertEqual(self.db.add_history_entry.call_count, dictations)
                    self.assertEqual(len(self.files()), dictations)

    def test_an_error_in_an_ordinary_field_of_a_slow_app_leaves_it_to_recover(self):
        for seconds in (0.4, 0.8):
            with self.subTest(answers_in=seconds):
                self.answer_after(seconds)
                self.whisper.transcribe.side_effect = RuntimeError("no decoder")
                self.start()
                out = self.c.stop_dictation_and_inject()
                self.assertEqual((out["state"], (out["recoverable"] or {}).get("id")), ("error", "r1"))

    def test_a_password_field_of_a_slow_app(self):
        self.answer_after(0.8)

        def transcribe(**kwargs):
            time.sleep(0.6)
            self.field = True
            return WORDS, 12

        self.whisper.transcribe.side_effect = transcribe
        self.start()
        self.c.stop_dictation_and_inject()
        self.assert_private()

    def test_an_app_that_hangs_is_asked_once_and_nothing_is_kept(self):
        """Two dictations in a row, each held for as long as an app that never answers may hold it."""
        release, asked = threading.Event(), []
        self.addCleanup(release.set)
        self.scope["focused_field_is_password"] = lambda win, ask_browsers: asked.append(1) or release.wait(20) and False
        for _ in range(2):
            self.inject.reset_mock()
            self.start()
            t0 = time.monotonic()
            self.assertEqual(self.c.stop_dictation_and_inject()["state"], "injected")
            self.assertLess(time.monotonic() - t0, 1.5)
            self.assert_typed_and_not_kept()
        self.assertEqual(len(asked), 1)

    def test_an_ordinary_field_is_corrected_and_kept_as_usual(self):
        self.start()
        out = self.c.stop_dictation_and_inject()
        self.assertEqual(out.get("polished_text"), "Blue horse, seven.", out)
        self.assertFalse(self.llm.polish.call_args.kwargs["settings"].get("strict_local_only"))
        self.db.add_history_entry.assert_called_once()
        self.assertEqual(len(self.files()), 1)


class LiveTests(DictationCase):
    """While the person speaks, words are shown, typed and corrected online."""

    def speak_for(self, seconds):
        self.recorder.pop_completed_speech_segment = lambda **k: None

        def peek(**_):
            self.recorder._recorded_chunks += [np.full(320, 0.5, dtype=np.float32)] * 25  # the person goes on talking
            return np.full(RATE, 0.5, dtype=np.float32), len(self.recorder._recorded_chunks) - 25

        self.recorder.peek_unstreamed_speech_tail = peek
        self.start()
        time.sleep(seconds)

    def test_nothing_is_shown_nor_corrected_in_a_password_field(self):
        for answer in (True, None):
            with self.subTest(answer=answer):
                self.field = answer
                self.speak_for(0.7)
                self.c._abort_live_preview.set()
                self.finish_background()
                self.llm.polish_live_preview.assert_not_called()
                self.assertNotIn("horse", str(self.sent).lower())
                self.c.state = "idle"

    def test_a_correction_that_arrives_in_a_password_field_is_dropped(self):
        def correct(**kwargs):
            self.field = True
            return "Corrected words.", True

        self.llm.polish_live_preview.side_effect = correct
        self.speak_for(0.7)
        self.assertTrue(wait_for(lambda: self.llm.polish_live_preview.called))
        self.finish_background()
        self.assertNotIn("Corrected", str(self.sent))

    def test_the_words_already_shown_go_when_the_field_changes(self):
        self.speak_for(0.9)
        self.assertTrue(wait_for(lambda: "horse" in str(self.sent)))
        self.field = True
        self.c.cancel_dictation()
        live = [m for m in self.sent if m["type"] == "live_transcript"]
        self.assertEqual((live[-1]["text"], live[-1]["committed"], live[-1]["partial"]), ("", "", ""))


class CancelTests(DictationCase):
    def test_a_password_field_keeps_nothing(self):
        for answers in ((True, True), (True, False), (False, True)):
            with self.subTest(answers=answers):
                self.field = answers[0]
                self.start()
                self.field = answers[1]
                out = self.c.cancel_dictation()
                self.assertEqual((out["state"], out["recoverable"]), ("cancelled", None))
                self.assert_nothing_kept()
                self.db.add_recoverable_dictation.assert_not_called()

    def test_an_ordinary_field_keeps_it_as_usual(self):
        self.start()
        self.assertEqual(self.c.cancel_dictation()["recoverable"]["id"], "r1")


class ConferenceTests(DictationCase):
    """The dictation is a passage of the recording of the conference."""

    def setUp(self):
        super().setUp()
        self.c._active_conference_id = "c1"
        self.c.state, self.c.current_mode = "listening", "conference"
        self.speak()

    def dictate(self):
        self.start()
        self.recorder._recorded_chunks += [np.full(320, 0.25, dtype=np.float32) for _ in range(100)]
        self.recorder._flush_wal_chunks()

    def assert_passage_is_silent(self):
        self.recorder._flush_wal_chunks()
        start = self.c._sub_dictation_start_chunk
        for audio in (np.concatenate(self.recorder._recorded_chunks), np.fromfile(rec_mod.ACTIVE_WAL_PCM, dtype=np.float32)):
            self.assertEqual(audio.size, 250 * 320)
            self.assertTrue((audio[: start * 320] == 0.5).all())
            self.assertFalse(audio[start * 320:].any())
        self.assertTrue(self.recorder._is_recording)
        self.assertEqual((self.c.state, self.c.current_mode), ("listening", "conference"))
        rec_mod.ACTIVE_WAL_PCM.unlink()
        rec_mod.ACTIVE_WAL_META.unlink(missing_ok=True)

    def test_a_password_leaves_a_silence_in_the_conference(self):
        self.field = True
        self.dictate()
        self.c.stop_dictation_and_inject()
        self.assert_passage_is_silent()
        self.assert_private()

    def test_also_when_the_field_changes_at_the_end(self):
        self.dictate()
        self.field = True
        self.c.stop_dictation_and_inject()
        self.assert_passage_is_silent()
        self.assert_private()

    def test_also_when_it_is_cancelled(self):
        self.field = True
        self.dictate()
        self.c.cancel_dictation()
        self.assert_passage_is_silent()
        self.assert_nothing_kept()

    def test_the_conference_waits_for_the_end_of_a_dictation_to_read_the_microphone(self):
        node = next(n for n in ast.walk(main_class()) if getattr(n, "name", "") == "_conference_streaming_worker")
        self.recorder.pop_completed_speech_segment = mock.Mock(return_value=None)
        self.c.loopback_recorder = mock.Mock(is_recording=False)
        self.c._sub_dictation_active = True
        worker = threading.Thread(target=run_code(node, {"time": time, "np": np, "self": self.c}), daemon=True)
        worker.start()
        time.sleep(0.7)
        self.recorder.pop_completed_speech_segment.assert_not_called()
        self.c._sub_dictation_active = False
        self.assertTrue(wait_for(lambda: self.recorder.pop_completed_speech_segment.called))
        self.c._active_conference_id = None
        worker.join(5)


class BrowserQuestionTests(DictationCase):
    """A browser is asked whatever the settings: the words are also kept on this computer."""

    def asked(self, settings, keys):
        self.settings = settings
        self.db.get_api_keys.return_value = keys
        seen = []
        self.scope["focused_field_is_password"] = lambda win, ask_browsers: seen.append(ask_browsers)
        self.c._new_field_watch().look({"hwnd": 7})
        return seen

    def test_with_or_without_a_key_or_a_synced_history(self):
        key = {"GEMINI_API_KEY": "example"}
        self.assertEqual(self.asked({}, key), [True])
        self.assertEqual(self.asked({"kaona_id_sync_history": True}, {}), [True])
        self.assertEqual(self.asked({}, {"GEMINI_API_KEY": ""}), [True])
        self.assertEqual(self.asked({"strict_local_only": True}, key), [True])


class PhoneMicrophoneTests(_GatewayCase):
    """The page that uses the phone as a microphone types at the cursor of the computer."""

    def dictate(self, answers, action="inject_pc", pasted="x", seconds=0):
        gw, client = self.make_gateway(tls=False)
        c = gw.coordinator = mock.MagicMock(last_external_win_info={"hwnd": 7})
        c._new_field_watch.side_effect = lambda: PasswordFieldWatch(
            lambda win: time.sleep(seconds) or (answers.pop(0) if len(answers) > 1 else answers[0])
        )
        c.db.get_settings.return_value = {}
        c.db.list_style_profiles.return_value = []
        c.db.add_history_entry.return_value = {"id": "h1"}
        c.whisper.transcribe.return_value = (WORDS, 12)
        c.llm.polish.return_value = ("Blue horse, seven.", 5, "gemini", "m", [])
        body = json.dumps({"audio_base64": base64.b64encode(b"x").decode(), "action": action}).encode()
        headers = self.signed_headers(gw.token, "POST", "/api/mobile/continuity", body)
        with mock.patch("engine.audio.storage_manager.DATA_DIR", self.tmp), \
                mock.patch("engine.audio.storage_manager.load_audio_16k_any", return_value=np.full(RATE, 0.4, dtype=np.float32)), \
                mock.patch("engine.osbind.inject_text_at_cursor", return_value=pasted) as self.inject:
            out = client.post("/api/mobile/continuity", content=body, headers={**headers, "Content-Type": "application/json"}).json()
        return c, out

    def test_a_password_field(self):
        for answers in ([True], [False, True]):
            with self.subTest(answers=list(answers)):
                corrected = len(answers) > 1
                c, out = self.dictate(answers)
                self.inject.assert_called_once_with(WORDS, 7, private=True)
                self.assertTrue(out["ok"])
                self.assertNotIn("horse", str(out).lower())
                self.assertEqual(c.llm.polish.called, corrected)
                c.db.add_history_entry.assert_not_called()
                c.memory.upsert_single_item.assert_not_called()
                c.ws_manager.broadcast_threadsafe.assert_not_called()

    def test_no_answer_is_typed_and_kept_nowhere(self):
        for answers in ([None], [False, None]):
            with self.subTest(answers=list(answers)):
                c, out = self.dictate(answers)
                self.assertEqual(self.inject.call_args.args[0], "Blue horse, seven.")
                self.assertTrue(out["injected_on_pc"])
                self.assertNotIn("horse", str(out).lower())
                c.db.add_history_entry.assert_not_called()
                c.memory.upsert_single_item.assert_not_called()
                c.ws_manager.broadcast_threadsafe.assert_not_called()

    def test_a_slow_app_with_an_ordinary_field_is_kept(self):
        c, out = self.dictate([False], seconds=0.8)
        self.assertEqual(out["polished_text"], "Blue horse, seven.")
        c.db.add_history_entry.assert_called_once()

    def test_the_phone_knows_when_windows_refused_the_paste(self):
        self.assertIs(self.dictate([True])[1]["injected_on_pc"], True)
        self.assertIs(self.dictate([True], pasted="")[1]["injected_on_pc"], False)

    def test_another_field(self):
        c, out = self.dictate([False, False])
        self.assertEqual(out["polished_text"], "Blue horse, seven.")
        self.assertFalse(c.llm.polish.call_args.args[6].get("strict_local_only"))
        c.db.add_history_entry.assert_called_once()


class WatchTests(unittest.TestCase):
    def setUp(self):
        # The question left waiting by one test is not that of the next one.
        patcher = mock.patch.object(PasswordFieldWatch, "_running", {})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_the_first_yes_is_kept(self):
        answers, told = [True, False], []
        watch = PasswordFieldWatch(lambda win: answers.pop(0), lambda: told.append(1))
        self.assertTrue(watch.look({}))
        self.assertTrue(watch.look({}))
        self.assertEqual((watch.open, told), (False, [1]))

    def test_an_app_that_hangs_does_not_hold_the_dictation(self):
        release = threading.Event()
        watch = PasswordFieldWatch(lambda win: release.wait(5))
        t0 = time.monotonic()
        self.assertFalse(watch.look({}, timeout=0.1))
        self.assertLess(time.monotonic() - t0, 1)
        self.assertFalse(watch.open)
        release.set()
        self.assertTrue(wait_for(lambda: watch.private), "a late yes still counts")

    def test_an_error_is_not_an_ordinary_field(self):
        watch = PasswordFieldWatch(mock.Mock(side_effect=OSError))
        self.assertFalse(watch.look({}))
        self.assertFalse(watch.open)

    def test_it_asks_again_until_the_browser_answers(self):
        answers = [None, None, True]
        self.assertTrue(PasswordFieldWatch(lambda win: answers.pop(0)).settle({}, 3))
        watch = PasswordFieldWatch(lambda win: False)
        self.assertFalse(watch.settle({}, 3))
        self.assertTrue(watch.open)

    def test_a_slow_answer_is_heard_without_a_second_question(self):
        for seconds in (0.4, 0.8):
            for answer in (False, True):
                with self.subTest(answers_in=seconds, answer=answer):
                    asked = []
                    watch = PasswordFieldWatch(lambda win: asked.append(1) or time.sleep(seconds) or answer)
                    self.assertFalse(watch.look({}))
                    self.assertFalse(watch.open)
                    self.assertIs(watch.settle({}, 1), answer)
                    self.assertEqual((watch.open, len(asked)), (not answer, 1))

    def test_the_error_of_an_app_that_hangs_is_not_an_ordinary_field(self):
        watch = PasswordFieldWatch(lambda win: time.sleep(1.2) or False)
        watch.settle({}, 2)
        self.assertFalse(watch.open)
        watch.settle({}, 0.5)
        self.assertFalse(watch.open)

    def test_an_app_that_hangs_holds_neither_another_window_nor_its_own_for_ever(self):
        release, asked = threading.Event(), []
        self.addCleanup(release.set)
        hangs = PasswordFieldWatch(lambda win: asked.append(win) or release.wait(20))
        hangs.settle({"hwnd": 1}, 0.5)
        hangs.look({"hwnd": 1}, 0.05)
        self.assertEqual(len(asked), 1)
        watch = PasswordFieldWatch(lambda win: False)
        watch.look({"hwnd": 2})
        self.assertTrue(watch.open)
        watch.look({"hwnd": 1}, 0.05)
        self.assertFalse(watch.open)
        with mock.patch("engine.shared.password_field.GIVEN_UP", 0):
            watch.look({"hwnd": 1})
        self.assertTrue(watch.open)

    def test_the_answer_to_an_earlier_dictation_says_nothing_of_this_one(self):
        PasswordFieldWatch(lambda win: time.sleep(0.4) or False).look({}, 0.05)
        self.assertTrue(PasswordFieldWatch(lambda win: True).settle({}, 1))

    def test_the_answer_before_the_paste(self):
        """`field`: what the app says before the correction, then before the paste. None: it does not know."""
        for field, kept in (((False, False), True), ((False, None), False), ((None, False), False)):
            with self.subTest(field=field):
                now = [field[0]]
                watch = PasswordFieldWatch(lambda win: now[0])
                watch.settle_before_correction({}, 0.1)
                now[0] = field[1]
                self.assertFalse(watch.settle_before_paste({}, 0))
                self.assertIs(watch.open, kept)

    def test_a_late_no_does_not_hide_a_newer_answer(self):
        release = threading.Event()
        calls = []

        def ask(win):
            calls.append(1)
            if len(calls) == 1:
                release.wait(5)
                return False
            return None

        watch = PasswordFieldWatch(ask)
        watch.look({}, timeout=0.05)
        watch.look({}, timeout=1)
        release.set()
        time.sleep(0.1)
        self.assertFalse(watch.open)


if __name__ == "__main__":
    unittest.main()
