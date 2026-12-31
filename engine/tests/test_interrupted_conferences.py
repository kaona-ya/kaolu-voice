"""A meeting left « recording » by an engine that stopped is a finished one at the next start, with its words."""
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace

from engine.storage.db import DatabaseManager
from engine.tests import test_kaona_id_clocks
from engine.tests.test_password_field_dictation import main_class, run_code

SEGMENTS = [{"id": "seg_1", "speaker": "Interlocuteur 2", "start_sec": 0.0, "end_sec": 4.0, "text": "Blue horse seven."}]


def close_interrupted(db):
    node = next(n for n in main_class().body if getattr(n, "name", "") == "_close_interrupted_conferences")
    run_code(node, {})(SimpleNamespace(db=db))


class InterruptedConferences(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.db = DatabaseManager(Path(tmp.name) / "test.sqlite")
        self.close = lambda: close_interrupted(self.db)

    def add(self, **fields):
        return self.db.upsert_conference({"title": "Conférence", "participants": ["Vous", "Interlocuteur 2"], **fields})["id"]

    def test_words_kept_and_status_closed(self):
        conf_id = self.add(segments=SEGMENTS, full_transcript="Blue horse seven.", duration_sec=4.0, status="recording",
                           compacted_data={"context_overview": "Overview", "bookmarks": [{"id": "bm_1"}]}, human_notes="mine")
        before = self.db.get_conference(conf_id)
        self.close()
        after = self.db.get_conference(conf_id)
        self.assertEqual(after["status"], "completed")
        for key in set(before) - {"status"}:
            self.assertEqual(after[key], before[key], key)
        self.assertEqual(self.db.list_interrupted_conferences(), [])

    def test_nothing_heard_leaves_no_placeholder(self):
        conf_id = self.add(segments=[], status="recording", compacted_data={"context_overview": "Enregistrement en cours"})
        self.close()
        after = self.db.get_conference(conf_id)
        self.assertEqual((after["status"], after["compacted_data"]["context_overview"]), ("completed", ""))

    def test_finished_ones_are_left_alone(self):
        conf_id = self.add(segments=SEGMENTS, status="completed")
        before = self.db.get_conference(conf_id)
        self.close()
        self.assertEqual(self.db.get_conference(conf_id), before)


class OnTwoComputers(test_kaona_id_clocks.AccountTestCase):
    def setUp(self):
        super().setUp()
        self.account = test_kaona_id_clocks.DatedAccount()
        self.now = 1_767_607_200_000

    at = test_kaona_id_clocks.ClockTests.at

    def test_the_whole_meeting_replaces_the_copy_closed_elsewhere(self):
        first, a = self.computer("a")
        second, b = self.computer("b")
        for sync in (a, b):
            sync.choose_meetings_notes(True)

        def write(lines, status):
            segments = [{**SEGMENTS[0], "id": f"seg_{i}", "start_sec": i * 5.0} for i in range(lines)]
            first.upsert_conference({"id": "m1", "title": "Budget", "segments": segments, "status": status})

        with self.at(0):
            write(3, "recording")
            a._sync_items("t")
        with self.at(0):
            b._sync_items("t")
        self.assertEqual(second.get_conference("m1")["status"], "recording")
        with self.at(0):
            write(50, "completed")
            a._sync_items("t")
        with self.at(0):
            close_interrupted(second)
            b._sync_items("t")
        with self.at(0):
            a._sync_items("t")
        for db in (first, second):
            self.assertEqual(len(db.get_conference("m1")["segments"]), 50)

    def test_a_meeting_being_corrected_is_not_replaced_meanwhile(self):
        first, a = self.computer("a")
        second, b = self.computer("b")
        for sync in (a, b):
            sync.choose_meetings_notes(True)
        with self.at(0):
            first.upsert_conference({"id": "m1", "title": "Budget"})
            a._sync_items("t")
        with b.meetings_lock:
            with self.at(0):
                received = threading.Thread(target=b._sync_items, args=("t",))
                received.start()
                received.join(0.3)
                self.assertIsNone(second.get_conference("m1"))
        received.join(5)
        self.assertEqual(second.get_conference("m1")["title"], "Budget")


if __name__ == "__main__":
    unittest.main()
