"""A phone says when a dictation goes into a password field: the computer gives the words back and keeps nothing."""
import ast
import asyncio
import base64
import sys
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, List
from unittest import mock

import numpy as np

from engine import mobile_gateway as gwmod
from engine.tests.test_mobile_signing import _GatewayCase

MAIN = Path(gwmod.__file__).with_name("main.py")
WORDS = "blue horse seven"


def phone_handler(coordinator, folder):
    """The handler of engine/main.py (too heavy to import in a test), with this coordinator."""
    tree = ast.parse(MAIN.read_text(encoding="utf-8"))
    node = next(n for n in tree.body if getattr(n, "name", "") == "_handle_mobile_transcribe_payload")
    scope = {
        "Any": Any, "Dict": Dict, "List": List, "Path": Path, "asyncio": asyncio, "np": np, "time": time,
        "coordinator": coordinator, "TMP_MEDIA_DIR": folder,
        "load_audio_16k_any": lambda path: np.full(16000, 0.4, dtype=np.float32),
        "match_style_profile": lambda win, profiles: {"id": "default"},
        "analyze_terminal_intonation": lambda audio: {"intonation": "neutral"},
    }
    exec(compile(ast.Module([node], []), str(MAIN), "exec"), scope)
    return scope["_handle_mobile_transcribe_payload"]


class PrivateDictationTests(_GatewayCase):
    def setUp(self):
        super().setUp()
        self.db = mock.Mock()
        self.db.get_settings.return_value = {}
        self.db.get_api_keys.return_value = {"GEMINI_API_KEY": "example"}
        for name in ("list_dictionary", "list_snippets", "list_style_profiles"):
            getattr(self.db, name).return_value = []
        self.db.add_history_entry.return_value = {"id": "h1", "timestamp_ms": 1}
        self.coordinator = SimpleNamespace(
            db=self.db, llm=mock.Mock(), memory=mock.Mock(), ws_manager=mock.Mock(), studio_voice=mock.Mock(),
            whisper=mock.Mock(last_low_conf_words=[]),
        )
        self.coordinator.whisper.transcribe.return_value = (WORDS, 12)
        self.coordinator.llm.polish.return_value = ("Blue horse, seven.", 5, "gemini", "m", None)

    def dictate(self, **extra):
        payload = {"audio_wav_base64": base64.b64encode(b"RIFF").decode(), "app_name": "Bank", "entry_id": "e1", **extra}
        return asyncio.run(phone_handler(self.coordinator, self.tmp)(payload))

    def test_the_words_come_back_as_heard_and_nothing_is_kept(self):
        out = self.dictate(private=True)
        self.assertTrue(out["ok"])
        self.assertEqual({out["raw_text"], out["polished_text"], out["final_text"]}, {WORDS})
        self.db.add_history_entry.assert_not_called()
        self.coordinator.memory.upsert_single_item.assert_not_called()
        self.coordinator.ws_manager.broadcast_threadsafe.assert_not_called()
        self.assertEqual(list(self.tmp.glob("mob_*")), [], "the recording stays on the disk")

    def test_no_cloud_model_sees_them(self):
        self.dictate(private=True)
        self.coordinator.llm.polish.assert_not_called()

    def test_another_dictation_is_kept_as_usual(self):
        self.dictate(skip_llm_polish=True)
        self.db.add_history_entry.assert_called_once()

    def test_the_gateway_says_it_knows_the_mark_and_passes_it_on(self):
        gw, client = self.make_gateway(tls=False)
        seen = []

        async def handler(payload):
            seen.append(payload["private"])
            return {"ok": True}

        gw.coordinator.handle_mobile_transcribe_dict = handler
        ping = client.get("/api/mobile/ping", headers=self.signed_headers(gw.token, "GET", "/api/mobile/ping"))
        self.assertIs(ping.json().get("private_dictation"), True)
        for body in (b'{"raw_text": "x", "private": true}', b'{"raw_text": "x"}'):
            headers = self.signed_headers(gw.token, "POST", "/api/mobile/transcribe", body)
            client.post("/api/mobile/transcribe", content=body, headers={**headers, "Content-Type": "application/json"})
        self.assertEqual(seen, [True, False])


if __name__ == "__main__":
    unittest.main()
