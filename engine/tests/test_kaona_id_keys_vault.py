"""The LLM keys on the Kaolu Account: what is typed on a computer reaches the others, a removed key leaves,
and a key the account does not have is sent only when the person asks.
Temporary files, a keyring and an account in memory, invented keys: no network."""
import io
import json
import sqlite3
import types
import unittest
import zipfile
from contextlib import contextmanager
from pathlib import Path
from unittest import mock

from engine.storage import db as db_module
from engine.storage import vault_backup
from engine.sync import kaona_id
from engine.tests.test_meetings_notes_choice import AccountTestCase

GEMINI, OPENAI, XAI = "GEMINI_API_KEY", "OPENAI_API_KEY", "XAI_API_KEY"


class FakeVault:
    """The rules of /v1/me/speech/keys: a send replaces everything, empty values are dropped, and a send that is
    not dated after the last one changes nothing and is answered with what is there."""

    def __init__(self):
        self.keys, self.at = {}, 0
        self.calls = []
        self.after_get = None
        self.before_put = None
        self.fails = None
        self.loses_answer = False
        self.opens = True
        self.now = 1_000_000

    def http(self, method, path, body=None, token=None):
        assert path == "/v1/me/speech/keys"
        self.calls.append(method)
        if self.fails == method:
            raise RuntimeError("Compte Kaolu : erreur 500")
        if method == "PUT":
            run, self.before_put = self.before_put, None
            if run:
                run()
            if body["at"] > self.at:
                self.keys = {k: v for k, v in body["keys"].items() if v}
                self.at = min(body["at"], self.now + 60_000)
                self.opens = True
            if self.loses_answer:
                self.loses_answer = False
                raise RuntimeError("Compte Kaolu injoignable")
        if not self.opens:
            raise kaona_id.AccountRefusal(500, "coffre illisible (clé du coffre changée ?) : renvoie tes clés")
        answer = json.loads(json.dumps({"keys": self.keys, "at": self.at}))
        if method == "GET":
            run, self.after_get = self.after_get, None
            if run:
                run()
        return answer

    def older_program(self, **keys):
        """A program that sends its own keys without reading the vault."""
        self.keys, self.at = dict(keys), self.at + 1000


class Computer:
    """A signed-in computer, with its own file of keys and its own keyring."""

    def __init__(self, case, name, **keys):
        self.db, self.sync = case.computer(name)
        self.sync._http = case.vault.http
        self.file = Path(case.tmp.name) / f"{name}-secrets"
        store = {}
        self.keyring = types.SimpleNamespace(
            set_password=lambda service, entry, value: store.__setitem__((service, entry), value),
            get_password=lambda service, entry: store.get((service, entry)),
        )
        self.db.update_settings({"kaona_id_sync_keys": True})
        self.save(**keys)

    @contextmanager
    def here(self):
        with mock.patch.object(db_module, "SECRETS_PATH", self.file), \
                mock.patch.dict("sys.modules", {"keyring": self.keyring}):
            yield

    def save(self, **keys):
        if keys:
            with self.here():
                self.db.save_api_keys(keys)

    def remove(self, name=None):
        with self.here():
            self.db.clear_api_keys(name)

    @property
    def keys(self):
        with self.here():
            return {k: v for k, v in self.db.get_api_keys().items() if v}

    @property
    def status(self):
        with self.here():
            return self.sync.status()

    @property
    def only_here(self):
        return self.status["keys_only_here"]

    def switch(self, on):
        self.db.update_settings({"kaona_id_sync_keys": on})

    def round(self):
        with self.here():
            return self.sync._sync_keys("t")

    def send(self, *names):
        with self.here():
            return self.sync.send_keys(list(names))


class KeysVaultTests(AccountTestCase):
    def setUp(self):
        super().setUp()
        self.vault = FakeVault()

    def test_an_account_without_a_vault_receives_every_key(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example", OPENAI: "openai-example"})
        first.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example", OPENAI: "openai-example"})
        self.assertEqual(first.only_here, [])

    def test_a_key_the_account_does_not_have_waits_for_the_person(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second", **{XAI: "xai-example", OPENAI: "openai-example"})
        first.round()
        for _ in range(2):
            second.round()
            self.assertEqual(second.only_here, [OPENAI, XAI])
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example"})
        self.assertEqual(second.keys, {GEMINI: "gemini-example", XAI: "xai-example", OPENAI: "openai-example"})
        # A key changed here leaves by itself, without the others.
        second.save(**{OPENAI: "openai-two"})
        second.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example", OPENAI: "openai-two"})
        self.assertEqual(second.only_here, [XAI])
        # The button sends the names it is given, and nothing is left to send afterwards.
        self.assertEqual(second.send(XAI)["keys_only_here"], [])
        first.round()
        everything = {GEMINI: "gemini-example", OPENAI: "openai-two", XAI: "xai-example"}
        self.assertEqual((self.vault.keys, first.keys, second.keys), (everything, everything, everything))

    def test_the_button_sends_only_what_it_is_given_and_only_once(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second", **{XAI: "xai-example", OPENAI: "openai-example"})
        first.round()
        second.round()
        second.send(XAI, "EXAMPLE_API_KEY")
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example", XAI: "xai-example"})
        self.assertEqual(second.only_here, [OPENAI])
        # Removed elsewhere afterwards: the click of before does not count again.
        first.round()
        first.remove(XAI)
        first.round()
        second.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example"})
        self.assertEqual(second.only_here, [OPENAI, XAI])
        # Nothing leaves with the switch off, nor signed out.
        second.switch(False)
        self.vault.calls.clear()
        self.assertEqual(second.send(XAI)["keys_only_here"], [])
        second.switch(True)
        second.sync._memory_token = None
        with self.assertRaises(RuntimeError):
            second.send(XAI)
        self.assertEqual(self.vault.calls, [])

    def test_a_key_typed_between_the_list_on_screen_and_the_click(self):
        self.vault.at = 5
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        first.round()
        shown = first.only_here
        first.save(**{OPENAI: "openai-example"})
        self.assertEqual((shown, first.only_here), ([GEMINI], [GEMINI]))
        # It leaves by its own rule, with or without the click.
        first.send(*shown)
        self.assertEqual((first.only_here, len(self.vault.keys)), ([], 2))

    def test_no_key_leaves_unnamed_when_the_vault_does_not_open(self):
        for lost in (False, True):
            with self.subTest(lost=lost):
                self.vault = FakeVault()
                first = Computer(self, f"first-{lost}", **{GEMINI: "gemini-example"})
                second = Computer(self, f"second-{lost}")
                first.round()
                self.vault.opens = False
                first.round()
                # Typed or removed: named at once, without waiting for the next round.
                first.save(**{OPENAI: "openai-example"})
                self.assertEqual(first.only_here, [GEMINI, OPENAI])
                first.remove(OPENAI)
                shown = first.only_here
                self.assertEqual(shown, [GEMINI])
                # Typed after the list was shown: it waits for a click of its own.
                first.save(**{XAI: "xai-example"})
                self.vault.loses_answer = lost
                if lost:
                    with self.assertRaises(RuntimeError):
                        first.send(*shown)
                else:
                    first.send(*shown)
                for computer in (first, second, first):
                    computer.round()
                self.assertEqual(self.vault.keys, {GEMINI: "gemini-example"})
                self.assertEqual((first.only_here, first.keys[XAI]), ([XAI], "xai-example"))
                first.send(XAI)
                self.assertEqual(self.vault.keys, {GEMINI: "gemini-example", XAI: "xai-example"})
                # The vault opens again: a new key leaves by its own rule.
                first.save(**{OPENAI: "openai-example"})
                first.round()
                self.assertEqual((first.only_here, len(self.vault.keys)), ([], 3))

    def test_a_send_without_an_answer_does_not_take_a_waiting_key_along(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example", OPENAI: "openai-example"})
        first.round()
        first.save(**{OPENAI: "openai-two"})
        self.vault.loses_answer = True
        with self.assertRaises(RuntimeError):
            first.round()
        self.vault.opens = False
        first.save(**{OPENAI: "openai-three"})
        first.send(GEMINI)
        first.round()
        self.assertEqual((self.vault.keys, first.only_here), ({GEMINI: "gemini-example"}, [OPENAI]))
        first.send(OPENAI)
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example", OPENAI: "openai-three"})

    def test_the_route_of_the_button(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        with mock.patch.object(kaona_id.KaonaIdSync, "run_forever"):
            app = FastAPI()
            sync = kaona_id.install_kaona_id(app, mock.Mock(db=self.computer("route")[0]))
        client = TestClient(app)
        with mock.patch.object(sync, "send_keys", return_value={"keys_only_here": []}) as send:
            self.assertEqual(client.post("/api/kaona-id/keys", json={"names": [XAI]}).json(), {"keys_only_here": []})
            send.assert_called_once_with([XAI])
            self.assertEqual(client.post("/api/kaona-id/keys", json={}).status_code, 422)
        self.assertEqual(client.post("/api/kaona-id/keys", json={"names": [XAI]}).status_code, 400)

    def test_a_key_removed_before_another_computer_joins_does_not_come_back(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second", **{GEMINI: "gemini-example"})
        first.round()
        first.remove(GEMINI)
        for computer in (first, second, first):
            computer.round()
        self.assertEqual((self.vault.keys, first.keys), ({}, {}))
        self.assertEqual((second.keys, second.only_here), ({GEMINI: "gemini-example"}, [GEMINI]))

    def test_a_vault_erased_on_the_account_is_not_filled_again(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        first.round()
        self.vault.keys, self.vault.at = {}, 0
        first.round()
        self.assertEqual((self.vault.keys, first.only_here), ({}, [GEMINI]))
        first.send(GEMINI)
        self.assertEqual((self.vault.keys, first.only_here), ({GEMINI: "gemini-example"}, []))

    def test_a_key_sent_by_another_computer_then_removed_here_leaves_the_account(self):
        """Both computers hold it, one sends it, and the other removes it before its next round."""
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second", **{GEMINI: "gemini-example"})
        self.vault.at = 5
        for computer in (first, second):
            computer.round()
        first.send(GEMINI)
        second.remove(GEMINI)
        second.round()
        self.assertEqual((self.vault.keys, second.keys), ({}, {}))
        self.assertEqual(first.keys, {GEMINI: "gemini-example"})

    def test_a_key_received_without_an_answer_then_changed_elsewhere_keeps_the_last_change(self):
        first = Computer(self, "first")
        second = Computer(self, "second")
        for computer in (first, second):
            computer.round()
        first.save(**{GEMINI: "gemini-example"})
        self.vault.loses_answer = True
        with self.assertRaises(RuntimeError):
            first.round()
        second.round()
        second.save(**{GEMINI: "gemini-two"})
        for computer in (second, first):
            computer.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-two"})
        self.assertEqual(first.keys, {GEMINI: "gemini-two"})

    def test_a_send_that_never_arrived_leaves_again_after_other_writes(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second")
        for computer in (first, second):
            computer.round()
        first.save(**{GEMINI: "gemini-two"})
        self.vault.fails = "PUT"
        with self.assertRaises(RuntimeError):
            first.round()
        self.vault.fails = None
        for name in (XAI, OPENAI):
            second.save(**{name: "example"})
            second.round()
        first.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-two", XAI: "example", OPENAI: "example"})

    def test_a_key_received_without_an_answer_then_removed_here_leaves_the_account(self):
        first = Computer(self, "first")
        first.round()
        first.save(**{GEMINI: "gemini-example"})
        self.vault.loses_answer = True
        with self.assertRaises(RuntimeError):
            first.round()
        first.remove(GEMINI)
        first.round()
        self.assertEqual((self.vault.keys, first.keys), ({}, {}))

    def test_a_key_received_by_the_account_without_an_answer_then_removed_elsewhere_does_not_come_back(self):
        first = Computer(self, "first")
        second = Computer(self, "second")
        for computer in (first, second):
            computer.round()
        first.save(**{GEMINI: "gemini-example"})
        self.vault.loses_answer = True
        with self.assertRaises(RuntimeError):
            first.round()
        second.round()
        self.assertEqual(second.keys, {GEMINI: "gemini-example"})
        second.remove(GEMINI)
        for computer in (second, first, second):
            computer.round()
        self.assertEqual((self.vault.keys, second.keys), ({}, {}))
        self.assertEqual((first.keys, first.only_here), ({GEMINI: "gemini-example"}, [GEMINI]))
        # Typed again with another value, it leaves.
        first.save(**{GEMINI: "gemini-two"})
        first.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-two"})

    def test_a_key_typed_on_two_computers_then_removed_on_one_does_not_come_back(self):
        first = Computer(self, "first")
        second = Computer(self, "second")
        for computer in (first, second):
            computer.round()
        second.save(**{GEMINI: "gemini-example"})
        second.round()
        # The same key typed here, and another one whose send gets no answer.
        first.save(**{GEMINI: "gemini-example", XAI: "xai-example"})
        self.vault.loses_answer = True
        with self.assertRaises(RuntimeError):
            first.round()
        second.remove(GEMINI)
        for computer in (second, first, second):
            computer.round()
        self.assertEqual((self.vault.keys, second.keys), ({XAI: "xai-example"}, {XAI: "xai-example"}))
        self.assertEqual((first.keys, first.only_here), ({GEMINI: "gemini-example", XAI: "xai-example"}, [GEMINI]))

    def test_the_key_of_the_account_stays_when_a_new_computer_has_another_one(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second", **{GEMINI: "gemini-older", XAI: "xai-example"})
        first.round()
        second.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example"})
        self.assertEqual(second.keys, {GEMINI: "gemini-example", XAI: "xai-example"})
        self.assertEqual(second.only_here, [XAI])

    def test_a_key_changed_on_one_computer_reaches_the_other(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second")
        for computer in (first, second):
            computer.round()
        for writer, reader, value in ((second, first, "gemini-two"), (first, second, "gemini-three")):
            writer.save(**{GEMINI: value})
            writer.round()
            reader.round()
            self.assertEqual(self.vault.keys, {GEMINI: value})
            self.assertEqual(reader.keys, {GEMINI: value})

    def test_a_removed_key_leaves_the_account_and_no_computer_sends_it_back(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example", OPENAI: "openai-example"})
        second = Computer(self, "second")
        for computer in (first, second):
            computer.round()
        first.remove(OPENAI)
        for _ in range(3):
            first.round()
            second.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example"})
        self.assertEqual(first.keys, {GEMINI: "gemini-example"})
        # The other computer keeps its copy, and still sends what is changed there.
        self.assertEqual(second.keys, {GEMINI: "gemini-example", OPENAI: "openai-example"})
        self.assertEqual((first.only_here, second.only_here), ([], [OPENAI]))
        second.save(**{XAI: "xai-example"})
        second.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example", XAI: "xai-example"})

    def test_the_last_key_can_leave_too(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        first.round()
        first.remove()
        first.round()
        first.round()
        self.assertEqual(self.vault.keys, {})
        self.assertEqual(first.keys, {})

    def test_a_removed_key_can_be_added_again(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        first.round()
        first.remove(GEMINI)
        first.round()
        first.save(**{GEMINI: "gemini-example"})
        first.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example"})
        self.assertEqual(first.keys, {GEMINI: "gemini-example"})

    def test_a_key_replaced_elsewhere_is_not_removed(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second")
        for computer in (first, second):
            computer.round()
        second.save(**{GEMINI: "gemini-new"})
        second.round()
        first.remove(GEMINI)
        first.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-new"})
        self.assertEqual(first.keys, {GEMINI: "gemini-new"})

    def test_a_vault_replaced_by_an_older_program_removes_nothing_here(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example", OPENAI: "openai-example"})
        first.round()
        self.vault.older_program(**{XAI: "xai-example"})
        first.round()
        self.assertEqual(first.keys, {GEMINI: "gemini-example", OPENAI: "openai-example", XAI: "xai-example"})
        self.assertEqual(first.only_here, [GEMINI, OPENAI])

    def test_a_vault_that_cannot_be_read_is_not_replaced(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        self.vault.keys, self.vault.at = {OPENAI: "openai-example"}, 5
        self.vault.fails = "GET"
        with self.assertRaises(RuntimeError):
            first.round()
        self.assertEqual(self.vault.calls, ["GET"])
        self.vault.fails = None
        first.round()
        self.assertEqual(self.vault.keys, {OPENAI: "openai-example"})
        self.assertEqual(first.keys, {GEMINI: "gemini-example", OPENAI: "openai-example"})

    def test_a_vault_that_no_longer_opens_waits_for_the_person(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example", OPENAI: "openai-example"})
        second = Computer(self, "second")
        for computer in (first, second):
            computer.round()
        self.vault.opens = False
        self.vault.calls.clear()
        # Even a key typed here waits: the send would replace what the account holds.
        first.save(**{XAI: "xai-example"})
        for _ in range(2):
            self.assertEqual(first.round(), 0)
        self.assertEqual(self.vault.calls, ["GET", "GET"])
        status = first.status
        self.assertEqual((status["keys_only_here"], status["keys_vault_unreadable"]), ([GEMINI, OPENAI, XAI], True))
        # The keys the person asks to send replace it, the others stay listed.
        status = first.send(GEMINI, XAI)
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example", XAI: "xai-example"})
        self.assertEqual((status["keys_only_here"], status["keys_vault_unreadable"]), ([OPENAI], False))
        self.assertLessEqual(self.vault.at, self.vault.now + 60_000)
        # The next changes go on from there, on every computer.
        second.round()
        self.assertEqual(second.keys, {GEMINI: "gemini-example", OPENAI: "openai-example", XAI: "xai-example"})
        self.assertEqual(second.only_here, [OPENAI])
        second.save(**{GEMINI: "gemini-two"})
        second.round()
        first.round()
        self.assertEqual(first.keys[GEMINI], "gemini-two")

    def test_a_key_removed_elsewhere_after_an_unreadable_vault_stays_removed(self):
        # The keys were sent, the answer did not come, and another computer removed one of them meanwhile.
        for name, before in ((GEMINI, {GEMINI: "gemini-example"}), (XAI, {OPENAI: "openai-example"})):
            with self.subTest(name=name):
                self.vault = FakeVault()
                first = Computer(self, f"first-{name}", **before)
                second = Computer(self, f"second-{name}")
                for computer in (first, second):
                    computer.round()
                self.vault.opens = False
                first.save(**{name: "typed-after"})
                first.round()
                self.vault.loses_answer = True
                with self.assertRaises(RuntimeError):
                    first.send(name)
                self.vault.now += 3_600_000
                second.round()
                self.assertEqual(second.keys[name], "typed-after")
                second.remove(name)
                second.round()
                self.assertNotIn(name, self.vault.keys)
                for computer in (first, second, first):
                    computer.round()
                self.assertNotIn(name, self.vault.keys)
                self.assertNotIn(name, second.keys)
                self.assertIn(name, first.only_here)

    def test_only_a_vault_that_no_longer_opens_is_replaced(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        for refusal in ((500, "erreur"), (503, "coffre illisible"), (500, None)):
            with self.subTest(refusal=refusal):
                asked = []

                def http(method, path, body=None, token=None):
                    asked.append(method)
                    raise kaona_id.AccountRefusal(*refusal)

                first.sync._http = http
                with self.assertRaises(RuntimeError):
                    first.send(GEMINI)
                self.assertEqual(asked, ["GET"])
                self.assertFalse(first.status["keys_vault_unreadable"])

    def test_the_status_of_an_answer_reaches_the_round(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        del first.sync._http
        message = "coffre illisible (clé du coffre changée ?) : renvoie tes clés depuis un appareil"
        with mock.patch.object(kaona_id, "_send", return_value=(500, {"error": message})) as send:
            self.assertEqual(first.round(), 0)
            send.assert_called_once()
        self.assertTrue(first.status["keys_vault_unreadable"])

    def test_a_send_that_fails_leaves_again_at_the_next_round(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        first.round()
        first.save(**{GEMINI: "gemini-two"})
        self.vault.fails = "PUT"
        with self.assertRaises(RuntimeError):
            first.round()
        self.vault.fails = None
        first.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-two"})

    def test_keys_that_do_not_open_here_are_not_removed_keys(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example", OPENAI: "openai-example"})
        first.round()
        damaged = b"not a file of keys"
        first.file.write_bytes(damaged)
        self.assertEqual(first.keys, {})
        first.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example", OPENAI: "openai-example"})
        self.assertEqual(first.file.read_bytes(), damaged)
        # A lost file, then a new key: the others come back from the account.
        for lose in (lambda: None, first.file.unlink):
            lose()
            first.save(**{XAI: "xai-example"})
            first.round()
            self.assertEqual(len(self.vault.keys), 3)
            self.assertEqual(first.keys, self.vault.keys)

    def test_a_file_of_keys_that_does_not_open_once_forgets_nothing(self):
        """The account has no key left: only what was seen says that those of this computer are not new."""
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second")
        for computer in (first, second):
            computer.round()
        first.remove(GEMINI)
        first.round()
        whole, seen = second.file.read_bytes(), second.sync._get("keys_seen")
        second.file.write_bytes(b"not a file of keys")
        self.vault.calls.clear()
        self.assertEqual(second.round(), 0)
        self.assertEqual(second.sync._get("keys_seen"), seen)
        second.file.write_bytes(whole)
        for computer in (second, first):
            computer.round()
        self.assertNotIn("PUT", self.vault.calls)
        self.assertEqual((self.vault.keys, first.keys), ({}, {}))

    def test_keys_of_the_account_never_replace_a_file_that_does_not_open(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        damaged = b"not a file of keys"
        first.file.write_bytes(damaged)
        with first.here():
            self.assertFalse(first.db.receive_api_keys({OPENAI: "openai-example"}))
            self.assertIsNone(first.db.read_api_keys())
        self.assertEqual(first.file.read_bytes(), damaged)

    def test_a_write_between_the_read_and_the_send_loses_nothing(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second", **{XAI: "xai-example"})
        # Two computers meet an account without a vault: the second one finds that of the first.
        self.vault.before_put = first.round
        second.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example"})
        self.assertEqual(second.keys, {GEMINI: "gemini-example", XAI: "xai-example"})
        self.assertEqual(second.only_here, [XAI])
        # The same with a computer that is not at its first round, and a removal.
        second.send(XAI)
        first.round()
        second.remove(XAI)
        first.save(**{OPENAI: "openai-example"})
        self.vault.before_put = first.round
        second.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example", OPENAI: "openai-example"})
        self.assertEqual(second.keys, self.vault.keys)

    def test_a_key_received_then_removed_elsewhere_is_not_sent_back(self):
        """Removed on the first computer between the read and the send of the second one, or after a failed send."""
        for when in ("crossed", "failed"):
            with self.subTest(when=when):
                self.vault = FakeVault()
                first = Computer(self, f"first-{when}", **{GEMINI: "gemini-example"})
                second = Computer(self, f"second-{when}")
                second.round()
                first.round()
                second.save(**{XAI: "xai-example"})

                def removed_elsewhere():
                    first.remove(GEMINI)
                    first.round()

                if when == "crossed":
                    self.vault.before_put = removed_elsewhere
                else:
                    self.vault.fails = "PUT"
                    with self.assertRaises(RuntimeError):
                        second.round()
                    self.vault.fails = None
                    removed_elsewhere()
                for computer in (second, first, second):
                    computer.round()
                self.assertEqual(self.vault.keys, {XAI: "xai-example"})
                self.assertEqual(first.keys, {XAI: "xai-example"})

    def test_a_key_received_then_changed_here_leaves_after_a_failed_send(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        second = Computer(self, "second")
        second.round()
        first.round()
        second.save(**{XAI: "xai-example"})
        self.vault.fails = "PUT"
        with self.assertRaises(RuntimeError):
            second.round()
        self.vault.fails = None
        second.save(**{GEMINI: "gemini-two"})
        second.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-two", XAI: "xai-example"})

    def test_a_name_this_version_does_not_know_stays_on_the_account(self):
        self.vault.keys, self.vault.at = {"EXAMPLE_API_KEY": "example"}, 5
        first = Computer(self, "first")
        first.round()
        first.save(**{GEMINI: "gemini-example"})
        first.round()
        self.assertEqual(self.vault.keys, {"EXAMPLE_API_KEY": "example", GEMINI: "gemini-example"})
        first.remove(GEMINI)
        first.round()
        self.assertEqual(self.vault.keys, {"EXAMPLE_API_KEY": "example"})

    def test_nothing_is_sent_when_both_sides_hold_the_same(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        self.assertEqual(first.round(), 1)
        self.vault.calls.clear()
        written = first.file.stat().st_mtime_ns
        self.assertEqual([first.round(), first.round()], [0, 0])
        self.assertEqual(self.vault.calls, ["GET", "GET"])
        self.assertEqual(first.file.stat().st_mtime_ns, written)

    def test_what_was_seen_stays_with_the_switch_off_and_signed_out(self):
        def switch_off_then_on(computer):
            computer.switch(False)
            self.vault.calls.clear()
            self.assertEqual((computer.round(), self.vault.calls), (0, []))
            yield
            self.vault.calls.clear()
            self.assertEqual((computer.round(), self.vault.calls), (0, []))
            computer.switch(True)

        def sign_out_then_in(computer):
            sync = computer.sync
            with mock.patch.object(sync, "_refresh_me"), mock.patch.object(sync, "_revoke", return_value=True):
                sync._adopt_session({"token": "t", "user": {"id": "u1", "email": "camille@example.com"}})
                computer.round()
                sync.logout()
                yield
                sync._adopt_session({"token": "t", "user": {"id": "u1", "email": "camille@example.com"}})

        for away in (switch_off_then_on, sign_out_then_in):
            with self.subTest(away=away.__name__):
                self.vault = FakeVault()
                first = Computer(self, f"first-{away.__name__}", **{GEMINI: "gemini-example", OPENAI: "openai-example"})
                second = Computer(self, f"second-{away.__name__}")
                for computer in (first, second):
                    computer.round()
                    computer.sync._set(user_id="u1")
                for _ in away(second):
                    # Meanwhile: one key removed on each computer.
                    first.remove(GEMINI)
                    first.round()
                    second.remove(OPENAI)
                for computer in (second, first, second):
                    computer.round()
                self.assertEqual(self.vault.keys, {})
                self.assertEqual((second.keys, second.only_here), ({GEMINI: "gemini-example"}, [GEMINI]))
                self.assertEqual((first.keys, first.only_here), ({OPENAI: "openai-example"}, [OPENAI]))

    def test_a_switch_turned_off_during_the_round_stops_it(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        first.round()
        self.vault.keys, self.vault.at = {GEMINI: "gemini-example", OPENAI: "openai-example"}, 5
        first.save(**{XAI: "xai-example"})
        kept, seen, account = first.keys, first.sync._get("keys_seen"), dict(self.vault.keys)

        def off():
            first.db.update_settings({"kaona_id_sync_keys": False})

        # While the account answers: nothing is written here, nothing leaves.
        self.vault.calls.clear()
        self.vault.after_get = off
        self.assertEqual(first.round(), 0)
        self.assertEqual(self.vault.calls, ["GET"])
        self.assertEqual((first.keys, first.sync._get("keys_seen"), self.vault.keys), (kept, seen, account))
        # While the keys of the account are written here: nothing leaves.
        first.db.update_settings({"kaona_id_sync_keys": True})
        self.vault.calls.clear()
        write = first.db.receive_api_keys
        with mock.patch.object(first.db, "receive_api_keys", side_effect=lambda keys: (write(keys), off())[0]):
            first.round()
        self.assertEqual(self.vault.calls, ["GET"])
        self.assertEqual(self.vault.keys, account)
        # Between a refused send and the next one.
        first.db.update_settings({"kaona_id_sync_keys": True})
        self.vault.calls.clear()

        def written_elsewhere():
            self.vault.at += 10
            off()

        self.vault.before_put = written_elsewhere
        first.round()
        self.assertEqual(self.vault.calls, ["GET", "PUT"])
        self.assertEqual(self.vault.keys, account)

    def test_another_account_does_not_inherit_what_was_seen(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        first.round()
        first.remove(GEMINI)
        first.sync._reset_sync_state()
        first.round()
        self.assertEqual(self.vault.keys, {GEMINI: "gemini-example"})

    def test_no_key_nor_fingerprint_outside_the_file_of_the_keys(self):
        first = Computer(self, "first", **{GEMINI: "gemini-example"})
        first.round()
        kept = first.sync._get("keys_seen")
        self.assertTrue(kept)
        self.assertNotIn("gemini-example", kept)
        with first.here():
            archive, _, _ = vault_backup.create_vault_backup(first.db)
        names = Path(self.tmp.name) / "backup"
        zipfile.ZipFile(io.BytesIO(archive)).extract("kaona_flow.sqlite", names)
        conn = sqlite3.connect(str(names / "kaona_flow.sqlite"))
        self.addCleanup(conn.close)
        self.assertEqual(conn.execute("SELECT count(*) FROM kaona_id WHERE key IN ('token', 'keys_seen')").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
