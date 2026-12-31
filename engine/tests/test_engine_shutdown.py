"""Stopping the engine saves the meeting being recorded, then leaves."""
import asyncio
import unittest
from unittest import mock

from engine import main


class EngineShutdownTest(unittest.TestCase):
    def _shutdown(self, meeting_id, being_saved=None):
        calls = []
        coordinator = mock.Mock()
        coordinator._active_conference_id = meeting_id
        coordinator._conference_end = being_saved
        coordinator.stop_conference.side_effect = lambda: calls.append("meeting saved")
        coordinator.shutdown.side_effect = lambda: calls.append("engine stopped")

        class _Now:
            def __init__(self, target, daemon=None):
                self.target = target

            def start(self):
                self.target()

        with mock.patch.object(main, "coordinator", coordinator), \
                mock.patch.object(main.threading, "Thread", _Now), \
                mock.patch.object(main.time, "sleep"), \
                mock.patch.object(main.engine_security, "remove_token_file"), \
                mock.patch.object(main.os, "_exit", side_effect=lambda code: calls.append(f"exit {code}")):
            return asyncio.run(main.api_engine_shutdown()), calls

    def test_meeting_is_saved_first(self):
        answer, calls = self._shutdown("conf_1")
        self.assertTrue(answer["saving_meeting"])
        self.assertEqual(calls, ["meeting saved", "engine stopped", "exit 0"])

    def test_a_meeting_already_ending_is_waited_for(self):
        answer, calls = self._shutdown(None, being_saved=("conf_1", mock.Mock()))
        self.assertTrue(answer["saving_meeting"])
        self.assertEqual(calls, ["meeting saved", "engine stopped", "exit 0"])

    def test_nothing_to_save(self):
        answer, calls = self._shutdown(None)
        self.assertFalse(answer["saving_meeting"])
        self.assertEqual(calls, ["engine stopped", "exit 0"])


if __name__ == "__main__":
    unittest.main()
