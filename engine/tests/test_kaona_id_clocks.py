"""Computers whose clocks disagree still exchange every change through the Kaolu Account.
Temporary databases, an account in memory and invented clocks: no network."""
import unittest
from datetime import datetime
from unittest import mock

from engine.storage import db as db_module
from engine.sync import kaona_id
from engine.tests.test_meetings_notes_choice import AccountTestCase, FakeAccount

MINUTE = 60_000


class DatedAccount(FakeAccount):
    """The account has its own clock: an item is never dated more than a minute after it, and it says how many
    items it took."""

    now = 0

    def http(self, method, path, body=None, token=None):
        if method == "GET":
            return super().http(method, path, body, token)
        accepted = 0
        for it in body["items"]:
            self.received.append(it)
            old = self.rows.get((it["kind"], it["id"]))
            if old and old["at"] >= it["at"]:
                continue
            accepted += 1
            self.rows.pop((it["kind"], it["id"]), None)
            self.put(it["kind"], it["id"], it.get("data"), min(it["at"], self.now + MINUTE), bool(it.get("deleted")))
        return {"ok": True, "accepted": accepted}


class ClockTests(AccountTestCase):
    def setUp(self):
        super().setUp()
        self.account = DatedAccount()
        self.now = 1_767_607_200_000

    def at(self, offset):
        """What follows happens ten seconds later, on a computer whose clock is `offset` ms off."""
        self.now += 10_000
        self.account.now = self.now
        here = self.now + offset

        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime.fromtimestamp(here / 1000, tz)

        test = self

        class Both:
            def __enter__(self):
                self.patches = [
                    mock.patch.object(kaona_id.time, "time", lambda: here / 1000),
                    mock.patch.object(db_module, "datetime", Clock),
                ]
                for p in self.patches:
                    p.start()
                return test

            def __exit__(self, *_):
                for p in self.patches:
                    p.stop()

        return Both()

    def two_computers(self, offset, name):
        """The first one's clock is off, the second one's is right. Both hold the same note and the same word."""
        off_db, off = self.computer(f"off-{name}")
        ok_db, ok = self.computer(f"ok-{name}")
        for sync in (off, ok):
            sync.choose_meetings_notes(True)
        with self.at(offset):
            off_db.upsert_note("one", title="Shopping", note_id="n1")
            off_db.upsert_dictionary_word(word="kaona", replacement="one")
            off._sync_items("t")
        with self.at(0):
            ok._sync_items("t")
        return (off_db, off, offset), (ok_db, ok, 0)

    def texts(self, db):
        words = {w["word"]: w["replacement"] for w in db.list_dictionary()}
        return db.list_notes()[0]["content"], words["kaona"]

    def on_the_account(self):
        rows = self.account.rows
        return (rows[("note", kaona_id._key_id("n1"))]["data"]["content"],
                rows[("dictionary", kaona_id._key_id("kaona"))]["data"]["replacement"])

    def change(self, computer, text):
        db, sync, offset = computer
        with self.at(offset):
            db.upsert_note(text, title="Shopping", note_id="n1")
            db.upsert_dictionary_word(word="kaona", replacement=text)
            sync._sync_items("t")

    def read(self, computer):
        with self.at(computer[2]):
            computer[1]._sync_items("t")

    def test_changes_made_in_turn_all_arrive(self):
        for minutes in (-5, 5, -90, 90):
            with self.subTest(minutes=minutes):
                self.account = DatedAccount()
                off, ok = self.two_computers(minutes * MINUTE, f"turn{minutes}")
                for text, writer, reader in (("two", ok, off), ("three", off, ok), ("four", ok, off), ("five", ok, off)):
                    self.change(writer, text)
                    self.assertEqual(self.on_the_account(), (text, text))
                    self.read(reader)
                    self.assertEqual(self.texts(reader[0]), (text, text))

    def test_a_deletion_arrives(self):
        for minutes in (-5, 5):
            with self.subTest(minutes=minutes):
                self.account = DatedAccount()
                off, ok = self.two_computers(minutes * MINUTE, f"del{minutes}")
                self.change(ok, "two")
                self.read(off)
                with self.at(off[2]):
                    off[0].delete_note("n1")
                    off[1]._sync_items("t")
                self.read(ok)
                self.assertEqual(ok[0].list_notes(), [])

    def test_a_change_waits_for_the_next_round_when_the_sending_fails(self):
        off, ok = self.two_computers(-5 * MINUTE, "fail")
        with self.at(0):
            # Written before the other computer's change, but dated after it.
            ok[0].upsert_note("two", title="Shopping", note_id="n1")
            data = {**self.account.rows[("note", kaona_id._key_id("n1"))]["data"], "content": "elsewhere"}
            self.account.put("note", kaona_id._key_id("n1"), {**data, "updated_at": "2026-01-05T09:00:00+00:00"}, self.now + 50_000)
            real = ok[1]._http
            ok[1]._http = lambda method, *a, **kw: real(method, *a, **kw) if method == "GET" else (_ for _ in ()).throw(OSError("offline"))
            with self.assertRaises(OSError):
                ok[1]._sync_items("t")
            ok[1]._http = real
        self.read(ok)
        self.assertEqual(ok[0].list_notes()[0]["content"], "two")
        self.assertEqual(self.on_the_account()[0], "two")

    def test_a_change_the_account_did_not_take_leaves_room_for_the_one_it_kept(self):
        off, ok = self.two_computers(0, "refused")
        iid = kaona_id._key_id("kaona")
        with self.at(0):
            ok[0].upsert_dictionary_word(word="kaona", replacement="mine")
            real = ok[1]._http

            def another_device_first(method, *a, **kw):
                if method == "PUT":
                    data = {**self.account.rows[("dictionary", iid)]["data"], "replacement": "theirs"}
                    self.account.put("dictionary", iid, data, a[1]["items"][0]["at"])
                return real(method, *a, **kw)

            ok[1]._http = another_device_first
            ok[1]._sync_items("t")
            ok[1]._http = real
        self.read(ok)
        self.assertEqual(self.texts(ok[0])[1], "theirs")
        self.assertEqual(self.on_the_account()[1], "theirs")

    def refused(self, name):
        """A computer half an hour late, whose last send of a word was not taken, as an earlier version noted it:
        sent, at its own date. The other computer wrote that word before."""
        offset = -30 * MINUTE
        ok_db, ok = self.computer(f"ok-{name}")
        with self.at(0):
            ok_db.upsert_dictionary_word(word="kaona", replacement="theirs")
            ok_db.upsert_dictionary_word(word="flow", replacement="one")
            ok._sync_items("t")
        db, sync = self.computer(f"late-{name}")
        with self.at(offset):
            sync._sync_items("t")
            db.upsert_dictionary_word(word="kaona", replacement="mine")
            row = sync._local_items(frozenset({"dictionary"}))[("dictionary", kaona_id._key_id("kaona"))]
            sync._save_state([("dictionary", kaona_id._key_id("kaona"), kaona_id._hash(row), self.now + offset, 0)])
        reads, real = [], sync._http

        def http(method, path, body=None, token=None):
            if method == "GET":
                reads.append(path)
            return real(method, path, body, token)

        sync._http = http
        return (db, sync, offset), (ok_db, ok, 0), reads

    def words(self, computer):
        return {w["word"]: w["replacement"] for w in computer[0].list_dictionary() if w["word"] in ("kaona", "flow")}

    def test_a_change_the_account_did_not_take_is_not_noted_as_sent(self):
        late, ok, reads = self.refused("change")
        with self.at(late[2]):
            late[0].upsert_dictionary_word(word="kaona", replacement="mine again")
            late[1]._sync_items("t")
        self.assertEqual(self.account.rows[("dictionary", kaona_id._key_id("kaona"))]["data"]["replacement"], "theirs")
        self.assertTrue(late[1]._wake.is_set())
        # Another word changed elsewhere meanwhile still arrives here.
        with self.at(0):
            ok[0].upsert_dictionary_word(word="flow", replacement="two")
            ok[1]._sync_items("t")
        self.read(late)
        self.read(ok)
        for computer in (late, ok):
            self.assertEqual(self.words(computer), {"kaona": "mine again", "flow": "two"})
        # The account is read from the start once, not at every round.
        self.read(late)
        self.read(late)
        self.assertEqual(reads.count("/v1/me/speech?since=0"), 1)

    def test_a_deletion_the_account_did_not_take_leaves_again(self):
        late, ok, _ = self.refused("deletion")
        with self.at(late[2]):
            word = next(w for w in late[0].list_dictionary() if w["word"] == "kaona")
            late[0].delete_dictionary_word(word["id"])
            late[1]._sync_items("t")
        self.read(late)
        self.read(ok)
        for computer in (late, ok):
            self.assertEqual(self.words(computer), {"flow": "one"})

    def test_a_change_made_while_the_account_is_being_read_stays(self):
        """During the wait for a page (before), and between two pages (after the first one is applied)."""
        for when in ("before", "after"):
            with self.subTest(when=when):
                self.account = DatedAccount()
                off, ok = self.two_computers(0, f"read-{when}")
                self.change(off, "two")
                db, sync, _ = ok
                real, reads = sync._http, []

                def in_two_pages(method, path, body=None, token=None):
                    page = real(method, path, body, token)
                    if method == "GET":
                        reads.append(path)
                        if when == ("before" if len(reads) == 1 else "after"):
                            db.upsert_note("mine", title="Shopping", note_id="n1")
                            db.upsert_dictionary_word(word="flow", replacement="mine")
                        page["more"] = len(reads) == 1
                    return page

                sync._http = in_two_pages
                self.read(ok)
                sync._http = real
                self.assertEqual(len(reads), 2)
                self.read(ok)
                self.assertEqual(db.list_notes()[0]["content"], "mine")
                self.assertEqual(self.on_the_account()[0], "mine")
                self.assertEqual(self.account.rows[("dictionary", kaona_id._key_id("flow"))]["data"]["replacement"], "mine")

    def test_the_keys_follow_too(self):
        db, sync = self.computer("keys")
        db.update_settings({"kaona_id_sync_keys": True})
        vault = {"keys": {}, "at": 0}

        def http(method, path, body=None, token=None):
            if method == "PUT" and body["at"] > vault["at"]:
                vault.update(keys=body["keys"], at=min(body["at"], self.now + MINUTE))
            return dict(vault)

        sync._http = http
        with self.at(0):
            vault.update(keys={"EXAMPLE_KEY": "first"}, at=self.now)
        with mock.patch.object(db, "read_api_keys", return_value=({"EXAMPLE_KEY": ""}, frozenset())), \
                mock.patch.object(db, "receive_api_keys", return_value=True) as received:
            with self.at(-5 * MINUTE):
                sync._sync_keys("t")
        received.assert_called_once_with({"EXAMPLE_KEY": "first"})
        with mock.patch.object(db, "read_api_keys", return_value=({"EXAMPLE_KEY": "second"}, frozenset())):
            with self.at(-5 * MINUTE):
                sync._sync_keys("t")
        self.assertEqual(vault["keys"], {"EXAMPLE_KEY": "second"})


if __name__ == "__main__":
    unittest.main()
