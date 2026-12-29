"""Another account signs in on this computer: nothing is exchanged before the answer, and what was agreed for the
last account is asked again. A server of accounts on 127.0.0.1, temporary databases, invented people."""
import functools
import json
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import httpx

from engine.storage import db as db_module
from engine.storage.db import DatabaseManager
from engine.sync import kaona_id


class Accounts(BaseHTTPRequestHandler):
    """/v1/me/speech, its keys and /v1/auth, one account per token."""

    def log_message(self, *args):
        pass

    def answer(self, body, status=200):
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def handle_any(self):
        size = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(size) or b"{}")
        name = (self.headers.get("Authorization") or "").removeprefix("Bearer token-")
        path = self.path.split("?")[0]
        if path == "/v1/auth/magic-link/verify":
            who = body["email"].split("@")[0]
            user = {"id": f"id-{who}", "email": body["email"]}
            return self.answer({"token": f"token-{who}", "user": self.server.users.get(who, user)})
        items, keys = self.server.items.setdefault(name, {}), self.server.keys
        if path in ("/v1/me/speech", "/v1/me/speech/keys"):
            self.server.calls.append((name, self.command, path))
        if path == "/v1/me/speech/keys":
            if self.command == "PUT":
                keys[name] = body
            return self.answer(keys.get(name, {"keys": {}, "at": 0}))
        if path == "/v1/me/speech" and self.command == "PUT":
            for it in body["items"]:
                items[(it["kind"], it["id"])] = it
            return self.answer({"accepted": len(body["items"])})
        if path == "/v1/me/speech":
            first = self.path.endswith("since=0")
            return self.answer({"items": list(items.values()) if first else [], "now": 1, "more": False})
        return self.answer({})

    do_GET = do_POST = do_PUT = handle_any


class AccountChangeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Accounts)
        self.server.items, self.server.keys, self.server.calls, self.server.users = {}, {}, [], {}
        threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        for module, name, value in (
            (kaona_id, "API", f"http://127.0.0.1:{self.server.server_port}"),
            # Plain HTTP here: the certificates of the system, slow to read, are left alone.
            (httpx, "Client", functools.partial(httpx.Client, verify=False)),
            (kaona_id, "SESSION_TOKEN_PATH", self.dir / "session"),
            (db_module, "SECRETS_PATH", self.dir / "keys"),
        ):
            patcher = mock.patch.object(module, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.db = DatabaseManager(self.dir / "a.sqlite")
        self.sync = self.engine()

    def engine(self):
        """The sync of an engine that starts, its token in memory: no keyring, no DPAPI."""
        sync = kaona_id.KaonaIdSync(self.db)
        sync._store_token = lambda token: setattr(sync, "_memory_token", token)
        return sync

    def sign_in(self, who):
        return self.sync.verify(f"{who}@example.com", "123456")

    def signed_in_as_alice_with_everything(self):
        self.sign_in("alice")
        self.db.update_settings({"kaona_id_sync_history": True, "kaona_id_sync_keys": True})
        self.sync.choose_meetings_notes(True)
        self.db.save_api_keys({"OPENAI_API_KEY": "invented-key"})
        self.db.upsert_dictionary_word(word="Brumelinc", replacement="BrumeLink", category="personal", source="manual")
        self.db.upsert_snippet("my address", "12 Invented Street")
        self.db.update_style_profile("email", {"tone_prompt": "Invented tone"})
        self.db.add_history_entry({"id": "h-alice", "raw_text": "first words", "polished_text": "First words."})
        self.db.upsert_note("Oat milk", title="Shopping")
        self.sync.sync_now()

    def sent_to(self, who, kind=None):
        return json.dumps([i for i in self.server.items.get(who, {}).values() if kind in (None, i["kind"])])

    def turn_everything_on(self):
        self.db.update_settings({"kaona_id_sync_history": True})
        self.sync.choose_meetings_notes(True)

    # ------------------------------------------------------------ until the answer

    def test_nothing_is_exchanged_before_the_answer(self):
        self.signed_in_as_alice_with_everything()
        self.assertIn("12 Invented Street", self.sent_to("alice"))
        self.assertIn("first words", self.sent_to("alice", "history"))
        self.assertIn("invented-key", json.dumps(self.server.keys["alice"]))
        status = self.sign_in("bob")
        self.assertTrue(status["ask_account_data"])
        self.assertFalse(status["ask_meetings_notes"], "one question at a time")
        self.assertFalse(status["sync_history"] or status["sync_keys"] or status["sync_meetings_notes"])
        with self.assertRaises(RuntimeError):
            self.sync.sync_now(manual=True)
        with self.assertRaises(RuntimeError):
            self.sync.send_keys(["OPENAI_API_KEY"])
        self.assertNotIn("bob", [c[0] for c in self.server.calls])

    def test_the_question_survives_a_restart_and_a_sign_out(self):
        self.signed_in_as_alice_with_everything()
        self.sign_in("bob")
        token, self.sync = self.sync._memory_token, self.engine()
        self.sync._memory_token = token
        self.assertTrue(self.sync.status()["ask_account_data"])
        self.assertFalse(self.sync.logout()["ask_account_data"])
        self.assertTrue(self.sign_in("bob")["ask_account_data"])

    def test_the_last_account_comes_back_without_a_question(self):
        self.signed_in_as_alice_with_everything()
        self.sign_in("bob")
        status = self.sign_in("alice")
        self.assertFalse(status["ask_account_data"])
        self.assertTrue(status["ask_meetings_notes"])
        self.sync.sync_now()
        self.assertFalse([i for i in self.server.items["alice"].values() if i.get("deleted")])

    def test_the_same_account_keeps_its_answers(self):
        self.signed_in_as_alice_with_everything()
        self.sync.logout()
        status = self.sign_in("alice")
        self.assertFalse(status["ask_account_data"])
        self.assertTrue(status["sync_history"] and status["sync_keys"] and status["sync_meetings_notes"])

    def test_no_question_for_the_first_account_of_a_computer(self):
        self.assertFalse(self.sign_in("alice")["ask_account_data"])
        self.sync.sync_now()

    def test_an_installation_of_an_earlier_version_knows_its_last_account(self):
        self.signed_in_as_alice_with_everything()
        self.sync._set(last_account_id=None)
        self.sync = self.engine()
        self.assertEqual(self.sync._get("last_account_id"), "id-alice")
        self.assertTrue(self.db.get_settings()["kaona_id_sync_history"])
        self.assertTrue(self.sign_in("bob")["ask_account_data"])

    def test_an_account_without_an_id_counts_as_another_one(self):
        self.server.users["carol"] = {"email": "carol@example.com"}
        self.sign_in("carol")
        self.assertTrue(self.sign_in("carol")["ask_account_data"])

    def test_a_session_that_cannot_be_saved_changes_nothing(self):
        self.signed_in_as_alice_with_everything()
        with mock.patch.object(self.sync, "_store_token", side_effect=[OSError("disk full"), None]):
            with self.assertRaises(kaona_id.SessionNotSaved):
                self.sign_in("bob")
        self.assertEqual(self.sync._get("user_id"), "id-alice")
        self.assertFalse(self.sync.status()["ask_account_data"])

    # ------------------------------------------------------------ the two answers

    def test_keep_sends_what_the_computer_holds(self):
        self.signed_in_as_alice_with_everything()
        self.sign_in("bob")
        status = self.sync.choose_account_data(True)
        self.assertFalse(status["ask_account_data"])
        self.assertTrue(status["ask_meetings_notes"])
        self.assertFalse(status["sync_history"] or status["sync_keys"])
        self.sync.sync_now()
        self.assertIn("12 Invented Street", self.sent_to("bob"))
        self.assertEqual((self.sent_to("bob", "history"), self.sent_to("bob", "note")), ("[]", "[]"))
        self.assertNotIn("bob", self.server.keys)
        self.turn_everything_on()
        self.sync.sync_now()
        self.assertIn("first words", self.sent_to("bob", "history"))

    def test_start_fresh_sends_nothing_of_the_last_account(self):
        self.signed_in_as_alice_with_everything()
        self.sign_in("bob")
        self.sync.choose_account_data(False)
        self.server.keys.clear()
        self.turn_everything_on()
        self.db.update_settings({"kaona_id_sync_keys": True})
        self.db.add_history_entry({"id": "h-bob", "raw_text": "second words", "polished_text": "Second words."})
        self.sync.sync_now()
        sent = self.sent_to("bob")
        for text in ("Brume", "12 Invented Street", "Invented tone", "first words", "Oat milk"):
            self.assertNotIn(text, sent)
        self.assertIn("second words", sent)
        self.assertNotIn("invented-key", json.dumps(self.server.keys))
        self.assertEqual(self.sync.status()["keys_only_here"], ["OPENAI_API_KEY"])
        self.assertFalse([i for i in self.server.items["bob"].values() if i.get("deleted")])
        # Words, snippets and styles are those of a new installation; the rest is still on this computer.
        self.assertNotIn("Brumelinc", [w["word"] for w in self.db.list_dictionary()])
        self.assertEqual(len(self.db.list_style_profiles()), len(db_module.INITIAL_STYLE_PROFILES))
        self.assertIsNotNone(self.db.get_history_entry("h-alice"))
        self.assertEqual([n["title"] for n in self.db.list_notes()], ["Shopping"])
        self.assertEqual(self.db.get_api_keys()["OPENAI_API_KEY"], "invented-key")

    def test_start_fresh_after_a_round_of_the_last_account_that_ends_late(self):
        """Bob signs in while Alice's round waits for the server: what it notes afterwards is not for his account."""
        self.signed_in_as_alice_with_everything()
        self.server.items["bob"] = {k: i for k, i in self.server.items["alice"].items() if i["kind"] == "snippet"}
        self.db.upsert_dictionary_word(word="Zelmarque", replacement="Zelmarque", category="personal", source="manual")
        http, signed_in = self.sync._http, []

        def answer(method, path, *args, **kwargs):
            out = http(method, path, *args, **kwargs)
            if path.startswith("/v1/me/speech?") and not signed_in:
                signed_in.append(self.sign_in("bob"))
            return out

        with mock.patch.object(self.sync, "_http", answer):
            self.sync.sync_now()
        self.assertTrue(self.sync._state(), "the round noted nothing: this test proves nothing")
        self.sync.choose_account_data(False)
        self.sync.sync_now()
        self.assertFalse([i for i in self.server.items["bob"].values() if i.get("deleted")])
        self.assertIn("my address", [s["trigger_phrase"] for s in self.db.list_snippets()])

    def test_the_account_of_the_other_person_loses_nothing(self):
        self.signed_in_as_alice_with_everything()
        self.sign_in("bob")
        self.sync.choose_account_data(False)
        self.sync.sync_now()
        self.sign_in("alice")
        self.sync.choose_account_data(False)
        self.sync.sync_now()
        self.assertFalse([i for i in self.server.items["alice"].values() if i.get("deleted")])
        self.assertIn("Brumelinc", [w["word"] for w in self.db.list_dictionary()])

    def test_an_answer_without_a_question_changes_nothing(self):
        self.signed_in_as_alice_with_everything()
        self.assertTrue(self.sync.choose_account_data(False)["sync_history"])
        self.assertIn("Brumelinc", [w["word"] for w in self.db.list_dictionary()])


if __name__ == "__main__":
    unittest.main()
