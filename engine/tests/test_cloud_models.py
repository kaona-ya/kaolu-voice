"""Chaque service en ligne reçoit un modèle qui existe, dans une demande qu'il accepte."""

import re
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from engine.brain.cloud_models import CURRENT, chat_payload, cloud_model
from engine.brain.llm_polish import LLMPolishEngine
from engine.storage.db import DEFAULT_SETTINGS

ROOT = Path(__file__).resolve().parents[2]


class CloudModelTests(unittest.TestCase):
    def test_a_name_kept_from_an_older_version_is_replaced(self):
        for provider, old in (
            ("claude", "claude-3-5-haiku-latest"),
            ("openai", "gpt-4o-mini"),
            ("deepseek", "deepseek-chat"),
            ("xai", "grok-3-mini-fast"),
        ):
            with self.subTest(provider=provider):
                self.assertEqual(cloud_model(provider, old), CURRENT[provider])
                self.assertEqual(cloud_model(provider, ""), CURRENT[provider])
                self.assertEqual(cloud_model(provider, None), CURRENT[provider])
                self.assertEqual(cloud_model(provider, CURRENT[provider]), CURRENT[provider])
        self.assertEqual(cloud_model("claude", "claude-sonnet-5-6"), "claude-sonnet-5-6")

    def test_new_settings_name_no_model_that_can_be_retired(self):
        for key in ("deepseek_model", "claude_model", "openai_model"):
            self.assertEqual(DEFAULT_SETTINGS[key], "")

    def test_the_request_has_the_shape_the_service_accepts(self):
        claude = chat_payload("claude", CURRENT["claude"], "s", "u", 0.2, 50)
        self.assertNotIn("temperature", claude)
        self.assertEqual(claude["thinking"], {"type": "disabled"})
        self.assertNotIn("thinking", chat_payload("claude", "claude-sonnet-5-6", "s", "u", 0.2, 50))
        openai = chat_payload("openai", CURRENT["openai"], "s", "u", 0.2, 50)
        self.assertNotIn("temperature", openai)
        self.assertNotIn("max_tokens", openai)
        self.assertEqual((openai["max_completion_tokens"], openai["reasoning_effort"]), (50, "none"))
        self.assertEqual(chat_payload("deepseek", "m", "s", "u", 0.2, 50)["thinking"], {"type": "disabled"})
        self.assertNotIn("thinking", chat_payload("xai", "m", "s", "u", 0.2, 50))

    def test_a_dictation_sends_the_current_model_whatever_the_settings_kept(self):
        source = "Bonjour, je voudrais savoir si la réunion de demain est maintenue."
        chat = {"choices": [{"message": {"content": source}}]}
        for provider, key, answer in (
            ("deepseek", "DEEPSEEK_API_KEY", chat),
            ("openai", "OPENAI_API_KEY", chat),
            ("claude", "ANTHROPIC_API_KEY", {"content": [{"type": "text", "text": source}]}),
        ):
            with self.subTest(provider=provider):
                engine = LLMPolishEngine()
                resp = Mock(status_code=200, json=Mock(return_value=answer), raise_for_status=Mock())
                with patch.object(engine, "_client", Mock(post=Mock(return_value=resp))) as client:
                    out = engine.polish(source, None, [], [], {}, {},
                                        {"llm_provider": provider, "dictation_cleanup": "always",
                                         f"{provider}_model": {"deepseek": "deepseek-chat", "openai": "gpt-4o",
                                                               "claude": "claude-3-7-sonnet-latest"}[provider]},
                                        {key: "cle-inventee"})
                self.assertEqual(out[2:4], (provider, CURRENT[provider]))
                self.assertEqual(client.post.call_args.kwargs["json"]["model"], CURRENT[provider])

    def test_model_names_live_in_one_file(self):
        names = re.compile(r"grok-\d|gpt-\d|claude-\d|claude-(?:haiku|sonnet|opus)|deepseek-(?:chat|flash|reasoner)")
        for path in (ROOT / "engine").rglob("*.py"):
            if path.name == "cloud_models.py" or "tests" in path.parts or ".venv" in path.parts:
                continue
            self.assertIsNone(names.search(path.read_text(encoding="utf-8")), path)


if __name__ == "__main__":
    unittest.main()
