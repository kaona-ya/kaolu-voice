"""Meetings and notes go to the Kaolu Account only after a yes given on this computer.
Temporary databases and an account in memory: no network."""
import json
import tempfile
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from engine.storage import db as db_module
from engine.storage.db import DEFAULT_SETTINGS, DatabaseManager
from engine.sync import kaona_id


class FakeAccount:
    """The rules of /v1/me/speech: one row per (kind, id), the newest `at` wins, deletions are tombstones."""

    def __init__(self):
        self.rows = {}
        self.clock = 0
        self.received = []

    def http(self, method, path, body=None, token=None):
        if method == "GET":
            since = int(path.split("since=")[1])
            rows = sorted((r for r in self.rows.values() if r["saved"] > since), key=lambda r: r["saved"])
            items = [{k: r[k] for k in ("kind", "id", "data", "at", "deleted")} for r in rows]
            return {"items": json.loads(json.dumps(items)), "now": self.clock, "more": False}
        for it in body["items"]:
            self.received.append(it)
            self.put(it["kind"], it["id"], it.get("data"), it["at"], bool(it.get("deleted")))
        return {}

    def put(self, kind, iid, data, at, deleted=False):
        old = self.rows.get((kind, iid))
        if old and old["at"] >= at:
            return
        self.clock += 1
        self.rows[(kind, iid)] = {
            "kind": kind, "id": iid, "data": None if deleted else data, "at": at, "deleted": deleted, "saved": self.clock,
        }

    def sent(self, *kinds):
        return [i for i in self.received if i["kind"] in kinds]


def now_ms():
    return int(time.time() * 1000)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


class AccountTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        for module, name in ((kaona_id, "SESSION_TOKEN_PATH"), (db_module, "SECRETS_PATH")):
            patcher = mock.patch.object(module, name, Path(self.tmp.name) / f"no-{name}")
            patcher.start()
            self.addCleanup(patcher.stop)
        self.account = FakeAccount()

    def computer(self, name="a", stored=None):
        """A signed-in computer. stored: the value of the former switch, as an earlier version wrote it."""
        db = DatabaseManager(Path(self.tmp.name) / f"{name}.sqlite")
        if stored is not None:
            db.update_settings({"kaona_id_sync_conferences": stored})
        sync = kaona_id.KaonaIdSync(db)
        sync._memory_token = "test-token"
        sync._http = self.account.http
        return db, sync


class MeetingsNotesChoiceTests(AccountTestCase):
    def one_of_each(self, db):
        note = db.upsert_note("Buy oat milk", title="Shopping")
        meeting = db.upsert_conference({
            "title": "Weekly", "full_transcript": "Hello", "segments": [{"id": "seg_1", "start_sec": 0.0, "text": "Hello"}],
        })
        return note, meeting

    def changed_elsewhere(self, note, updated_at, at=None):
        """Another device sends its version of this note, changed at updated_at."""
        iid = kaona_id._key_id(note["id"])
        data = {**self.account.rows[("note", iid)]["data"], "content": "from elsewhere", "updated_at": updated_at}
        self.account.put("note", iid, data, at or now_ms())

    # ------------------------------------------------------------ nothing before a yes

    def test_new_profile_has_no_answer_and_sends_nothing(self):
        self.assertNotIn("kaona_id_sync_conferences", DEFAULT_SETTINGS)
        db, sync = self.computer()
        self.one_of_each(db)
        self.assertTrue(sync.status()["ask_meetings_notes"])
        self.assertFalse(sync.status()["sync_meetings_notes"])
        sync._sync_items("t")
        self.assertEqual(self.account.sent("note", "conference"), [])

    def test_value_left_by_an_earlier_version_is_not_an_answer(self):
        for stored in (True, False):
            with self.subTest(stored=stored):
                db, sync = self.computer(f"old-{stored}", stored=stored)
                self.one_of_each(db)
                self.assertTrue(sync.status()["ask_meetings_notes"])
                sync._sync_items("t")
                self.assertEqual(self.account.sent("note", "conference"), [])

    def test_not_asked_when_signed_out_or_strictly_local(self):
        db, sync = self.computer()
        db.update_settings({"strict_local_only": True})
        self.assertFalse(sync.status()["ask_meetings_notes"])
        db.update_settings({"strict_local_only": False})
        self.assertTrue(sync.status()["ask_meetings_notes"])
        sync._memory_token = None
        self.assertFalse(sync.status()["ask_meetings_notes"])

    def test_items_of_the_account_are_not_taken_before_a_yes(self):
        other_db, other = self.computer("other")
        self.one_of_each(other_db)
        other.choose_meetings_notes(True)
        other._sync_items("t")
        db, sync = self.computer()
        sync._sync_items("t")
        self.assertEqual(db.list_notes(), [])
        self.assertEqual(db.list_conferences(), [])

    # ------------------------------------------------------------ yes, no, and back

    def test_yes_sends_and_receives(self):
        other_db, other = self.computer("other")
        other_note, other_meeting = self.one_of_each(other_db)
        other.choose_meetings_notes(True)
        other._sync_items("t")
        db, sync = self.computer()
        mine, _ = self.one_of_each(db)
        # A round before the answer moves the cursor past the account's items: the yes must still bring them.
        sync._sync_items("t")
        status = sync.choose_meetings_notes(True)
        self.assertTrue(status["sync_meetings_notes"])
        self.assertFalse(status["ask_meetings_notes"])
        sync._sync_items("t")
        self.assertIn(other_note["id"], {n["id"] for n in db.list_notes()})
        self.assertIn(other_meeting["id"], {m["id"] for m in db.list_conferences()})
        self.assertIn(kaona_id._key_id(mine["id"]), {i["id"] for i in self.account.sent("note")})

    def test_no_is_kept_and_never_asked_again(self):
        db, sync = self.computer()
        self.one_of_each(db)
        self.assertFalse(sync.choose_meetings_notes(False)["ask_meetings_notes"])
        again = kaona_id.KaonaIdSync(DatabaseManager(db.db_path))
        again._memory_token = "test-token"
        again._http = self.account.http
        self.assertFalse(again.status()["ask_meetings_notes"])
        self.assertFalse(again.status()["sync_meetings_notes"])
        again._sync_items("t")
        self.assertEqual(self.account.sent("note", "conference"), [])

    def test_turning_off_deletes_nothing_on_either_side(self):
        db, sync = self.computer()
        note, meeting = self.one_of_each(db)
        sync.choose_meetings_notes(True)
        sync._sync_items("t")
        sync.choose_meetings_notes(False)
        sync._sync_items("t")
        self.assertEqual([i for i in self.account.received if i.get("deleted")], [])
        self.assertEqual(len(db.list_notes()), 1)
        self.assertEqual(len(db.list_conferences()), 1)

    def test_a_deletion_made_while_off_never_reaches_the_account(self):
        db, sync = self.computer()
        note, meeting = self.one_of_each(db)
        sync.choose_meetings_notes(True)
        sync._sync_items("t")
        sync.choose_meetings_notes(False)
        sync._sync_items("t")
        db.delete_note(note["id"])
        db.delete_conference(meeting["id"])
        sync._sync_items("t")
        sync.choose_meetings_notes(True)
        sync._sync_items("t")
        sync._sync_items("t")
        self.assertEqual([i for i in self.account.received if i.get("deleted")], [])
        # What the account kept comes back here.
        self.assertEqual([n["id"] for n in db.list_notes()], [note["id"]])
        self.assertEqual([m["id"] for m in db.list_conferences()], [meeting["id"]])

    def test_a_deletion_made_while_on_is_still_sent(self):
        db, sync = self.computer()
        note, _ = self.one_of_each(db)
        sync.choose_meetings_notes(True)
        sync._sync_items("t")
        db.delete_note(note["id"])
        sync._sync_items("t")
        self.assertEqual(
            [i["id"] for i in self.account.received if i.get("deleted")], [kaona_id._key_id(note["id"])]
        )

    def test_a_newer_change_made_while_off_is_not_replaced_by_the_account(self):
        db, sync = self.computer()
        note, _ = self.one_of_each(db)
        sync.choose_meetings_notes(True)
        sync._sync_items("t")
        sync.choose_meetings_notes(False)
        sync._sync_items("t")
        # Another device writes the account's copy, then this computer edits its own, later.
        iid = kaona_id._key_id(note["id"])
        self.changed_elsewhere(note, now_iso())
        time.sleep(0.02)
        db.upsert_note("edited here", title="Shopping", note_id=note["id"])
        sync.choose_meetings_notes(True)
        time.sleep(0.02)
        sync._sync_items("t")
        self.assertEqual(db.list_notes()[0]["content"], "edited here")
        self.assertEqual(self.account.rows[("note", iid)]["data"]["content"], "edited here")

    def test_an_older_change_made_while_off_gives_way_to_the_account(self):
        db, sync = self.computer()
        note, _ = self.one_of_each(db)
        sync.choose_meetings_notes(True)
        sync._sync_items("t")
        sync.choose_meetings_notes(False)
        sync._sync_items("t")
        db.upsert_note("edited here", title="Shopping", note_id=note["id"])
        time.sleep(0.02)
        self.changed_elsewhere(note, now_iso())
        sync.choose_meetings_notes(True)
        sync._sync_items("t")
        self.assertEqual(db.list_notes()[0]["content"], "from elsewhere")

    def two_computers_with_the_same_items(self):
        """The same note and the same meeting, changed at 9 on one computer and at 10 on the other."""
        out = []
        for hour, name in ((9, "nine"), (10, "ten")):
            db, sync = self.computer(name)
            db.upsert_note(f"changed at {name}", title="Shopping", note_id="n1")
            db.upsert_conference({"id": "m1", "title": f"changed at {name}", "full_transcript": "Hello"})
            conn = db._connect()
            try:
                for table in ("notes", "conferences"):
                    conn.execute(f"UPDATE {table} SET updated_at=?", (f"2026-01-05T{hour:02}:00:00+00:00",))
                conn.commit()
            finally:
                conn.close()
            out.append((db, sync))
        return out

    def test_a_phone_dates_its_changes_to_the_millisecond(self):
        second = kaona_id._iso_ms("2026-01-05T10:00:05Z")
        self.assertEqual(kaona_id._iso_ms("2026-01-05T10:00:05.123Z"), second + 123)

    def test_the_later_change_stays_whichever_computer_says_yes_first(self):
        for first in (0, 1):
            with self.subTest(first=("nine", "ten")[first]):
                self.account = FakeAccount()
                for f in Path(self.tmp.name).glob("*.sqlite*"):
                    f.unlink()
                both = self.two_computers_with_the_same_items()
                for i in (first, 1 - first, first):
                    if not both[i][1].status()["sync_meetings_notes"]:
                        both[i][1].choose_meetings_notes(True)
                    both[i][1]._sync_items("t")
                    time.sleep(0.02)
                for db, _ in both:
                    self.assertEqual(db.list_notes()[0]["content"], "changed at ten")
                    self.assertEqual(db.list_conferences()[0]["title"], "changed at ten")
                for kind, field in (("note", "content"), ("conference", "title")):
                    (row,) = [r for r in self.account.rows.values() if r["kind"] == kind]
                    self.assertEqual(row["data"][field], "changed at ten")

    def test_without_a_readable_date_the_time_of_the_sending_counts(self):
        for name, date in (("none", None), ("unreadable", "last tuesday"), ("ahead", "2999-01-01T00:00:00Z")):
            with self.subTest(date=name):
                self.account = FakeAccount()
                db, sync = self.computer(name)
                note = db.upsert_note("first", title="Shopping")
                sync.choose_meetings_notes(True)
                sync._sync_items("t")
                time.sleep(0.02)
                self.changed_elsewhere(note, date)
                time.sleep(0.02)
                db.upsert_note("edited here after", title="Shopping", note_id=note["id"])
                sync._sync_items("t")
                self.assertEqual(db.list_notes()[0]["content"], "edited here after")

    # ------------------------------------------------------------ one answer per account, at the send

    def test_the_answer_belongs_to_the_account(self):
        _, sync = self.computer()
        with mock.patch.object(sync, "_store_token"), mock.patch.object(sync, "_refresh_me"), \
                mock.patch.object(sync, "_revoke", return_value=True):
            sync._adopt_session({"token": "test-token", "user": {"id": "u1", "email": "camille@example.com"}})
            sync.choose_meetings_notes(True)
            sync._adopt_session({"token": "test-token", "user": {"id": "u1", "email": "camille@example.com"}})
            self.assertTrue(sync.status()["sync_meetings_notes"])
            sync._adopt_session({"token": "test-token", "user": {"id": "u2", "email": "alex@example.com"}})
        self.assertFalse(sync.status()["sync_meetings_notes"])
        self.assertTrue(sync.choose_account_data(True)["ask_meetings_notes"])

    def test_a_no_given_during_a_round_stops_what_is_not_sent_yet(self):
        db, sync = self.computer()
        self.one_of_each(db)
        sync.choose_meetings_notes(True)

        def http(method, path, body=None, token=None):
            res = self.account.http(method, path, body, token)
            if method == "GET":
                sync.choose_meetings_notes(False)
            return res

        sync._http = http
        sync._sync_items("t")
        self.assertEqual(self.account.sent("note", "conference"), [])
        sync._sync_items("t")
        self.assertEqual([i for i in self.account.received if i.get("deleted")], [])

    def test_a_no_given_while_receiving_loses_nothing_for_a_later_yes(self):
        for deleted in (False, True):
            with self.subTest(deleted=deleted):
                self.account = FakeAccount()
                db, sync = self.computer(f"receiving-{deleted}")
                note, _ = self.one_of_each(db)
                other_db, other = self.computer(f"writing-{deleted}")
                for s in (sync, other):
                    s.choose_meetings_notes(True)
                    s._sync_items("t")
                time.sleep(0.02)
                fresh = other_db.upsert_note("written elsewhere", title="New")
                if deleted:
                    other_db.delete_note(note["id"])
                else:
                    other_db.upsert_note("changed elsewhere", title="Shopping", note_id=note["id"])
                other._sync_items("t")

                def http(method, path, body=None, token=None):
                    res = self.account.http(method, path, body, token)
                    if method == "GET":
                        sync.choose_meetings_notes(False)
                    return res

                sync._http = http
                before = sync._get("cursor")
                sync._sync_items("t")
                self.assertEqual([n["content"] for n in db.list_notes()], ["Buy oat milk"])
                self.assertEqual(sync._get("cursor"), before, "the reading went past what was not written")
                sync._http = self.account.http
                sync._sync_items("t")
                sync.choose_meetings_notes(True)
                sync._sync_items("t")
                here = {n["id"]: n["content"] for n in db.list_notes()}
                self.assertEqual(here.pop(fresh["id"]), "written elsewhere")
                self.assertEqual(here, {} if deleted else {note["id"]: "changed elsewhere"})

    def test_an_item_this_computer_does_not_keep_does_not_stop_the_reading(self):
        db, sync = self.computer()
        sync.choose_meetings_notes(True)
        self.account.put("setting", "a" * 40, {"key": "not_shared", "value": 1}, now_ms())
        self.account.put("note", "b" * 40, {"title": "no id", "content": "x"}, now_ms())
        far = {"id": "n9", "title": "Far", "content": "from elsewhere", "timestamp_ms": 1}
        self.account.put("note", "c" * 40, {**far, "created_at": now_iso(), "updated_at": now_iso()}, now_ms())
        end = self.account.clock
        sync._sync_items("t")
        self.assertEqual([n["id"] for n in db.list_notes()], ["n9"])
        self.assertEqual(int(sync._get("cursor")), end)

    def test_the_change_kept_here_reaches_the_account_despite_a_clock_ahead(self):
        db, sync = self.computer()
        note = db.upsert_note("first", title="Shopping")
        sync.choose_meetings_notes(True)
        sync._sync_items("t")
        iid = kaona_id._key_id(note["id"])
        self.account.rows[("note", iid)]["at"] = now_ms() + 30_000
        self.changed_elsewhere(note, "2026-01-05T09:00:00+00:00", at=now_ms() + 40_000)
        db.upsert_note("edited here after", title="Shopping", note_id=note["id"])
        sync._sync_items("t")
        self.assertEqual(self.account.rows[("note", iid)]["data"]["content"], "edited here after")

    def test_history_turned_off_while_receiving_is_read_again(self):
        db, sync = self.computer()
        db.update_settings({"kaona_id_sync_history": True})
        far = {"id": "h1", "created_at": now_iso(), "timestamp_ms": 1, "raw_text": "hi", "polished_text": "Hi"}
        self.account.put("history", "a" * 40, far, now_ms())

        def http(method, path, body=None, token=None):
            res = self.account.http(method, path, body, token)
            if method == "GET":
                db.update_settings({"kaona_id_sync_history": False})
            return res

        sync._http = http
        sync._sync_items("t")
        self.assertEqual(db.list_history(), [])
        db.update_settings({"kaona_id_sync_history": True})
        sync._http = self.account.http
        sync._sync_items("t")
        self.assertEqual([h["id"] for h in db.list_history()], ["h1"])

    def test_a_yes_given_during_a_round_deletes_nothing(self):
        db, sync = self.computer()
        note, _ = self.one_of_each(db)
        sync.choose_meetings_notes(True)
        sync._sync_items("t")
        sync.choose_meetings_notes(False)
        real = sync._local_items
        calls = []

        def local_items(*args):
            out = real(*args)
            calls.append(1)
            if len(calls) == 2:
                sync.choose_meetings_notes(True)
            return out

        with mock.patch.object(sync, "_local_items", side_effect=local_items):
            sync._sync_items("t")
        self.assertEqual([i for i in self.account.received if i.get("deleted")], [])
        self.assertEqual([n["id"] for n in db.list_notes()], [note["id"]])


class ChoiceRouteTests(unittest.TestCase):
    def test_route_records_the_answer(self):
        try:
            from fastapi import FastAPI
            from fastapi.testclient import TestClient
        except Exception:
            self.skipTest("fastapi is not installed here")
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(kaona_id, "SESSION_TOKEN_PATH", Path(tmp) / "no-session"), \
                mock.patch.object(kaona_id.KaonaIdSync, "run_forever", lambda self: None):
            app = FastAPI()
            sync = kaona_id.install_kaona_id(app, mock.Mock(db=DatabaseManager(Path(tmp) / "t.sqlite")))
            client = TestClient(app)
            self.assertEqual(client.post("/api/kaona-id/meetings-notes", json={"agree": True}).status_code, 400)
            sync._memory_token = "test-token"
            res = client.post("/api/kaona-id/meetings-notes", json={"agree": True}).json()
            self.assertTrue(res["sync_meetings_notes"])
            res = client.post("/api/kaona-id/meetings-notes", json={"agree": False}).json()
            self.assertFalse(res["sync_meetings_notes"])
            self.assertFalse(res["ask_meetings_notes"])


if __name__ == "__main__":
    unittest.main()
