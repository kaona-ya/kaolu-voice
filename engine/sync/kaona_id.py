"""Kaolu Account for Kaolu Voice: sign in with the account (in the browser, or a code by e-mail) and keep the
dictionary, snippets, styles and app settings the same on every computer signed in to it.

Three things travel only after a yes: meetings and notes (asked once per account, choose_meetings_notes),
dictation history (text only) and the LLM keys (two switches, off by default and for each new account).
When another account than the last one signs in, nothing is exchanged until the person says whether what this
computer holds goes with it (choose_account_data). Voice measurements
(voiceprints, pitch, embeddings) never leave this computer.

Server side: kaona-api, /v1/me/speech and /v1/me/speech/keys (src/speech.js there).

Sync, every minute and on demand, pull first then push:
  - pull: items changed on the account since our cursor; newer than what we last saw → applied here;
  - push: what changed here since the last sync (a hash per item in kaona_sync_state),
    deletions as tombstones, sent first and on their own (a full account refuses only what grows it).
The LLM keys are one vault, replaced as a whole at each send: it is read first, put together with the keys of
this computer name by name (_merge_keys), and sent only if the account lacks something.
Items are keyed by their natural key (the word, the trigger phrase, the id of a note…),
hashed, since the local ids differ from one computer to the other.
The session token stays on this computer, encrypted (DPAPI on Windows, the keyring's own entry
"kaona-id-session" on macOS and Linux), never in the settings the dashboard reads. Without DPAPI
nor a keyring it is kept in memory only: sign in again after a restart.

Sign in with the browser: device code asked with app = kaona-flow
(kaona-api gives the keys of Kaolu Voice, /v1/me/speech/keys, only to that app), approval page
opened in the default browser by the dashboard, poll here until the person approves. The poll
token stays in this process's memory: never written, never in a URL, never sent to the dashboard.
"""

import hashlib
import json
import os
import platform
import re
import socket
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, FrozenSet, Iterable, List, Optional, Tuple

import httpx

from .. import services_config
from .after_startup import ACCOUNT_SYNC_AFTER_SEC, after_startup
from ..storage.db import (
    USER_VAULT_DIR,
    SecureStoreUnavailable,
    _decrypt_bytes,
    _encrypt_bytes,
    is_file_key_blob,
    write_secure_file,
)

# L'adresse vient du build (services_config) : une variable d'environnement ne compte que dans un
# dépôt git, sinon elle enverrait le jeton du compte au serveur de son choix.
# Empty when no address is configured (engine/services_config.py): every call then reports it.
API = services_config.api_base()
SESSION_TOKEN_PATH = USER_VAULT_DIR / "kaona-id-session.dpapi"
# Off Windows, the session token's own keyring entry: until 2.6.1 it shared "api-keys" with the BYOK
# keys, and each overwrote the other.
SESSION_KEYRING_ENTRY = "kaona-id-session"

# Sign in with the browser. The app id is one of kaona-api's closed list (pairing.js APPS).
APP_ID = "kaona-flow"
APPROVE_PAGE = (services_config.site_host() + "/id/approve") if services_config.site_host() else ""
# kaona-api's alphabet (src/pairing.js): eight letters and digits that do not look alike, shown ABCD-EFGH.
_CODE_RE = re.compile(r"^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-?[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$")
_POLL_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{16,200}$")
# A code lives five minutes on the server. Counted here (monotonic): the server's clock is not compared.
CODE_TTL_SEC = 5 * 60
# How often /v1/auth/me is asked again (is the account an administrator?), besides each sign-in and
# each sync started by hand.
ME_REFRESH_SEC = 6 * 3600
# Sends of the keys vault in one round, when other devices write at the same time.
KEYS_TRIES = 3
# How kaona-api says (with a 500) that the vault of the account no longer opens: only new keys sent from a
# device replace it.
VAULT_UNREADABLE = "coffre illisible"
# The date of such a vault is unknown. kaona-api brings a later date back to its own clock.
VAULT_DATE_AHEAD_MS = 24 * 3600 * 1000
SYNC_EVERY_SEC = 60
# The first automatic round waits for the app to finish opening (after_startup.py);
# signing in wakes the sync at once.
# Bumped when new kinds travel: an engine that synced with an older version pulls
# everything again, so what it could not apply then (unknown kinds) arrives now.
SYNC_FORMAT = 2
HISTORY_LIMIT = 5000
MAX_ITEM_BYTES = 250 * 1024   # kaona-api's limit is 256 KB per item
MAX_BATCH_BYTES = 3 * 1024 * 1024   # its body limit is 4 MB
# Au-delà de 200 Mo (ou de son nombre d'éléments), kaona-api refuse en 413 tout envoi qui
# fait grossir le compte, et n'en garde rien. Son message dit quoi supprimer ; celui-ci sert si un 413
# arrive sans corps lisible.
ACCOUNT_FULL_FALLBACK = (
    "Le compte Kaolu Voice est plein : supprime des conférences ou de l'historique de dictée, "
    "ou décoche leur synchronisation avec le Compte Kaolu, puis relance la synchro."
)


class AccountRefusal(RuntimeError):
    """An error status of kaona-api, with its message."""

    def __init__(self, status: int, message: str = ""):
        super().__init__(message or f"Compte Kaolu : erreur {status}")
        self.status = status


class SpeechAccountFull(RuntimeError):
    """413 de kaona-api : le compte Kaolu Voice est plein, rien de l'envoi n'a été gardé."""


SESSION_NOT_SAVED_CLOSED = (
    "La session n'a pas pu être enregistrée sur cet ordinateur : elle a été fermée. Réessaie."
)
SESSION_NOT_SAVED_OPEN = (
    "La session n'a pas pu être enregistrée sur cet ordinateur, ni fermée sur le Compte Kaolu : "
    "retire-la de tes appareils connectés."
)


class SessionNotSaved(RuntimeError):
    """A new session could not be written here: it is not kept."""


class ServiceNotConfigured(httpx.HTTPError):
    """No address for kaona-api in this build: nothing is sent."""


class ApiError(Exception):
    """An answer of kaona-api with an error status, for the calls that must not touch the stored session."""

    def __init__(self, status: int, message: str = ""):
        super().__init__(message or f"Compte Kaolu : erreur {status}")
        self.status = status


def _send(
    method: str, path: str, body: Any = None, token: Optional[str] = None, timeout: float = 20.0
) -> Tuple[int, Any]:
    """One request to kaona-api: (status, JSON body or None). Network errors are raised (httpx.HTTPError)."""
    if not API:
        raise ServiceNotConfigured("Compte Kaolu : service non configuré.")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    with httpx.Client(timeout=timeout) as c:
        r = c.request(method, API + path, json=body, headers=headers)
    try:
        data = r.json()
    except Exception:
        data = None
    return r.status_code, data


def approval_url(code: str, locale: Optional[str]) -> str:
    """Kaolu Account's approval page, in English or French only. The link carries no code: the person types it."""
    if not APPROVE_PAGE:
        return ""
    lang = "?lang=fr" if (locale or "").lower().startswith("fr") else ""
    return f"https://{APPROVE_PAGE}{lang}"


def _is_admin(me: Any) -> bool:
    """Strict: only a literal true from kaona-api (top level or in user) counts."""
    if not isinstance(me, dict):
        return False
    user = me.get("user") if isinstance(me.get("user"), dict) else {}
    return me.get("isAdmin") is True or user.get("isAdmin") is True


class _BrowserAttempt:
    """One "sign in with the browser" under way. Only this object holds the poll token."""

    __slots__ = ("code", "poll_token", "url", "deadline", "interval", "stop")

    def __init__(self) -> None:
        self.code: Optional[str] = None
        self.poll_token: Optional[str] = None
        self.url: Optional[str] = None
        self.deadline = 0.0
        self.interval = 3.0
        self.stop = threading.Event()

    def __repr__(self) -> str:  # never the poll token, even in a traceback
        return f"<_BrowserAttempt code={self.code!r}>"

# Columns that travel, per kind (local-only ones such as usage counters or audio paths stay here).
DICT_COLS = ("word", "replacement", "category", "source", "is_active")
SNIPPET_COLS = ("trigger_phrase", "expansion", "category", "is_active")
STYLE_COLS = (
    "id",
    "name",
    "description",
    "app_patterns",
    "tone_prompt",
    "auto_format_lists",
    "preserve_technical_terms",
    "language",
    "is_builtin",
)
NOTE_COLS = ("id", "title", "content", "created_at", "updated_at", "timestamp_ms")
HISTORY_COLS = (
    "id", "created_at", "timestamp_ms", "raw_text", "polished_text", "mode", "llm_provider", "llm_model",
    "app_name", "window_title", "style_id", "duration_sec", "word_count", "wpm", "status",
)
# Conferences travel without their audio (audio_path stays on the computer that recorded).
CONFERENCE_COLS = (
    "id", "title", "participants_json", "segments_json", "full_transcript", "compacted_summary",
    "compacted_data_json", "human_notes", "granola_summary", "duration_sec", "word_count", "status",
    "created_at", "updated_at", "timestamp_ms",
)
# Sent and received only after a yes given on this computer, for the account signed in.
MEETINGS_NOTES_KINDS = frozenset({"note", "conference"})
# The answers given for one account: another one starts without them.
ACCOUNT_SWITCHES = ("kaona_id_sync_history", "kaona_id_sync_keys")
# What stays here, and is not sent, after "start fresh" (kaona_local_only): kind -> table.
SET_ASIDE_TABLES = {"history": "history", "note": "notes", "conference": "conferences"}
# Voice measurements inside a meeting's segments: they stay on this computer.
VOICE_SEGMENT_KEYS = ("voice_sig", "pitch_hz")

# Settings that follow the account. The others belong to one computer: microphone, pill
# position, open at login, Whisper model and device, audio ducking, the push-to-talk
# shortcuts (Right Ctrl on the PC, Right Option on a MacBook), and where the words are
# corrected (COMPUTER_SETTINGS).
SHARED_SETTINGS = frozenset({
    "gemini_model", "claude_model", "deepseek_model", "openai_model", "ollama_model",
    "whisper_language", "translate_dictation_to", "conference_live_translate_to",
    "remove_fillers", "merge_stutters", "resolve_backtracking", "detect_intonation", "whispering_mode",
    "auto_learn_dictionary", "style_detection_enabled", "voice_commands_config", "voice_translation_commands",
    "play_sound_cues", "ui_theme", "keyboard_layout", "streamer_discreet_mode",
    "show_pill_in_dictation", "show_pill_in_conference", "show_pill_outside_dictation", "oled_auto_hide",
    "live_pill_streaming", "live_cursor_typing",
    "double_tap_ptt_for_handsfree", "tap_ptt_to_toggle",
    "shortcut_handsfree", "shortcut_command", "shortcut_selection_rewrite", "shortcut_quick_rephrase",
    "shortcut_quick_rephrase_prev", "shortcut_vision_aware",
    "shortcut_context_basket", "shortcut_conference_bookmark",
    "shortcut_paste_last", "shortcut_dismiss",
})
# Chosen on each computer. An earlier version shared them: what it noted about them is forgotten, or their
# absence from the round would be sent as a deletion.
COMPUTER_SETTINGS = ("llm_provider", "pipeline_mode")


def _hash(data: Any) -> str:
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def _already_seen(seen: Dict[str, Any], it: Dict[str, Any]) -> bool:
    """The version this computer last sent or received. The account may have dated it earlier than this computer
    did: never more than a minute after its own clock."""
    if int(seen["at"]) == int(it["at"]):
        return True
    if it.get("deleted"):
        return bool(seen["deleted"])
    return not seen["deleted"] and seen["hash"] == _hash(it.get("data"))


def _merge_keys(
    here: Dict[str, str], account: Dict[str, str], seen: Dict[str, Any], removed: FrozenSet[str],
    asked: FrozenSet[str] = frozenset(),
) -> Tuple[Dict[str, str], Dict[str, str]]:
    """The keys of this computer and those of the account put together: what each side holds next.

    seen: the fingerprints of the keys on both sides at the end of the last round, and `joined` after the first
    one. A key typed or changed here is sent, a key changed there is taken, and a key removed here leaves the
    account unless it was replaced there. The first time, the account's key stays when both have one of the same
    name. Any other key the account does not have stays here, and only here: it may have been removed elsewhere.
    It is sent when the person asks (asked: its name)."""
    next_here, next_account = dict(here), dict(account)
    for name in here.keys() | account.keys():
        mine, theirs = here.get(name), account.get(name)
        if mine == theirs:
            continue
        if mine is None:
            if name in removed and _hash(theirs) in (seen["account"].get(name), seen["here"].get(name)):
                del next_account[name]
            else:
                next_here[name] = theirs
        elif _hash(mine) != seen["here"].get(name) and (seen["joined"] or name in seen["here"]):
            next_account[name] = mine
        elif theirs is not None:
            next_here[name] = theirs
        elif name in asked:
            next_account[name] = mine
    return next_here, next_account


def _key_id(natural: str) -> str:
    return hashlib.sha1(natural.strip().lower().encode("utf-8")).hexdigest()


def _json_or(text: Any, empty: Any) -> Any:
    """The value of a JSON column, or `empty` when it cannot be read as the same type."""
    try:
        value = json.loads(text or "")
    except (TypeError, ValueError):
        return empty
    return value if isinstance(value, type(empty)) else empty


def _without_voice(data: Dict[str, Any]) -> Dict[str, Any]:
    """A meeting as the account knows it: no voice measurement in its segments, no name suggested by a voice."""
    out = dict(data)
    if out.get("segments_json") is not None:
        segments = [
            {k: v for k, v in s.items() if k not in VOICE_SEGMENT_KEYS} if isinstance(s, dict) else s
            for s in _json_or(out["segments_json"], [])
        ]
        out["segments_json"] = json.dumps(segments, ensure_ascii=False)
    if out.get("compacted_data_json") is not None:
        compacted = _json_or(out["compacted_data_json"], {})
        suggestions = compacted.get("speaker_suggestions")
        if isinstance(suggestions, list):
            compacted["speaker_suggestions"] = [
                s for s in suggestions if not (isinstance(s, dict) and s.get("source_type") == "voiceprint")
            ]
        out["compacted_data_json"] = json.dumps(compacted, ensure_ascii=False)
    return out


def _with_local_voice(segments_json: str, local_json: Optional[str]) -> str:
    """The segments of a meeting from the account, with the measurements already made here for the same segments."""
    measured = {
        (s.get("id"), s.get("start_sec")): {k: s[k] for k in VOICE_SEGMENT_KEYS if k in s}
        for s in _json_or(local_json, [])
        if isinstance(s, dict) and s.get("id")
    }
    if not measured:
        return segments_json
    segments = [
        {**s, **measured.get((s.get("id"), s.get("start_sec")), {})} if isinstance(s, dict) else s
        for s in _json_or(segments_json, [])
    ]
    return json.dumps(segments, ensure_ascii=False)


def _iso_ms(value: Any) -> int:
    """An ISO date in milliseconds, 0 when there is none."""
    try:
        when = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return 0
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return int(when.timestamp() * 1000)


def _device_name() -> str:
    system = {"Darwin": "Mac", "Windows": "PC Windows", "Linux": "Ubuntu"}.get(platform.system(), platform.system())
    name = socket.gethostname().split(".")[0]
    if platform.system() == "Darwin":
        # The name shown in System Settings (« MacBook Pro de Camille »), not the host name.
        try:
            import subprocess

            name = subprocess.run(["scutil", "--get", "ComputerName"], capture_output=True, text=True, timeout=3).stdout.strip() or name
        except Exception:
            pass
    return f"Kaolu Voice · {name} ({system})"[:120]


class KaonaIdSync:
    def __init__(self, db: Any):
        self.db = db
        self._lock = threading.RLock()
        self._sync_lock = threading.Lock()
        # Held while meetings received from the account replace those here. Shared with those who edit them.
        self.meetings_lock = threading.RLock()
        self.last_sync_at: Optional[float] = None
        self.last_error: Optional[str] = None
        self.last_counts: Dict[str, int] = {}
        # Message de kaona-api quand le compte est plein (413), et l'empreinte des ajouts
        # alors refusés. Tant qu'elle ne change pas, la synchro automatique ne les renvoie pas.
        self.account_full: Optional[str] = None
        self._blocked_push: Optional[str] = None
        # Names of the keys the last round left on this computer only (_merge_keys).
        self.keys_only_here: List[str] = []
        # The vault of the account does not open any more: nothing replaces it until the person asks.
        self.keys_vault_unreadable = False
        self._wake = threading.Event()
        self._settings_changed = False
        # Sign in with the browser: the attempt under way (or None) and the reason the last one ended
        # ("unavailable", "rate_limited", "expired", "failed", "strict_local"), translated by the dashboard.
        self._browser: Optional[_BrowserAttempt] = None
        self._browser_error: Optional[str] = None
        self._spawn_poller = lambda attempt: threading.Thread(
            target=self._browser_poll_loop, args=(attempt,), name="KaonaIdBrowserSignIn", daemon=True
        ).start()
        self._me_checked_at: Optional[float] = None
        # The session token when this computer has no secure place for it (never written).
        self._memory_token: Optional[str] = None
        # Called after settings came from the account, so the running engine uses them.
        self.on_settings_changed = None
        self._init_tables()

    # ---------------------------------------------------------------- local storage

    def _init_tables(self) -> None:
        with self.db._lock:
            conn = self.db._connect()
            try:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS kaona_id (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                    CREATE TABLE IF NOT EXISTS kaona_sync_state (
                        kind TEXT NOT NULL, id TEXT NOT NULL, hash TEXT NOT NULL,
                        at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
                        PRIMARY KEY (kind, id)
                    );
                    CREATE TABLE IF NOT EXISTS kaona_local_only (
                        kind TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (kind, id)
                    );
                    INSERT OR IGNORE INTO kaona_id (key, value)
                        SELECT 'last_account_id', value FROM kaona_id WHERE key='user_id';
                    """
                )
                conn.executemany(
                    "DELETE FROM kaona_sync_state WHERE kind='setting' AND id=?",
                    [(_key_id(k),) for k in COMPUTER_SETTINGS],
                )
                conn.commit()
                row = conn.execute("SELECT value FROM kaona_id WHERE key='format'").fetchone()
                if not row or int(row["value"]) < SYNC_FORMAT:
                    conn.execute("DELETE FROM kaona_sync_state WHERE deleted=1")
                    conn.execute("DELETE FROM kaona_id WHERE key='cursor'")
                    conn.execute(
                        "INSERT INTO kaona_id (key, value) VALUES ('format', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                        (str(SYNC_FORMAT),),
                    )
                    conn.commit()
            finally:
                conn.close()

    def _get(self, key: str) -> Optional[str]:
        if key == "token":
            return self._load_token()

        with self.db._lock:
            conn = self.db._connect()
            try:
                row = conn.execute("SELECT value FROM kaona_id WHERE key=?", (key,)).fetchone()
                return row["value"] if row else None
            finally:
                conn.close()

    def _set(self, **values: Optional[str]) -> None:
        if "token" in values:
            tok = values.pop("token")
            if tok is None:
                self._memory_token = None
                self._unlink_token_file()
                self._delete_sqlite_token()
            else:
                self._store_token(str(tok))

        if not values:
            return

        with self.db._lock:
            conn = self.db._connect()
            try:
                for k, v in values.items():
                    if v is None:
                        conn.execute("DELETE FROM kaona_id WHERE key=?", (k,))
                    else:
                        conn.execute(
                            "INSERT INTO kaona_id (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                            (k, str(v)),
                        )
                conn.commit()
            finally:
                conn.close()

    # ---------------------------------------------------------------- session token

    def _load_token(self) -> Optional[str]:
        if self._memory_token:
            return self._memory_token
        if SESSION_TOKEN_PATH.exists():
            try:
                raw = SESSION_TOKEN_PATH.read_bytes()
                tok = _decrypt_bytes(raw).decode("utf-8").strip()
                # Written before the token had its own keyring entry: that entry is the BYOK keys'
                # (a JSON object) unless the token overwrote them.
                shared_entry = raw.strip() in (b"keyring:v1", b"keychain:v1")
                if shared_entry and (not tok or tok.startswith("{")):
                    return None
                if tok:
                    # Moved to its own keyring entry, or away from the key file.
                    if shared_entry or is_file_key_blob(raw):
                        self._migrate_token(tok, weak_file=is_file_key_blob(raw))
                    return tok
            except Exception:
                pass
        # Migration: legacy plaintext in SQLite
        with self.db._lock:
            conn = self.db._connect()
            try:
                row = conn.execute("SELECT value FROM kaona_id WHERE key='token'").fetchone()
            finally:
                conn.close()
        tok = str(row["value"]).strip() if row and row["value"] else ""
        if not tok:
            return None
        self._migrate_token(tok, weak_file=True)
        return tok

    def _store_token(self, token: str) -> None:
        """DPAPI or the OS keyring, otherwise memory only. Raises when writing there fails."""
        try:
            enc = _encrypt_bytes(token.encode("utf-8"), keyring_entry=SESSION_KEYRING_ENTRY, require_os_store=True)
        except SecureStoreUnavailable:
            self._memory_token = token
            self._unlink_token_file()
        else:
            write_secure_file(SESSION_TOKEN_PATH, enc)
            self._memory_token = None
        self._delete_sqlite_token()

    def _migrate_token(self, token: str, weak_file: bool) -> None:
        """Moves an older copy to where tokens go now. Failing that, the weak copy (plaintext in SQLite,
        key file) is removed all the same and this run keeps the token in memory."""
        try:
            self._store_token(token)
        except Exception:
            self._memory_token = token
            if weak_file:
                self._unlink_token_file()
            try:
                self._delete_sqlite_token()
            except Exception:
                pass

    def _unlink_token_file(self) -> None:
        try:
            SESSION_TOKEN_PATH.unlink()
        except OSError:
            pass

    def _delete_sqlite_token(self) -> None:
        with self.db._lock:
            conn = self.db._connect()
            try:
                conn.execute("DELETE FROM kaona_id WHERE key='token'")
                conn.commit()
            finally:
                conn.close()

    # ---------------------------------------------------------------- account

    def _is_strict_local_only(self) -> bool:
        try:
            return bool(self.db.get_settings().get("strict_local_only", False))
        except Exception:
            return False

    def _is_opted_in(self, key: str) -> bool:
        try:
            return bool(self.db.get_settings().get(key, False))
        except Exception:
            return False

    def _account_changed(self) -> bool:
        """The account signed in is not the one this computer last exchanged with, and the person has not said yet
        what becomes of the data here."""
        last = self._get("last_account_id")
        return last is not None and last != self._get("user_id")

    def choose_account_data(self, keep: bool) -> Dict[str, Any]:
        """The answer to "keep what this computer holds, or start fresh?" for the account signed in.
        keep: it goes with this account. Otherwise the dictionary, snippets and styles go back to those of a new
        installation, and the history, notes, meetings and AI keys stay here without being sent."""
        with self._sync_lock:
            if not self._get("token"):
                raise ValueError("Pas connecté à ton Compte Kaolu")
            if not self._account_changed():
                return self.status()
            # Again: a round of the previous account may have ended since the sign-in.
            self._reset_sync_state()
            if not keep:
                self.db.reset_words_and_styles()
                # The keys here count as already seen: they leave only with the button (send_keys).
                local = self.db.read_api_keys()
                here = {k: _hash(v) for k, v in local[0].items() if v} if local else {}
                self._set(keys_seen=json.dumps({"here": here, "account": {}, "joined": True}))
            with self.db._lock:
                conn = self.db._connect()
                try:
                    conn.execute("DELETE FROM kaona_local_only")
                    if not keep:
                        for kind, table in SET_ASIDE_TABLES.items():
                            conn.execute(f"INSERT INTO kaona_local_only (kind, id) SELECT ?, id FROM {table}", (kind,))
                    conn.execute(
                        "UPDATE kaona_id SET value=(SELECT value FROM kaona_id WHERE key='user_id') "
                        "WHERE key='last_account_id'"
                    )
                    conn.commit()
                finally:
                    conn.close()
        self.wake()
        return self.status()

    def _meetings_notes_agreed(self) -> bool:
        return self._get("meetings_notes") == "yes"

    def choose_meetings_notes(self, agree: bool) -> Dict[str, Any]:
        """The answer to "sync your meetings and notes?", for the account signed in. Nothing is deleted, here
        or on the account: a no only stops the exchange."""
        if not self._get("token"):
            raise ValueError("Pas connecté à ton Compte Kaolu")
        with self._lock:
            if agree:
                self._set(meetings_notes="yes")
            else:
                self._set(meetings_notes="no", meetings_notes_started=None)
        self.wake()
        return self.status()

    def _open_kinds(self) -> FrozenSet[str]:
        """The kinds this computer may exchange with the account now. Everything else is neither sent,
        nor taken, nor reported as deleted."""
        kinds = {"dictionary", "snippet", "style", "setting"}
        if self._meetings_notes_agreed():
            kinds |= MEETINGS_NOTES_KINDS
        if self._is_opted_in("kaona_id_sync_history"):
            kinds.add("history")
        return frozenset(kinds)

    def status(self) -> Dict[str, Any]:
        token = self._get("token")
        strict_local = self._is_strict_local_only()
        account_changed = bool(token) and self._account_changed()
        attempt = self._browser
        browser = None
        if attempt is not None and attempt.code:
            browser = {
                "code": attempt.code,
                "page": APPROVE_PAGE,
                "url": attempt.url,
                "expires_in": max(0, int(attempt.deadline - time.monotonic())),
            }
        return {
            "connected": bool(token),
            # False: no DPAPI nor keyring here, the session lasts until the engine stops.
            "session_persisted": bool(token) and self._memory_token is None,
            # Sign in with the browser: the code to approve (never the poll token), or why it ended.
            "browser_sign_in": browser,
            "browser_sign_in_pending": attempt is not None,
            "browser_sign_in_error": self._browser_error,
            # From /v1/auth/me: false unless kaona-api says true (it does not send it yet).
            "is_admin": bool(token) and self._get("is_admin") == "1",
            "session_app": self._get("session_app") if token else None,
            "paused_strict_local": strict_local,
            "email": self._get("email"),
            "name": self._get("name"),
            "device": _device_name(),
            "last_sync_at": self.last_sync_at,
            "last_error": self.last_error,
            "account_full": self.account_full,
            "counts": self.last_counts,
            "api": API,
            "sync_keys": self._is_opted_in("kaona_id_sync_keys"),
            "keys_only_here": self._keys_to_name() if self._is_opted_in("kaona_id_sync_keys") else [],
            "keys_vault_unreadable": self.keys_vault_unreadable,
            "sync_history": self._is_opted_in("kaona_id_sync_history"),
            "sync_meetings_notes": self._meetings_notes_agreed(),
            # Another account than the last one: nothing is exchanged before the answer (choose_account_data).
            "ask_account_data": account_changed and not strict_local,
            # The question is open: signed in, no answer yet for this account.
            "ask_meetings_notes": (
                bool(token) and not strict_local and not account_changed and self._get("meetings_notes") is None
            ),
        }

    def _keys_to_name(self) -> List[str]:
        """The keys the settings name next to the button. When the account's vault does not open, those of this
        computer now: a key just typed is one of them."""
        local = self.db.read_api_keys() if self.keys_vault_unreadable else None
        return sorted(k for k, v in local[0].items() if v) if local else self.keys_only_here

    def _http(self, method: str, path: str, body: Any = None, token: Optional[str] = None) -> Any:
        status, data = _send(method, path, body, token)
        if status == 401 and token:
            # Session revoked or expired: sign out here, the account is untouched. Not when a newer
            # session replaced it while this request was on its way.
            if self._get("token") in (None, token):
                self._set(token=None, is_admin=None, session_app=None)
            raise RuntimeError("Session Compte Kaolu expirée : reconnecte-toi.")
        if status >= 400:
            msg = (data or {}).get("error") if isinstance(data, dict) else None
            if status == 413:
                raise SpeechAccountFull(msg or ACCOUNT_FULL_FALLBACK)
            raise AccountRefusal(status, msg)
        return data

    def _raw(self, method: str, path: str, body: Any = None, token: Optional[str] = None) -> Any:
        """Like _http, but a 401 never signs out the stored session: for a token that is not the stored one
        (a session arriving after a cancel) and for the sign-in calls, which carry none."""
        status, data = _send(method, path, body, token)
        if status >= 400:
            msg = (data or {}).get("error") if isinstance(data, dict) else None
            raise ApiError(status, msg or "")
        return data

    def _revoke(self, token: str) -> bool:
        """Closes one session on the server. True when kaona-api answered (a 401: already closed)."""
        try:
            self._raw("POST", "/v1/auth/logout", {}, token)
            return True
        except ApiError as e:
            return e.status == 401
        except Exception:
            return False

    def send_code(self, email: str) -> Dict[str, Any]:
        email = (email or "").strip().lower()
        if "@" not in email:
            raise ValueError("Adresse e-mail invalide")
        self._http("POST", "/v1/auth/magic-link", {"email": email})
        return {"ok": True, "email": email}

    def verify(self, email: str, code: str) -> Dict[str, Any]:
        email = (email or "").strip().lower()
        data = self._http(
            "POST", "/v1/auth/magic-link/verify",
            {"email": email, "code": (code or "").strip(), "device": _device_name()},
        )
        self.browser_cancel()
        self._adopt_session(data, email)
        return self.status()

    def _adopt_session(self, data: Dict[str, Any], email_hint: str = "") -> None:
        """Keeps a new session (e-mail code or browser): token stored, account named, sync woken. The one
        it replaces is closed on the server. A session that cannot be saved is closed too (SessionNotSaved)."""
        user = (data or {}).get("user") or {}
        email = user.get("email") or email_hint or ""
        token = data["token"]
        # An account that does not say who it is counts as another one.
        user_id = str(user["id"]) if user.get("id") is not None else f"unknown-{uuid.uuid4().hex}"
        previous = previous_id = None
        try:
            previous, previous_id = self._get("token"), self._get("user_id")
            # A new account link starts a full sync: forget what another account left here.
            if previous_id != user_id:
                self._reset_sync_state()
                # Before the token, so that no round starts with it while the account looks like the last one.
                self._set(user_id=user_id)
            self._set(
                token=token,
                email=email or None,
                name=user.get("name") or user.get("handle") or (email.split("@")[0] if email else None),
                last_account_id=self._get("last_account_id") or user_id,
                is_admin=None,
                session_app=None,
            )
        except Exception as e:
            closed = self._discard_session(token, previous)
            try:
                self._set(user_id=previous_id)
            except Exception:
                pass
            raise SessionNotSaved(SESSION_NOT_SAVED_CLOSED if closed else SESSION_NOT_SAVED_OPEN) from e
        if previous and previous != token:
            self._revoke(previous)
        self.last_error = None
        self.account_full = self._blocked_push = None
        self.keys_only_here, self.keys_vault_unreadable = [], False
        self._me_checked_at = None
        try:
            self._refresh_me(token)
        except Exception:
            pass
        self.wake()

    def _discard_session(self, token: str, previous: Optional[str]) -> bool:
        """Closes a session that could not be saved and puts the previous one back. False: still open there."""
        closed = self._revoke(token)
        try:
            if previous and previous != token:
                # Written again: the keyring entry may already hold the new token.
                self._store_token(previous)
            else:
                self._set(token=None)
        except Exception:
            self._memory_token = previous if previous != token else None
        return closed

    def _refresh_me(self, token: str) -> None:
        """GET /v1/auth/me: is the account an administrator, which app the session belongs to."""
        me = self._http("GET", "/v1/auth/me", token=token)
        session = me.get("session") if isinstance(me, dict) and isinstance(me.get("session"), dict) else {}
        app = session.get("app")
        self._set(
            is_admin="1" if _is_admin(me) else "0",
            session_app=app if isinstance(app, str) and re.fullmatch(r"[a-z-]{1,40}", app) else None,
        )
        self._me_checked_at = time.monotonic()

    def logout(self) -> Dict[str, Any]:
        """Closes the session on kaona-api, then here. server_signed_out is false when kaona-api could not
        be reached: the session then stays open there until it expires or is removed from Kaolu Account."""
        self.browser_cancel()
        token = self._get("token")
        server_ok = self._revoke(token) if token else True
        self._set(token=None, is_admin=None, session_app=None)
        self.last_sync_at = None
        self.account_full = None
        self._blocked_push = None
        self._me_checked_at = None
        return {**self.status(), "server_signed_out": server_ok}

    # ---------------------------------------------------------------- sign in with the browser

    def browser_start(self, locale: Optional[str] = None) -> Dict[str, Any]:
        """Asks kaona-api for a device code for kaona-flow. The dashboard opens status()["browser_sign_in"]["url"].
        Nothing is asked when already signed in."""
        with self._lock:
            self._drop_browser()
            self._browser_error = None
            if self._get("token"):
                return self.status()
            if self._is_strict_local_only():
                self._browser_error = "strict_local"
                return self.status()
            attempt = _BrowserAttempt()
            self._browser = attempt
        try:
            res = self._raw("POST", "/v1/auth/device-code", {"device": _device_name(), "app": APP_ID})
        except ApiError as e:
            return self._browser_fail(attempt, "rate_limited" if e.status == 429 else "unavailable")
        except Exception:
            return self._browser_fail(attempt, "unavailable")
        res = res if isinstance(res, dict) else {}
        code = str(res.get("code") or "").upper()
        poll_token = res.get("pollToken")
        # Checked before the code goes into a URL handed to the system.
        if not _CODE_RE.match(code) or not isinstance(poll_token, str) or not _POLL_TOKEN_RE.match(poll_token):
            return self._browser_fail(attempt, "unavailable")
        if len(code) == 8:
            code = f"{code[:4]}-{code[4:]}"
        try:
            interval = float(res.get("interval") or 3)
        except (TypeError, ValueError):
            interval = 3.0
        with self._lock:
            if self._browser is not attempt:
                return self.status()
            attempt.code = code
            attempt.poll_token = poll_token
            attempt.url = approval_url(code, locale)
            attempt.deadline = time.monotonic() + CODE_TTL_SEC
            attempt.interval = min(10.0, max(2.0, interval))
        self._spawn_poller(attempt)
        return self.status()

    def browser_cancel(self) -> Dict[str, Any]:
        """kaona-api has no cancel route: unpolled, the code expires and no session is ever opened."""
        with self._lock:
            self._drop_browser()
            self._browser_error = None
        return self.status()

    def _drop_browser(self) -> None:
        if self._browser is not None:
            self._browser.stop.set()
            self._browser.poll_token = None
        self._browser = None

    def _browser_fail(self, attempt: _BrowserAttempt, reason: str) -> Dict[str, Any]:
        with self._lock:
            if self._browser is attempt:
                self._drop_browser()
                self._browser_error = reason
        return self.status()

    def _browser_poll_loop(self, attempt: _BrowserAttempt) -> None:
        delay: Optional[float] = attempt.interval
        while delay is not None and not attempt.stop.wait(delay):
            try:
                delay = self._browser_poll_once(attempt)
            except Exception:
                delay = attempt.interval

    def _browser_poll_once(self, attempt: _BrowserAttempt) -> Optional[float]:
        """One poll. Returns the delay before the next one, or None when this attempt is over."""
        with self._lock:
            if self._browser is not attempt or not attempt.poll_token:
                return None
            poll_token = attempt.poll_token
        if time.monotonic() >= attempt.deadline:
            self._browser_fail(attempt, "expired")
            return None
        try:
            res = self._raw("POST", "/v1/auth/device-code/poll", {"pollToken": poll_token})
        except ApiError as e:
            # Only an unknown or used code ends the wait; a 429 or a server restarting does not.
            if e.status in (404, 410):
                self._browser_fail(attempt, "expired")
                return None
            return attempt.interval * (5 if e.status == 429 else 1)
        except Exception:
            return attempt.interval
        res = res if isinstance(res, dict) else {}
        token = res.get("token") if isinstance(res.get("token"), str) else ""
        with self._lock:
            current = self._browser is attempt
            if current and token and isinstance(res.get("user"), dict):
                # Taken now, under the lock: a cancel arriving later finds no attempt to drop.
                self._drop_browser()
                self._browser_error = None
                adopt = True
            else:
                adopt = False
        if adopt:
            try:
                self._adopt_session(res)
            except SessionNotSaved as e:
                # The attempt is already dropped, so _browser_fail would say nothing.
                with self._lock:
                    if self._browser is None:
                        self._browser_error = "failed"
                self.last_error = str(e)
            return None
        if not current:
            # Cancelled (or signed out) while this request was in flight: nobody will use that session.
            if token:
                self._revoke(token)
            return None
        if token:
            # A token without its account: not kept, and closed.
            self._revoke(token)
            self._browser_fail(attempt, "failed")
            return None
        if res.get("pending"):
            return attempt.interval
        self._browser_fail(attempt, "failed")
        return None

    def _reset_sync_state(self) -> None:
        """Forgets what was exchanged with an account and the answers given for it."""
        with self.db._lock:
            conn = self.db._connect()
            try:
                conn.execute("DELETE FROM kaona_sync_state")
                conn.execute(
                    "DELETE FROM kaona_id WHERE key IN "
                    "('cursor', 'read_again', 'keys_seen', 'keys_hash', 'keys_at', 'meetings_notes', "
                    "'meetings_notes_started')"
                )
                conn.executemany("DELETE FROM settings WHERE key=?", [(k,) for k in ACCOUNT_SWITCHES])
                conn.commit()
            finally:
                conn.close()

    # ---------------------------------------------------------------- local items

    def _rows(self, sql: str, args: Tuple = ()) -> List[Dict[str, Any]]:
        with self.db._lock:
            conn = self.db._connect()
            try:
                return [dict(r) for r in conn.execute(sql, args).fetchall()]
            finally:
                conn.close()

    def _local_items(self, kinds: Optional[FrozenSet[str]] = None) -> Dict[Tuple[str, str], Dict[str, Any]]:
        """What this computer holds of the kinds it may exchange (all of _open_kinds by default), without what was
        set aside for another account."""
        if kinds is None:
            kinds = self._open_kinds()

        def shared(kind: str) -> str:
            return f"{SET_ASIDE_TABLES[kind]} WHERE id NOT IN (SELECT id FROM kaona_local_only WHERE kind='{kind}')"

        out: Dict[Tuple[str, str], Dict[str, Any]] = {}
        for r in self._rows(f"SELECT {', '.join(DICT_COLS)} FROM dictionary"):
            out[("dictionary", _key_id(r["word"]))] = r
        for r in self._rows(f"SELECT {', '.join(SNIPPET_COLS)} FROM snippets"):
            out[("snippet", _key_id(r["trigger_phrase"]))] = r
        for r in self._rows(f"SELECT {', '.join(STYLE_COLS)} FROM style_profiles"):
            out[("style", _key_id(r["id"]))] = r
        if "note" in kinds:
            for r in self._rows(f"SELECT {', '.join(NOTE_COLS)} FROM {shared('note')}"):
                out[("note", _key_id(r["id"]))] = r
        if "history" in kinds:
            for r in self._rows(
                f"SELECT {', '.join(HISTORY_COLS)} FROM {shared('history')} ORDER BY timestamp_ms DESC LIMIT {HISTORY_LIMIT}"
            ):
                out[("history", _key_id(r["id"]))] = r
        if "conference" in kinds:
            for r in self._rows(f"SELECT {', '.join(CONFERENCE_COLS)} FROM {shared('conference')}"):
                out[("conference", _key_id(r["id"]))] = r
        for r in self._rows("SELECT key, value FROM settings"):
            if r["key"] in SHARED_SETTINGS:
                try:
                    value = json.loads(r["value"])
                except Exception:
                    value = r["value"]
                out[("setting", _key_id(r["key"]))] = {"key": r["key"], "value": value}

        return out

    def _apply(
        self, kind: str, data: Optional[Dict[str, Any]], deleted: bool, old: Optional[Dict[str, Any]]
    ) -> Optional[bool]:
        """Writes one item from the account into the local database. False when an answer given since the round
        began no longer allows this kind: nothing is written."""
        if kind in MEETINGS_NOTES_KINDS and not self._meetings_notes_agreed():
            return False
        with self.db._lock:
            conn = self.db._connect()
            try:
                now_iso = datetime.now(timezone.utc).isoformat()
                if kind == "dictionary":
                    word = (data or old or {}).get("word")
                    if not word:
                        return
                    if deleted:
                        conn.execute("DELETE FROM dictionary WHERE word=? COLLATE NOCASE", (word,))
                    else:
                        d = data or {}
                        cur = conn.execute(
                            "SELECT id, category, source, is_active FROM dictionary WHERE word=? COLLATE NOCASE",
                            (word,),
                        ).fetchone()
                        repl = d.get("replacement") if d.get("replacement") is not None else word
                        cat = d.get("category") or (cur["category"] if cur else None) or "personal"
                        src = d.get("source") or (cur["source"] if cur else None) or "ios"
                        active = (
                            int(bool(d.get("is_active")))
                            if d.get("is_active") is not None
                            else (int(cur["is_active"]) if cur and cur["is_active"] is not None else 1)
                        )
                        vals = [word, repl, cat, src, active]
                        if cur:
                            conn.execute(
                                "UPDATE dictionary SET word=?, replacement=?, category=?, source=?, is_active=? WHERE id=?",
                                (*vals, cur["id"]),
                            )
                        else:
                            conn.execute(
                                "INSERT INTO dictionary (id, word, replacement, category, source, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                                (str(uuid.uuid4()), *vals, now_iso),
                            )
                elif kind == "snippet":
                    trig = (data or old or {}).get("trigger_phrase")
                    if not trig:
                        return
                    if deleted:
                        conn.execute("DELETE FROM snippets WHERE trigger_phrase=? COLLATE NOCASE", (trig,))
                    else:
                        d = data or {}
                        cur = conn.execute(
                            "SELECT id, category, is_active FROM snippets WHERE trigger_phrase=? COLLATE NOCASE",
                            (trig,),
                        ).fetchone()
                        exp = d.get("expansion") if d.get("expansion") is not None else ""
                        cat = d.get("category") or (cur["category"] if cur else None) or "general"
                        active = (
                            int(bool(d.get("is_active")))
                            if d.get("is_active") is not None
                            else (int(cur["is_active"]) if cur and cur["is_active"] is not None else 1)
                        )
                        vals = [trig, exp, cat, active]
                        if cur:
                            conn.execute(
                                "UPDATE snippets SET trigger_phrase=?, expansion=?, category=?, is_active=? WHERE id=?",
                                (*vals, cur["id"]),
                            )
                        else:
                            conn.execute(
                                "INSERT INTO snippets (id, trigger_phrase, expansion, category, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                                (str(uuid.uuid4()), *vals, now_iso),
                            )
                elif kind == "style":
                    sid = (data or old or {}).get("id")
                    if not sid:
                        return
                    if deleted:
                        conn.execute("DELETE FROM style_profiles WHERE id=? AND COALESCE(is_builtin, 0) = 0", (sid,))
                    else:
                        d = data or {}
                        cur = conn.execute(
                            "SELECT language, is_builtin FROM style_profiles WHERE id=?",
                            (sid,),
                        ).fetchone()
                        default_builtin = 1 if str(sid) in ("code", "chat", "email", "creative", "default") else 0
                        lang_val = d.get("language") or (cur["language"] if cur else None) or "default"
                        builtin_val = (
                            int(bool(d.get("is_builtin")))
                            if d.get("is_builtin") is not None
                            else (int(cur["is_builtin"]) if cur and cur["is_builtin"] is not None else default_builtin)
                        )
                        auto_lists = 1 if d.get("auto_format_lists", 1) else 0
                        preserve_tech = 1 if d.get("preserve_technical_terms", 1) else 0
                        conn.execute(
                            "INSERT OR REPLACE INTO style_profiles (id, name, description, app_patterns, tone_prompt, auto_format_lists, preserve_technical_terms, language, is_builtin, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                            (
                                sid,
                                d.get("name") or sid,
                                d.get("description") or "",
                                d.get("app_patterns") or "",
                                d.get("tone_prompt") or "",
                                auto_lists,
                                preserve_tech,
                                lang_val,
                                builtin_val,
                                now_iso,
                            ),
                        )
                elif kind == "note":
                    nid = (data or old or {}).get("id")
                    if not nid:
                        return
                    if deleted:
                        conn.execute("DELETE FROM notes WHERE id=?", (nid,))
                    else:
                        conn.execute(
                            "INSERT OR REPLACE INTO notes (id, title, content, created_at, updated_at, timestamp_ms) VALUES (?, ?, ?, ?, ?, ?)",
                            tuple(data.get(c) for c in NOTE_COLS),
                        )
                elif kind == "history":
                    if not self._is_opted_in("kaona_id_sync_history"):
                        return False
                    hid = (data or old or {}).get("id")
                    if not hid:
                        return
                    if deleted:
                        conn.execute("DELETE FROM history WHERE id=?", (hid,))
                    else:
                        cols = [c for c in HISTORY_COLS if data.get(c) is not None]
                        conn.execute(
                            f"INSERT OR REPLACE INTO history ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})",
                            tuple(data.get(c) for c in cols),
                        )
                elif kind == "conference":
                    cid = (data or old or {}).get("id")
                    if not cid:
                        return
                    if deleted:
                        conn.execute("DELETE FROM conferences WHERE id=?", (cid,))
                    else:
                        # Keep this computer's audio path and voice measurements if it recorded the conference.
                        cur = conn.execute("SELECT audio_path, segments_json FROM conferences WHERE id=?", (cid,)).fetchone()
                        data = _without_voice(data)
                        if cur and data.get("segments_json") is not None:
                            data["segments_json"] = _with_local_voice(data["segments_json"], cur["segments_json"])
                        cols = [c for c in CONFERENCE_COLS if data.get(c) is not None]
                        vals = [data.get(c) for c in cols]
                        if cur and cur["audio_path"]:
                            cols.append("audio_path")
                            vals.append(cur["audio_path"])
                        conn.execute(
                            f"INSERT OR REPLACE INTO conferences ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})",
                            vals,
                        )
                elif kind == "setting":
                    key = (data or old or {}).get("key")
                    if key not in SHARED_SETTINGS:
                        return
                    if deleted:
                        conn.execute("DELETE FROM settings WHERE key=?", (key,))
                    else:
                        conn.execute(
                            "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                            (key, json.dumps(data.get("value"), ensure_ascii=False)),
                        )
                    self._settings_changed = True
                conn.commit()
            finally:
                conn.close()

    # ---------------------------------------------------------------- sync

    def wake(self) -> None:
        self._wake.set()

    def sync_now(self, manual: bool = False) -> Dict[str, Any]:
        """manual: asked from the settings (button), so additions refused for a full account go again."""
        with self._sync_lock:
            token = self._token_to_sync()
            try:
                if manual or self._me_checked_at is None or time.monotonic() - self._me_checked_at > ME_REFRESH_SEC:
                    try:
                        self._refresh_me(token)
                    except Exception:
                        # A blip or an older server: the sync goes on. A 401 has already signed out (_http).
                        self._me_checked_at = time.monotonic()
                        token = self._get("token")
                        if not token:
                            raise RuntimeError("Session Compte Kaolu expirée : reconnecte-toi.")
                counts = self._sync_items(token, retry_blocked=manual)
                counts["keys"] = self._sync_keys(token)
                if self._settings_changed and self.on_settings_changed:
                    self._settings_changed = False
                    try:
                        self.on_settings_changed()
                    except Exception:
                        pass
                self.last_counts = counts
                self.last_sync_at = time.time()
                self.last_error = None
            except Exception as e:
                self.last_error = str(e)
                raise
        return self.status()

    def _token_to_sync(self) -> str:
        if self._is_strict_local_only():
            raise RuntimeError("Mode 100 % Local Strict actif : synchronisation cloud du Compte Kaolu en pause.")
        # In this order: the account is written before its token.
        token = self._get("token")
        if not token:
            raise RuntimeError("Pas connecté à ton Compte Kaolu")
        if self._account_changed():
            raise RuntimeError("Un autre compte est connecté : dis d'abord ce que deviennent les données de cet ordinateur.")
        return token

    def send_keys(self, names: List[str]) -> Dict[str, Any]:
        """The button of the settings: the keys the person saw listed as only on this computer go to the account.
        Valid for this round, never kept."""
        with self._sync_lock:
            token = self._token_to_sync()
            self._sync_keys(token, frozenset(names))
        return self.status()

    def _state(self) -> Dict[Tuple[str, str], Dict[str, Any]]:
        return {(r["kind"], r["id"]): r for r in self._rows("SELECT kind, id, hash, at, deleted FROM kaona_sync_state")}

    def _save_state(self, rows: List[Tuple[str, str, str, int, int]]) -> None:
        if not rows:
            return
        with self.db._lock:
            conn = self.db._connect()
            try:
                conn.executemany(
                    "INSERT OR REPLACE INTO kaona_sync_state (kind, id, hash, at, deleted) VALUES (?, ?, ?, ?, ?)",
                    rows,
                )
                conn.commit()
            finally:
                conn.close()

    def _start_round(self) -> FrozenSet[str]:
        """The kinds of this round, read once so that an answer given meanwhile cannot make items look deleted.
        On the first round after a yes, the account is read again from the start (the rounds before went past its
        meetings and notes), and those no longer held here are forgotten: they are not deletions to send."""
        with self._lock:
            kinds = self._open_kinds()
            if not MEETINGS_NOTES_KINDS <= kinds or self._get("meetings_notes_started") == "1":
                return kinds
            local = self._local_items(MEETINGS_NOTES_KINDS)
            gone = [
                k for k, seen in self._state().items()
                if k[0] in MEETINGS_NOTES_KINDS and (seen["deleted"] or k not in local)
            ]
            with self.db._lock:
                conn = self.db._connect()
                try:
                    conn.executemany("DELETE FROM kaona_sync_state WHERE kind=? AND id=?", gone)
                    conn.execute("DELETE FROM kaona_id WHERE key='cursor'")
                    conn.execute("INSERT OR REPLACE INTO kaona_id (key, value) VALUES ('meetings_notes_started', '1')")
                    conn.commit()
                finally:
                    conn.close()
            return kinds

    def _newer_here(self, row: Optional[Dict[str, Any]], seen: Optional[Dict[str, Any]], it: Dict[str, Any]) -> bool:
        """A meeting or a note changed here after the account's copy, and not sent yet. The account's copy was
        changed at its own date, which is before it was sent (`at`); without a readable one, `at` counts."""
        if it["kind"] not in MEETINGS_NOTES_KINDS or row is None or (seen and seen["hash"] == _hash(row)):
            return False
        sent = int(it["at"])
        changed = 0 if it.get("deleted") else _iso_ms((it.get("data") or {}).get("updated_at"))
        return _iso_ms(row.get("updated_at")) > min(changed or sent, sent)

    def _other_versions(
        self, token: str, kinds: FrozenSet[str], state: Dict[Tuple[str, str], Dict[str, Any]]
    ) -> Dict[Tuple[str, str], int]:
        """The whole account read again: the date of each item it holds in another version than the last one sent
        or received here."""
        found: Dict[Tuple[str, str], int] = {}
        since = 0
        while True:
            page = self._http("GET", f"/v1/me/speech?since={since}", token=token)
            for it in page.get("items", []):
                k = (it["kind"], it["id"])
                if k[0] in kinds and k in state and not _already_seen(state[k], it):
                    found[k] = int(it["at"])
            since = int(page.get("now") or since)
            if not page.get("more"):
                return found

    def _sync_items(self, token: str, retry_blocked: bool = True) -> Dict[str, int]:
        pulled = pushed = 0
        kinds = self._start_round()
        state = self._state()
        # The account did not take everything at the last send. Read before the changes since our cursor, so
        # that what is new there is told apart from a version this computer already had.
        others = self._other_versions(token, kinds, state) if self._get("read_again") else {}

        # 1. Pull: the account's changes since our cursor.
        cursor = int(self._get("cursor") or 0)
        applied: Dict[Tuple[str, str], Tuple[int, bool]] = {}
        kept: Dict[Tuple[str, str], int] = {}
        dated: Dict[Tuple[str, str], int] = {}
        answer_changed = False
        new_state = []
        while True:
            page = self._http("GET", f"/v1/me/speech?since={cursor}", token=token)
            # No meeting is being changed by hand between its reading here and its replacement.
            with self.meetings_lock:
                # Read after the wait: what was changed here meanwhile counts.
                local = self._local_items(kinds) if page.get("items") else {}
                received: Dict[Tuple[str, str], Tuple[int, bool]] = {}
                for it in page.get("items", []):
                    k = (it["kind"], it["id"])
                    others.pop(k, None)
                    if k[0] not in kinds:
                        continue
                    seen = state.get(k)
                    if seen and _already_seen(seen, it):
                        dated[k] = int(it["at"])
                        continue
                    if self._newer_here(local.get(k), seen, it):
                        kept[k] = int(it["at"])
                        continue
                    deleted = bool(it.get("deleted"))
                    if self._apply(it["kind"], it.get("data"), deleted, local.get(k)) is False:
                        answer_changed = True
                        break
                    received[k] = (int(it["at"]), deleted)
                    pulled += 1
                # Remember what was applied as it reads back here (SQLite types, defaults), so an
                # item that comes back slightly different is not taken for a change made here.
                local = self._local_items(kinds) if received else {}
                for k, (at, deleted) in received.items():
                    if not deleted and k not in local:
                        # Received but not applied here (a kind this version does not keep):
                        # never record it as deleted, or it would be skipped for good.
                        continue
                    h = "" if deleted else _hash(local[k])
                    new_state.append((k[0], k[1], h, at, 1 if deleted else 0))
                    state[k] = {"hash": h, "at": at, "deleted": 1 if deleted else 0}
            applied.update(received)
            if answer_changed:
                break
            cursor = int(page.get("now") or cursor)
            if not page.get("more"):
                break

        # A version this computer had read before the change the account did not take: the change is sent again,
        # dated after it.
        kept.update(others)
        # The account's own date of what this computer already has, and of what a change made here replaces.
        for k, at in dated.items():
            if k not in applied and k not in kept and state[k]["at"] != at:
                state[k] = {**state[k], "at": at}
                new_state.append((k[0], k[1], state[k]["hash"], at, state[k]["deleted"]))
        for k, at in kept.items():
            if k not in applied:
                state[k] = {"hash": "", "at": at, "deleted": 0}
                new_state.append((k[0], k[1], "", at, 0))
        self._save_state(new_state)
        self._set(cursor=str(cursor), read_again=None)
        if answer_changed:
            # The rest of this page is not written: the next round reads it again, with the new answer.
            self.wake()
            return {"pulled": pulled, "pushed": 0}

        # 2. Push: what changed here since the last sync.
        local = self._local_items(kinds)
        now_ms = int(time.time() * 1000)

        def after(seen: Optional[Dict[str, Any]]) -> int:
            """The account keeps the latest date: after the last version seen, whatever the clocks say."""
            return max(now_ms, int(seen["at"]) + 1) if seen else now_ms

        adds, dels, new_state = [], [], []
        for (kind, iid), data in local.items():
            h = _hash(data)
            seen = state.get((kind, iid))
            if seen and not seen["deleted"] and seen["hash"] == h:
                continue
            at = after(seen)
            adds.append({
                "kind": kind, "id": iid, "data": _without_voice(data) if kind == "conference" else data, "at": at,
            })
            new_state.append((kind, iid, h, at, 0))
        # Un type que ce poste n'échange pas est absent de `local` : ce n'est pas une suppression. Sans ce
        # contrôle, les autres appareils effaceraient ce que le compte garde.
        for (kind, iid), seen in state.items():
            if kind not in kinds:
                continue
            if not seen["deleted"] and (kind, iid) not in local:
                # History beyond the last HISTORY_LIMIT entries is not a deletion.
                if kind == "history" and self._rows("SELECT 1 FROM history LIMIT 1") and len(
                    [k for k in local if k[0] == "history"]
                ) >= HISTORY_LIMIT:
                    continue
                at = after(seen)
                dels.append({"kind": kind, "id": iid, "deleted": True, "at": at})
                new_state.append((kind, iid, "", at, 1))
        # Batches of at most 500 items and about 3 MB; an item over the account's limit
        # (256 KB, a whole conference) stays on this computer instead of blocking the rest.
        sent_ids: set = set()
        read_again: set = set()

        def put(batch: List[Dict[str, Any]]) -> None:
            # Une réponse peut changer pendant la synchro : relue à chaque envoi.
            open_now = self._open_kinds()
            batch = [b for b in batch if b["kind"] in open_now]
            if batch:
                res = self._http("PUT", "/v1/me/speech", {"items": batch}, token)
                ids = {(b["kind"], b["id"]) for b in batch}
                sent_ids.update(ids)
                # Another device wrote in between: what the account kept is read at the next round.
                if int((res or {}).get("accepted", len(batch))) < len(batch):
                    read_again.update(ids)

        def send(items: List[Dict[str, Any]]) -> None:
            batch, size = [], 0
            for item in items:
                n = len(json.dumps(item.get("data"), ensure_ascii=False).encode("utf-8"))
                if n > MAX_ITEM_BYTES:
                    continue
                if batch and (len(batch) >= 500 or size + n > MAX_BATCH_BYTES):
                    put(batch)
                    batch, size = [], 0
                batch.append(item)
                size += n
            if batch:
                put(batch)

        # Un envoi est gardé en entier ou pas du tout, et un compte plein refuse (413) tout
        # envoi qui le fait grossir. Les suppressions partent donc seules et d'abord : elles passent
        # toujours et font de la place. Ce qui est parti est noté même si un envoi suivant échoue.
        # Après un 413, on retient l'empreinte de ce qui reste à envoyer (sans `at`, qui change à chaque
        # passage). La synchro automatique ne renvoie rien tant qu'elle ne change pas, sauf si une
        # suppression reçue d'un autre appareil a pu faire de la place. Une suppression peut elle aussi
        # recevoir 413 (élément que le compte n'a jamais reçu) : même traitement.
        def pending_key(skip: set) -> str:
            return _hash(sorted([s[0], s[1], s[2], s[4]] for s in new_state if (s[0], s[1]) not in skip))

        pulled_deletion = any(deleted for _, deleted in applied.values())
        try:
            if not new_state:
                self.account_full = self._blocked_push = None
            elif retry_blocked or pulled_deletion or pending_key(set()) != self._blocked_push:
                try:
                    send(dels)
                    send(adds)
                    self.account_full = self._blocked_push = None
                except SpeechAccountFull as e:
                    self.account_full = str(e)
                    self._blocked_push = pending_key(sent_ids)
        finally:
            self._save_state([
                (s[0], s[1], s[2], s[3] - ((s[0], s[1]) in read_again), s[4])
                for s in new_state if (s[0], s[1]) in sent_ids
            ])
            if read_again:
                self._set(read_again="1")
                self.wake()
        pushed = len(sent_ids)
        return {"pulled": pulled, "pushed": pushed}

    def _send_vault(
        self, token: str, seen: Dict[str, Any], keys: Dict[str, str], at: int, names: Iterable[str],
        noted_at: Optional[int] = None,
    ) -> Optional[Dict[str, Any]]:
        """Replaces the account's vault and gives the answer. The keys that leave (names) are noted first: the
        answer may not come. noted_at: the date noted with them, when it is not the one sent. None, and nothing
        sent, when the switch was turned off."""
        earlier = (seen.get("sent") or {}).get("keys") or {}
        sent = {**earlier, **{k: _hash(keys[k]) for k in names if k in keys}}
        self._set(keys_seen=json.dumps({**seen, "sent": {"at": at if noted_at is None else noted_at, "keys": sent}}))
        if not self._is_opted_in("kaona_id_sync_keys"):
            self._set(keys_seen=json.dumps(seen))
            return None
        return self._http("PUT", "/v1/me/speech/keys", {"keys": keys, "at": at}, token) or {}

    def _read_vault(self, token: str, seen: Dict[str, Any], asked: FrozenSet[str]) -> Optional[Dict[str, Any]]:
        """The account's vault. One that no longer opens is replaced by the keys the person asked to send, and the
        others wait for another click; without any, None, and all the keys of this computer are listed."""
        try:
            remote = self._http("GET", "/v1/me/speech/keys", token=token)
        except AccountRefusal as e:
            if e.status != 500 or VAULT_UNREADABLE not in str(e):
                raise
            local = self.db.read_api_keys()
            here = {k: v for k, v in local[0].items() if v} if local else {}
            self.keys_only_here, self.keys_vault_unreadable = sorted(here), True
            keys = {k: v for k, v in here.items() if k in asked}
            for name in (here.keys() - keys.keys()) if keys else ():
                seen["here"][name] = _hash(here[name])
                (seen.get("sent") or {}).get("keys", {}).pop(name, None)
            at = int(time.time() * 1000) + VAULT_DATE_AHEAD_MS
            # kaona-api gives this send a date of its own: noted as 0, so that any vault read later comes after it.
            remote = self._send_vault(token, seen, keys, at, keys, noted_at=0) if keys else None
            if remote is None:
                return None
        self.keys_vault_unreadable = False
        return remote or {}

    def _sync_keys(self, token: str, asked: FrozenSet[str] = frozenset()) -> int:
        """Reads the account's vault, puts it together with the keys of this computer, and sends the result if the
        account lacks something. When the vault or the keys of this computer cannot be read, the round stops there:
        nothing is sent, and what was seen stays noted."""
        if not self._is_opted_in("kaona_id_sync_keys"):
            return 0
        seen = {"here": {}, "account": {}, "joined": False, **_json_or(self._get("keys_seen"), {})}
        remote = self._read_vault(token, seen, asked)
        if remote is None:
            return 0
        moved: set = set()
        for _ in range(KEYS_TRIES):
            held = remote.get("keys") or {}
            # Read after the wait: what was changed here meanwhile counts, the switch as well as the keys.
            local = self.db.read_api_keys()
            if local is None or not self._is_opted_in("kaona_id_sync_keys"):
                return len(moved)
            stored, removed = local
            here = {k: v for k, v in stored.items() if v}
            account = {k: v.strip() for k, v in held.items() if k in stored and v.strip()}
            at = int(remote.get("at") or 0)
            sent = seen.pop("sent", None)
            for name, mark in sent["keys"].items() if sent else ():
                # The answer to that send never came. The key was received when the account holds it, or when it was
                # written since and holds something else than before the send: what it holds now is newer.
                now = _hash(account.get(name))
                if now == mark or (at > sent["at"] and now != seen["account"].get(name)):
                    seen["here"][name] = mark
            # What both sides already hold is seen, whatever happens to the send below.
            for name in here.keys() & account.keys():
                if here[name] == account[name]:
                    seen["here"][name] = seen["account"][name] = _hash(here[name])
            # An account that never had a vault receives every key.
            everything = frozenset(here) if not at and not seen["joined"] else frozenset()
            next_here, next_account = _merge_keys(here, account, seen, removed, asked | everything)
            taken = {k: v for k, v in next_here.items() if here.get(k) != v}
            if taken:
                if not self.db.receive_api_keys(taken):
                    return len(moved)
                moved.update(taken)
                # Noted at once: whatever happens to the send below, these are not keys typed here.
                for side in ("here", "account"):
                    seen[side].update({k: _hash(v) for k, v in taken.items()})
                self._set(keys_seen=json.dumps(seen))
            if next_account != account:
                # The vault is replaced as a whole: the names this version does not know go back as they are.
                keys = {**{k: v for k, v in held.items() if k not in stored}, **next_account}
                changed = {k for k in account.keys() | next_account.keys() if account.get(k) != next_account.get(k)}
                # Dated just after the vault read: refused if another device wrote since, and answered with its vault.
                answer = self._send_vault(token, seen, keys, at + 1, changed)
                if answer is None:
                    return len(moved)
                if (answer.get("keys") or {}) != keys:
                    self._set(keys_seen=json.dumps(seen))
                    remote = answer
                    continue
                moved.update(changed)
            self._set(keys_seen=json.dumps({
                "here": {k: _hash(v) for k, v in next_here.items()},
                "account": {k: _hash(v) for k, v in next_account.items()},
                "joined": True,
            }))
            self.keys_only_here = sorted(next_here.keys() - next_account.keys())
            return len(moved)
        return len(moved)

    def run_forever(self) -> None:
        first_wait = after_startup(ACCOUNT_SYNC_AFTER_SEC)
        while True:
            self._wake.wait(first_wait)
            first_wait = SYNC_EVERY_SEC
            self._wake.clear()
            if self._is_strict_local_only() or not self._get("token") or self._account_changed():
                continue
            try:
                self.sync_now()
            except Exception:
                pass


def install_kaona_id(app: Any, coordinator: Any) -> KaonaIdSync:
    """Adds the /api/kaona-id routes to the engine and starts the background sync."""
    from fastapi import HTTPException
    from pydantic import BaseModel

    sync = KaonaIdSync(coordinator.db)
    if hasattr(coordinator, "_meetings_lock"):
        sync.meetings_lock = coordinator._meetings_lock

    def _refresh_engine_settings() -> None:
        s = coordinator.db.get_settings()
        coordinator.hotkeys.update_config(s)
        if hasattr(coordinator, "_cached_show_pill_in_dictation"):
            coordinator._cached_show_pill_in_dictation = bool(s.get("show_pill_in_dictation", True))
        if hasattr(coordinator, "_cached_show_pill_outside_dictation"):
            coordinator._cached_show_pill_outside_dictation = bool(
                s.get("show_pill_outside_dictation", not bool(s.get("oled_auto_hide", True)))
            )

    sync.on_settings_changed = _refresh_engine_settings

    class EmailIn(BaseModel):
        email: str

    class CodeIn(BaseModel):
        email: str
        code: str

    class BrowserIn(BaseModel):
        locale: Optional[str] = None

    class MeetingsNotesIn(BaseModel):
        agree: bool

    class AccountDataIn(BaseModel):
        keep: bool

    class KeyNamesIn(BaseModel):
        names: List[str]

    def _guard(fn, *args):
        try:
            return fn(*args)
        except (RuntimeError, ValueError) as e:
            raise HTTPException(status_code=400, detail=str(e))
        except httpx.HTTPError:
            raise HTTPException(status_code=502, detail="Compte Kaolu injoignable : vérifie la connexion Internet.")

    @app.get("/api/kaona-id")
    async def api_kaona_id_status():
        return sync.status()

    @app.post("/api/kaona-id/send-code")
    async def api_kaona_id_send_code(body: EmailIn):
        import asyncio
        return await asyncio.to_thread(_guard, sync.send_code, body.email)

    @app.post("/api/kaona-id/verify")
    async def api_kaona_id_verify(body: CodeIn):
        import asyncio
        return await asyncio.to_thread(_guard, sync.verify, body.email, body.code)

    @app.post("/api/kaona-id/browser/start")
    async def api_kaona_id_browser_start(body: BrowserIn):
        import asyncio
        return await asyncio.to_thread(_guard, sync.browser_start, (body.locale or "")[:12])

    @app.post("/api/kaona-id/browser/cancel")
    async def api_kaona_id_browser_cancel():
        return sync.browser_cancel()

    @app.post("/api/kaona-id/meetings-notes")
    async def api_kaona_id_meetings_notes(body: MeetingsNotesIn):
        import asyncio
        return await asyncio.to_thread(_guard, sync.choose_meetings_notes, body.agree)

    @app.post("/api/kaona-id/account-data")
    async def api_kaona_id_account_data(body: AccountDataIn):
        import asyncio
        status = await asyncio.to_thread(_guard, sync.choose_account_data, body.keep)
        if not body.keep:
            # The windows read the words, snippets and styles again.
            coordinator.ws_manager.broadcast_threadsafe({"type": "vault_restored", "mode": "account"})
        return status

    @app.post("/api/kaona-id/keys")
    async def api_kaona_id_send_keys(body: KeyNamesIn):
        import asyncio
        return await asyncio.to_thread(_guard, sync.send_keys, body.names)

    @app.post("/api/kaona-id/sync")
    async def api_kaona_id_sync():
        import asyncio
        # The button always retries, even what a full account refused (its message says to relaunch).
        return await asyncio.to_thread(_guard, sync.sync_now, True)

    @app.post("/api/kaona-id/logout")
    async def api_kaona_id_logout():
        import asyncio
        return await asyncio.to_thread(_guard, sync.logout)

    # No sync.wake() here: an already signed-in session waits ACCOUNT_SYNC_AFTER_SEC (20 s) before its first request.
    threading.Thread(target=sync.run_forever, name="KaonaIdSync", daemon=True).start()
    return sync
