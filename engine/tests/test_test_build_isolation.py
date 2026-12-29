"""A test build beside the installed app: its own port, its own shortcuts, no shared announcement."""
import inspect
import unittest
from unittest import mock

from engine import security
from engine.brain.suite_bridge import KaonaSuiteBridgeManager
from engine.shared import hotkeys_core
from engine.shared.hotkeys_core import SHORTCUT_SETTING_KEYS, HotkeyManagerCore, shortcut_override, shortcuts_disabled


def _manager():
    noop = lambda: None  # noqa: E731
    return HotkeyManagerCore(noop, noop, noop, noop, noop, noop)


class EnginePortTests(unittest.TestCase):
    def test_port_follows_the_variable(self):
        self.assertEqual(security.engine_port({}), 18765)
        self.assertEqual(security.engine_port({"KAONA_PORT": "18800"}), 18800)
        for bad in ("80", "70000", "abc", "18800 1", "-5"):
            with self.subTest(bad=bad):
                self.assertEqual(security.engine_port({"KAONA_PORT": bad}), 18765)

    def test_pill_title_follows_the_port(self):
        self.assertEqual(security.pill_window_title(18765), "KaoluVoicePillOverlay")
        self.assertEqual(security.pill_window_title(18800), "KaoluVoicePillOverlay-18800")
        with open("engine/main.py", encoding="utf-8") as f:
            src = f.read()
        self.assertNotIn('FindWindowW(None, "KaoluVoicePillOverlay")', src)
        self.assertIn("PILL_WINDOW_TITLE = engine_security.pill_window_title()", src)

    def test_entry_points_use_it(self):
        from engine.linux import run as linux_run  # noqa: F401  (imports must stay valid)
        for path in ("engine/main.py", "engine/linux/run.py", "engine/macos/run.py"):
            with open(path, encoding="utf-8") as f:
                src = f.read()
            with self.subTest(path=path):
                self.assertNotIn('os.environ.get("KAONA_PORT", "18765")', src)
                self.assertIn("engine_port()", src)

    def test_only_the_default_port_announces_itself(self):
        with mock.patch.dict("os.environ", {"KAONA_PORT": "18800"}):
            test_bridge = KaonaSuiteBridgeManager()
        self.assertEqual(test_bridge.port, 18800)
        self.assertFalse(test_bridge.advertises_to_suite())
        with mock.patch.dict("os.environ", {}, clear=False):
            import os
            os.environ.pop("KAONA_PORT", None)
            self.assertTrue(KaonaSuiteBridgeManager().advertises_to_suite())


class ShortcutOverrideTests(unittest.TestCase):
    SAVED = {"shortcut_ptt": "RightCtrl", "shortcut_handsfree": "Ctrl+Win+Space",
             "shortcut_dismiss": "Shift+Escape", "shortcut_paste_last": "Shift+Alt+Z"}

    def watched(self, env):
        mgr = _manager()
        with mock.patch.dict("os.environ", env):
            if "KAONA_SHORTCUTS" not in env:
                import os
                os.environ.pop("KAONA_SHORTCUTS", None)
            mgr.update_config(dict(self.SAVED))
        return mgr

    def test_unset_keeps_saved_shortcuts(self):
        mgr = self.watched({})
        self.assertTrue(mgr.ptt_vks)
        self.assertTrue(mgr.dismiss_vks)
        self.assertIsNone(shortcut_override({}))

    def test_off_disables_everything(self):
        mgr = self.watched({"KAONA_SHORTCUTS": "off"})
        for name in ("ptt_vks", "ptt_alt_vks", "handsfree_vks", "command_vks", "selection_rewrite_vks",
                     "quick_rephrase_vks", "quick_rephrase_prev_vks", "vision_aware_vks", "context_basket_vks",
                     "conference_bookmark_vks", "paste_last_vks", "dismiss_vks"):
            with self.subTest(name=name):
                self.assertEqual(getattr(mgr, name), set())
        fired = []
        for attr in ("on_ptt_start", "on_ptt_stop", "on_handsfree_toggle", "on_paste_last", "on_dismiss"):
            setattr(mgr, attr, lambda a=attr: fired.append(a))
        for combo in ([hotkeys_core.VK_RCONTROL], [hotkeys_core.VK_LCONTROL, hotkeys_core.VK_LWIN],
                      [hotkeys_core.VK_LSHIFT, hotkeys_core.VK_ESCAPE]):
            for vk in combo:
                mgr._handle_key_event(vk, True, False)
            for vk in reversed(combo):
                mgr._handle_key_event(vk, False, True)
        self.assertEqual(fired, [])
        self.assertTrue(shortcuts_disabled({"KAONA_SHORTCUTS": "off"}))
        self.assertFalse(shortcuts_disabled({}))

    def test_json_replaces_and_disables_the_rest(self):
        env = {"KAONA_SHORTCUTS": '{"shortcut_ptt": "Ctrl+Alt+F10"}'}
        mgr = self.watched(env)
        saved = _manager()
        saved.update_config(dict(self.SAVED))
        self.assertTrue(mgr.ptt_vks)
        self.assertNotEqual(mgr.ptt_vks, saved.ptt_vks)
        self.assertEqual(mgr.handsfree_vks, set())
        self.assertEqual(mgr.paste_last_vks, set())
        self.assertEqual(mgr.dismiss_vks, set())
        self.assertFalse(shortcuts_disabled(env))
        self.assertEqual(set(shortcut_override(env)), set(SHORTCUT_SETTING_KEYS))

    def test_unreadable_value_fails_closed(self):
        for raw in ("{not json", "[1, 2]", '"RightCtrl"', "{}"):
            with self.subTest(raw=raw):
                self.assertTrue(shortcuts_disabled({"KAONA_SHORTCUTS": raw}))

    def test_hook_not_installed_when_disabled(self):
        with open("engine/main.py", encoding="utf-8") as f:
            src = f.read()
        start = src.index("if shortcuts_disabled():")
        self.assertLess(start, src.index("self.hotkeys.start()"))
        self.assertTrue(callable(hotkeys_core.shortcuts_disabled))


if __name__ == "__main__":
    unittest.main()
