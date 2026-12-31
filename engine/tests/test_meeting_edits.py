"""A meeting keeps its summary, its translations and its title when a name or a line is changed by hand."""

import copy
import threading
import unittest
from pathlib import Path
from unittest import mock

from engine.brain import llm_polish, meeting_edits
from engine.brain.conference_engine import (
    ConferenceSpeakerTracker, build_compacted_conference, merge_ai_synthesis_into_compacted,
)
from engine.tests.test_password_field_dictation import main_class, run_code

AI = """{"auto_title": "Room plan", "context_overview": "Interlocuteur 2 shows the plan of the room to Vous.",
"topics": ["Room"], "key_points": ["**Interlocuteur 2** : four speakers"],
"by_speaker": {"Vous": ["asks about the bar"], "Interlocuteur 2": ["shows the plan"]},
"action_items": ["Interlocuteur 2 sends the plan"],
"compacted_turns": [{"speaker": "Interlocuteur 2", "start_sec": 0, "end_sec": 9, "text": "The plan has four speakers."}]}"""


class Refused(Exception):
    def __init__(self, status_code, detail):
        super().__init__(detail)
        self.status_code = status_code


class FakeDb:
    def __init__(self, meeting):
        self.meeting = copy.deepcopy(meeting)

    def get_conference(self, _):
        return copy.deepcopy(self.meeting)

    def upsert_conference(self, data):
        """None for the notes and the audio: what is saved stays, as in the database."""
        kept = {k for k in ("human_notes", "granola_summary", "audio_path") if data.get(k) is None}
        self.meeting = {**(self.meeting or {}), **{k: copy.deepcopy(v) for k, v in data.items() if k not in kept}}
        return self.get_conference("")

    def delete_conference(self, _):
        self.meeting = None
        return True

    def list_snippets(self):
        return []

    def get_settings(self):
        return {}

    get_api_keys = get_settings

    def list_dictionary(self):
        return []

    list_speaker_voiceprints = list_dictionary


def meeting(ai=True):
    segments = [
        {"id": "a", "speaker": "Vous", "start_sec": 0, "end_sec": 4, "text": "Tu as le plan de la salle ?"},
        {"id": "b", "speaker": "Interlocuteur 2", "start_sec": 4, "end_sec": 9, "text": "Oui, avec quatre enceintes."},
    ]
    built = build_compacted_conference("Meeting", ["Vous", "Interlocuteur 2"], segments)
    if ai:
        built = merge_ai_synthesis_into_compacted(AI, built, built["participants"])
        built["compacted_data"]["ai_summary"] = True
    return {"id": "m", "status": "completed", "duration_sec": 9.0, "human_notes": "my notes", **built}


class MeetingCase(unittest.TestCase):
    METHODS = (
        "update_conference", "translate_conference", "enrich_conference_ai", "_rename_live_speaker",
        "save_conference_human_notes", "enrich_conference_hybrid_notes", "delete_conference",
        "reconstruct_conference_from_audio", "confirm_conference_speaker",
    )

    def setUp(self):
        scope = {
            "build_compacted_conference": build_compacted_conference, "meeting_edits": meeting_edits,
            "merge_ai_synthesis_into_compacted": merge_ai_synthesis_into_compacted,
            "build_conference_llm_prompt": lambda **k: ("", ""), "build_hybrid_notes_prompts": lambda *a: ("", ""),
            "HTTPException": Refused, "DATA_DIR": Path("missing"),
            "is_untranslated": llm_polish.is_untranslated, "TranslationUnavailable": llm_polish.TranslationUnavailable,
        }
        body = {n.name: n for n in main_class().body if getattr(n, "name", "") in self.METHODS}
        self.c = mock.MagicMock()
        self.c._active_conference_id = None
        self.c._meetings_lock = threading.RLock()
        for name in self.METHODS:
            setattr(self.c, name, run_code(body[name], scope).__get__(self.c))
        self.asked = []
        self.c.llm.translate_text.side_effect = self.translate
        self.open(meeting())

    def open(self, value):
        self.db = self.c.db = FakeDb(value)

    def translate(self, text, target_lang, **_):
        self.asked.append(text)
        return "\n".join(
            line.replace("] ", f"] {target_lang}:", 1) if line.startswith("[") else f"{target_lang}:{line}"
            for line in text.splitlines()
        ), "Gemini", "gemini", 1


class RenameTests(MeetingCase):
    def test_the_new_name_is_everywhere_and_the_summary_stays(self):
        saved = self.c.update_conference("m", {"rename_speaker": {"old": "Interlocuteur 2", "new": "Nora"}})
        data = saved["compacted_data"]
        self.assertEqual(data["context_overview"], "Nora shows the plan of the room to Vous.")
        self.assertEqual(data["key_points"], ["**Nora** : four speakers"])
        self.assertEqual(list(data["by_speaker"]), ["Vous", "Nora"])
        self.assertEqual(data["action_items"], ["Nora sends the plan"])
        self.assertEqual(data["compacted_turns"][0]["speaker"], "Nora")
        self.assertEqual([s["speaker"] for s in saved["segments"]], ["Vous", "Nora"])
        self.assertNotIn("Interlocuteur 2", saved["compacted_summary"] + saved["full_transcript"])

    def test_vous_is_only_replaced_where_it_is_a_person(self):
        data = {"key_points": ["**Vous** : je m'en charge", "Vous pouvez venir"], "by_speaker": {"Vous": ["x"]}}
        self.assertEqual(
            meeting_edits.rename_everywhere(data, "Vous", "Lina"),
            {"key_points": ["**Lina** : je m'en charge", "Vous pouvez venir"], "by_speaker": {"Lina": ["x"]}},
        )

    def test_part_of_a_word_is_left_alone(self):
        self.assertEqual(meeting_edits.rename_everywhere("Sam and Samuel", "Sam", "Alex"), "Alex and Samuel")

    def test_two_people_who_are_one(self):
        self.assertEqual(
            meeting_edits.rename_everywhere({"Nora": ["a"], "Interlocuteur 2": ["b"]}, "Interlocuteur 2", "Nora"),
            {"Nora": ["a", "b"]},
        )

    def test_the_meeting_being_recorded_keeps_the_new_name(self):
        self.c._active_conference_id = "m"
        self.c._conf_participants = ["Vous", "Interlocuteur 2"]
        self.c._conf_segments = [{"speaker": "Interlocuteur 2"}]
        self.c.update_conference("m", {"title": "Plan", "rename_speaker": {"old": "Interlocuteur 2", "new": "Nora"}})
        self.assertEqual(self.c._conf_participants, ["Vous", "Nora"])
        self.assertEqual(self.c._conf_segments, [{"speaker": "Nora"}])
        self.assertEqual((self.c._conf_title, self.c._conf_title_by_user), ("Plan", True))

    def test_without_a_model_the_summary_follows_the_text(self):
        self.open(meeting(ai=False))
        segments = self.db.get_conference("m")["segments"]
        segments[1]["text"] = "Oui, avec huit enceintes."
        saved = self.c.update_conference("m", {"segments": segments})
        self.assertIn("huit", str(saved["compacted_data"]["key_points"]) + saved["compacted_summary"])


class TitleTests(MeetingCase):
    def enrich(self):
        self.c.llm.generate_structured_text.return_value = (AI, "Gemini", "m", 1)
        return self.c.enrich_conference_ai("m")

    def test_a_title_typed_by_hand_stays_when_the_summary_is_written_again(self):
        self.c.update_conference("m", {"title": "My title"})
        self.assertEqual(self.enrich()["title"], "My title")
        self.assertEqual(self.enrich()["title"], "My title")

    def test_a_title_nobody_typed_is_found_by_the_model(self):
        self.assertEqual(self.enrich()["title"], "Room plan")

    def test_no_answer_keeps_the_summary_already_written(self):
        self.c.llm.generate_structured_text.return_value = ("", "", "", 0)
        self.assertIn("shows the plan", self.c.enrich_conference_ai("m")["compacted_data"]["context_overview"])


class WhileTheModelWritesTests(MeetingCase):
    """What is changed by hand during an answer that takes seconds is still there after it."""

    def answer(self, meanwhile, text=AI):
        def reply(**_):
            meanwhile()
            return text, "Gemini", "m", 1

        self.c.llm.generate_structured_text.side_effect = reply

    def test_a_title_and_a_name(self):
        def meanwhile():
            self.c.update_conference("m", {"title": "My title"})
            self.c.update_conference("m", {"rename_speaker": {"old": "Interlocuteur 2", "new": "Nora"}})

        self.open(meeting(ai=False))
        self.answer(meanwhile)
        saved = self.c.enrich_conference_ai("m")
        self.assertEqual(saved["title"], "My title")
        self.assertEqual([s["speaker"] for s in saved["segments"]], ["Vous", "Nora"])
        self.assertEqual(saved["compacted_data"]["action_items"], ["Nora sends the plan"])
        self.assertNotIn("Interlocuteur 2", saved["compacted_summary"] + saved["full_transcript"])

    def test_a_name_that_another_person_had_before(self):
        def meanwhile():
            self.c.update_conference("m", {"rename_speaker": {"old": "Vous", "new": "Julie"}})
            self.c.update_conference("m", {"rename_speaker": {"old": "Interlocuteur 2", "new": "Vous"}})

        for turned in (False, True):
            value = meeting()
            if turned:
                value["segments"] = value["segments"][::-1]
            self.open(value)
            self.answer(meanwhile)
            data = self.c.enrich_conference_ai("m")["compacted_data"]
            self.assertEqual(data["by_speaker"], {"Julie": ["asks about the bar"], "Vous": ["shows the plan"]})
            self.assertEqual(data["compacted_turns"][0]["speaker"], "Vous")

    def test_a_corrected_line_and_notes(self):
        def meanwhile():
            self.c.update_conference("m", {"line": {"id": "b", "text": "Oui, avec huit enceintes."}})
            self.c.save_conference_human_notes("m", "more notes")

        self.answer(meanwhile)
        saved = self.c.enrich_conference_ai("m")
        self.assertEqual(saved["segments"][1]["text"], "Oui, avec huit enceintes.")
        self.assertIn("huit", saved["full_transcript"])
        self.assertEqual(saved["human_notes"], "more notes")
        self.assertIn("shows the plan", saved["compacted_data"]["context_overview"])

    def test_a_deleted_meeting_does_not_come_back(self):
        for run in (self.c.enrich_conference_ai, self.c.enrich_conference_hybrid_notes):
            self.open(meeting())
            self.answer(lambda: self.c.delete_conference("m"))
            with self.assertRaises(Refused):
                run("m")
            self.assertIsNone(self.db.meeting)

    def test_notes_merged_with_the_text(self):
        def meanwhile():
            self.assertEqual(self.db.meeting["human_notes"], "first notes")
            self.c.save_conference_human_notes("m", "first notes and more")
            self.c.update_conference("m", {"title": "My title"})

        self.answer(meanwhile, "## Merged notes, long enough")
        saved = self.c.enrich_conference_hybrid_notes("m", "first notes")
        self.assertEqual((saved["human_notes"], saved["title"]), ("first notes and more", "My title"))
        self.assertEqual(saved["granola_summary"], "## Merged notes, long enough")


class LineTests(MeetingCase):
    def test_two_corrections_sent_from_the_same_page(self):
        self.c.update_conference("m", {"line": {"id": "a", "text": "Tu as le plan ?"}})
        saved = self.c.update_conference("m", {"line": {"id": "b", "speaker": "Vous"}})
        self.assertEqual([(s["speaker"], s["text"]) for s in saved["segments"]],
                         [("Vous", "Tu as le plan ?"), ("Vous", "Oui, avec quatre enceintes.")])

    def test_a_line_that_is_gone(self):
        with self.assertRaises(Refused):
            self.c.update_conference("m", {"line": {"id": "z", "text": "x"}})

    def test_notes_saved_while_a_line_is_corrected(self):
        started, real = threading.Event(), self.db.list_dictionary

        def slow():
            started.set()
            other.join(0.2)
            return real()

        self.db.list_dictionary = slow
        other = threading.Thread(target=lambda: started.wait(5) and self.c.save_conference_human_notes("m", "new notes"))
        other.start()
        self.c.update_conference("m", {"line": {"id": "a", "text": "Tu as le plan ?"}})
        other.join(5)
        self.assertEqual(self.db.meeting["human_notes"], "new notes")
        self.assertEqual(self.db.meeting["segments"][0]["text"], "Tu as le plan ?")


class TranscribeAgainTests(MeetingCase):
    def test_nothing_heard_leaves_the_text(self):
        self.db.meeting["audio_path"] = "gone.wav"
        before = copy.deepcopy(self.db.meeting)
        with self.assertRaises(Refused):
            self.c.reconstruct_conference_from_audio("m")
        self.assertEqual(self.db.meeting, before)


class ConfirmedNameTests(MeetingCase):
    def test_only_the_voice_that_was_named_changes(self):
        people = ["Vous", "Interlocuteur 2", "Interlocuteur 3"]
        lines = [("Interlocuteur 2", "spk_1"), ("Vous", None), ("Interlocuteur 3", "spk_2")]
        segments = [
            {"id": str(i), "speaker": who, "cluster_id": voice, "start_sec": i, "end_sec": i + 1, "text": "Une phrase entière."}
            for i, (who, voice) in enumerate(lines)
        ]
        self.open({"id": "m", "status": "recording", **build_compacted_conference("Meeting", people, copy.deepcopy(segments))})
        self.c._active_conference_id = "m"
        self.c._conf_participants, self.c._conf_segments = list(people), copy.deepcopy(segments)
        tracker = self.c._conf_speaker_tracker = ConferenceSpeakerTracker(list(people))
        tracker.loopback_clusters.update({"spk_1": {"label": "Interlocuteur 2"}, "spk_2": {"label": "Interlocuteur 3"}})
        saved = self.c.confirm_conference_speaker("m", "Interlocuteur 3", "Marc")
        for found in (saved["segments"], self.c._conf_segments):
            self.assertEqual([s["speaker"] for s in found], ["Interlocuteur 2", "Vous", "Marc"])
        self.assertEqual([v["label"] for v in tracker.loopback_clusters.values()], ["Interlocuteur 2", "Marc"])


class EndTests(unittest.TestCase):
    """The end asked twice: once by the button, once by the app being closed."""

    def setUp(self):
        self.c = c = mock.MagicMock()
        c._lock, c._conference_end, c._active_conference_id = threading.RLock(), None, "m"
        c.db = FakeDb({"id": "m", "duration_sec": 0})
        body = {n.name: n for n in main_class().body if getattr(n, "name", "") in ("stop_conference", "_conference_saved")}
        for name, node in body.items():
            setattr(c, name, run_code(node, {"threading": threading}).__get__(c))
        self.ended, self.saving = 0, threading.Event()

        def end(mine):
            self.ended += 1
            self.saving.wait(5)
            c.db.upsert_conference({"id": "m", "duration_sec": 600})
            c._conference_saved(mine)
            return c.db.get_conference("m")

        c._end_conference = end

    def test_the_second_waits_for_the_meeting_to_be_saved(self):
        answers = []
        both = [threading.Thread(target=lambda: answers.append(self.c.stop_conference())) for _ in range(2)]
        for one in both:
            one.start()
        self.saving.set()
        for one in both:
            one.join(5)
        self.assertEqual(([a["duration_sec"] for a in answers], self.ended), ([600, 600], 1))
        self.assertIsNone(self.c._conference_end)

    def test_an_end_that_fails_can_be_asked_again(self):
        self.c._end_conference = mock.Mock(side_effect=OSError)
        with self.assertRaises(OSError):
            self.c.stop_conference()
        self.assertIsNone(self.c._conference_end)


class NameSuggestionTests(unittest.TestCase):
    SEGMENTS = [
        {"id": "a", "speaker": "Vous", "source": "mic", "start_sec": 0, "end_sec": 4, "text": "Salut Marc, tu as le plan ?"},
        {"id": "b", "speaker": "Interlocuteur 2", "start_sec": 4, "end_sec": 9, "text": "Oui, le voilà."},
    ]

    def found(self, dismissed=()):
        built = build_compacted_conference(
            "Meeting", ["Vous", "Interlocuteur 2"], copy.deepcopy(self.SEGMENTS), dismissed_suggestions=list(dismissed)
        )
        return [(s["current_speaker"], s["suggested_name"], s["segment_id"]) for s in built["compacted_data"]["speaker_suggestions"]]

    def test_found_then_set_aside(self):
        self.assertEqual(self.found(), [("Interlocuteur 2", "Marc", "a")])
        self.assertEqual(self.found(["marc", "Interlocuteur 2:marc"]), [])


class TranslationTests(MeetingCase):
    def test_text_and_summary_keep_their_shape(self):
        saved = self.c.translate_conference("m", "es")
        self.assertEqual([s["translated_text"] for s in saved["segments"]],
                         ["es:Tu as le plan de la salle ?", "es:Oui, avec quatre enceintes."])
        part = saved["compacted_data"]["translations"]["es"]
        self.assertEqual(part["action_items"], ["es:Interlocuteur 2 sends the plan"])
        self.assertEqual(part["by_speaker"]["Vous"], ["es:asks about the bar"])
        self.assertEqual(part["compacted_turns"][0]["text"], "es:The plan has four speakers.")
        self.assertEqual(saved["human_notes"], "my notes")
        self.assertLessEqual(len(self.asked), 2)

    def test_a_second_language_keeps_the_first(self):
        self.c.translate_conference("m", "es")
        self.c.translate_conference("m", "de")
        self.asked.clear()
        saved = self.c.translate_conference("m", "es")
        self.assertEqual(self.asked, [])
        self.assertEqual(saved["segments"][0]["translated_text"], "es:Tu as le plan de la salle ?")

    def test_a_corrected_line_is_the_only_one_translated_again(self):
        self.c.translate_conference("m", "es")
        segments = self.db.get_conference("m")["segments"]
        segments[1]["text"] = "Oui, avec huit enceintes."
        saved = self.c.update_conference("m", {"segments": segments})
        self.assertNotIn("translated_text", saved["segments"][1])
        self.assertIn("translated_text", saved["segments"][0])
        self.asked.clear()
        self.c.translate_conference("m", "es")
        self.assertEqual(self.asked, ["Oui, avec huit enceintes."])

    def test_a_corrected_translation_is_kept(self):
        self.c.translate_conference("m", "es")
        segments = self.db.get_conference("m")["segments"]
        segments[0]["translated_text"] = "¿Tienes el plano?"
        self.c.update_conference("m", {"segments": segments})
        self.c.translate_conference("m", "de")
        self.assertEqual(self.c.translate_conference("m", "es")["segments"][0]["translated_text"], "¿Tienes el plano?")

    def test_numbers_lost_by_the_model_are_asked_one_by_one(self):
        def lose(text, target_lang, **k):
            return ("one block", "G", "g", 1) if text.startswith("[1]") else self.translate(text, target_lang)

        self.c.llm.translate_text.side_effect = lose
        saved = self.c.translate_conference("m", "es")
        self.assertEqual(saved["segments"][1]["translated_text"], "es:Oui, avec quatre enceintes.")

    def test_nothing_answers(self):
        self.c.llm.translate_text.side_effect = lambda text, **k: (text, "Local", llm_polish.TRANSLATION_UNAVAILABLE, 0)
        with self.assertRaises(llm_polish.TranslationUnavailable):
            self.c.translate_conference("m", "es")
        self.assertNotIn("translated_text", self.db.meeting["segments"][0])


if __name__ == "__main__":
    unittest.main()
