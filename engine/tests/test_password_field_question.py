"""Each system says whether the text cursor is in a password field, and pastes a private text without keeping it."""
import importlib.resources
import sys
import time
import unittest
from types import SimpleNamespace
from unittest import mock

from engine.win32 import context as ctx
from engine.win32 import injector as inj

WORDS = "blue horse seven"
BUSY_PAGE = {"role": ctx.ROLE_SYSTEM_DOCUMENT, "state": ctx.STATE_SYSTEM_BUSY}


class Node:
    """An element as MSAA gives it. `focus`: None, 0 for the element itself, or the element below."""

    def __init__(self, focus=0, role=42, state=0):
        self.accFocus, self.role, self.state, self.named = focus, role, state, 0

    def accRole(self, _):
        return self.role

    def accState(self, _):
        return self.state

    def accName(self, _):
        self.named += 1


def ask(node):
    return ctx._focused_accessible_is_password(node, lambda child: child)


class BrowserPageTests(unittest.TestCase):
    def test_a_password_field_even_inside_frames(self):
        field = Node(state=ctx.STATE_SYSTEM_PROTECTED)
        self.assertIs(ask(Node(field)), True)
        self.assertIs(ask(Node(Node(Node(field)))), True)
        self.assertIs(ask(field), True)

    def test_another_field_or_none(self):
        for node in (Node(Node()), Node(None), Node(Node(role=ctx.ROLE_SYSTEM_DOCUMENT))):
            self.assertIs(ask(node), False)

    def test_a_page_not_described_yet_is_unknown_and_woken_up(self):
        page = Node(**BUSY_PAGE)
        self.assertIsNone(ask(Node(page)))
        self.assertEqual(page.named, 1)


@unittest.skipUnless(sys.platform == "win32", "Windows browsers")
class BrowserWakeTests(unittest.TestCase):
    PAGE, HIDDEN, OTHER = 21, 22, 23

    def windows(self):
        """A browser with a page on screen, a hidden one and another control."""
        user32 = mock.MagicMock()
        user32.EnumChildWindows.side_effect = lambda _, found, extra: [
            found(child, extra) for child in (self.OTHER, self.HIDDEN, self.PAGE)]
        user32.IsWindowVisible.side_effect = lambda child: child.value != self.HIDDEN

        def _class_name(child, buf, _):
            buf.value = "Intermediate" if child.value == self.OTHER else "Chrome_RenderWidgetHostHWND"

        user32.GetClassNameW.side_effect = _class_name
        return user32

    def test_the_page_on_screen_is_looked_into(self):
        uia = mock.MagicMock()
        with mock.patch.object(ctx, "user32", self.windows()), mock.patch.dict(sys.modules, {"uiautomation": uia}):
            ctx._wake_browser(7)
        uia.ControlFromHandle.assert_called_once_with(self.PAGE)
        uia.ControlFromHandle.return_value.GetFirstChildControl.assert_called_once_with()

    def test_only_a_browser_that_says_nothing_is_woken_up(self):
        com, oleacc = mock.MagicMock(), mock.MagicMock()
        for answer, calls in ((None, [mock.call(7)]), (True, []), (False, [])):
            with mock.patch.dict(sys.modules, {"comtypes": com, "comtypes.client": com.client}), \
                    mock.patch.object(ctx.ctypes, "POINTER", return_value=mock.MagicMock()), \
                    mock.patch.object(ctx.ctypes, "byref"), mock.patch.object(ctx.ctypes, "oledll", oleacc), \
                    mock.patch.object(ctx, "_focused_accessible_is_password", return_value=answer), \
                    mock.patch.object(ctx, "_wake_browser") as wake:
                self.assertIs(ctx._chromium_field_is_password(7), answer)
            self.assertEqual(wake.call_args_list, calls)


class WindowsQuestionTests(unittest.TestCase):
    def ask(self, exe, native=False, page=False, control=None, **kwargs):
        self.uia = mock.MagicMock()
        self.uia.GetFocusedControl.return_value = control
        with mock.patch.object(ctx, "_focused_control_hwnd", return_value=9), \
                mock.patch.object(ctx, "_is_win32_password_box", return_value=native), \
                mock.patch.object(ctx, "_chromium_field_is_password", return_value=page) as self.page, \
                mock.patch.dict(sys.modules, {"uiautomation": self.uia}):
            return ctx.focused_field_is_password({"hwnd": 7, "app_exe": exe}, **kwargs)

    def test_a_password_box_of_windows(self):
        self.assertIs(self.ask("Example.exe", native=True), True)

    def test_an_app_that_describes_itself(self):
        self.assertIs(self.ask("example.exe", control=SimpleNamespace(IsPassword=True)), True)
        self.assertIs(self.ask("example.exe", control=SimpleNamespace(IsPassword=False)), False)
        self.assertIs(self.ask("example.exe"), False)

    def test_a_browser_answers_through_its_window(self):
        for exe in ("chrome.exe", "MSEDGE.EXE", "brave.exe"):
            for answer in (True, False, None):
                self.assertIs(self.ask(exe, page=answer), answer)
            self.uia.GetFocusedControl.assert_not_called()

    def test_a_browser_is_left_alone_when_it_is_not_to_be_asked(self):
        self.assertIs(self.ask("chrome.exe", page=True, ask_browsers=False), False)
        self.page.assert_not_called()

    def test_editors_are_not_asked(self):
        self.assertIs(self.ask("code.exe", page=True, control=SimpleNamespace(IsPassword=True)), False)
        self.page.assert_not_called()
        self.uia.GetFocusedControl.assert_not_called()

    def test_it_never_raises(self):
        with mock.patch.object(ctx, "_focused_control_hwnd", side_effect=OSError), \
                mock.patch.dict(sys.modules, {"uiautomation": None, "comtypes": None}):
            self.assertIs(ctx.focused_field_is_password({"hwnd": 7, "app_exe": "example.exe"}), False)
            self.assertIsNone(ctx.focused_field_is_password({"hwnd": 7, "app_exe": "chrome.exe"}))
        self.assertIs(ctx.focused_field_is_password({"hwnd": 0}), False)

    @unittest.skipUnless(sys.platform == "win32", "Windows controls")
    def test_real_edit_boxes(self):
        import ctypes

        create = ctypes.windll.user32.CreateWindowExW
        create.restype = ctypes.c_void_p
        for style, expected in ((ctx.ES_PASSWORD, True), (0, False)):
            box = create(0, "EDIT", "", style, 0, 0, 10, 10, None, None, None, None)
            self.addCleanup(ctypes.windll.user32.DestroyWindow, ctypes.c_void_p(box))
            self.assertIs(ctx._is_win32_password_box(box), expected)


class WindowsPasteTests(unittest.TestCase):
    def paste(self, elevated=False, snapshot=(), **kwargs):
        self.clipboard, self.learn, self.blocked = [], mock.Mock(), mock.Mock()
        user32 = mock.MagicMock()
        user32.GetForegroundWindow.return_value = 7
        state = dict(inj._last_injection_state, hwnd=7, text="Before.", timestamp=time.perf_counter())
        with mock.patch.multiple(
            inj, user32=user32, snapshot_clipboard=lambda: snapshot, restore_clipboard=lambda snap: self.clipboard.append(snap),
            set_clipboard_unicode=lambda text: self.clipboard.append(text) or True, _release_held_modifiers=lambda: None,
            is_hwnd_elevated=lambda hwnd: elevated, is_current_process_elevated=lambda: False,
            paste_via_uipi_bridge=lambda *a, **k: False, _uipi_blocked_listener=self.blocked, _last_injection_state=state,
            _observe_post_dictation_corrections=self.learn, try_read_uia_selection_and_context=mock.Mock(return_value={}),
        ):
            out = inj.inject_text_at_cursor(WORDS, target_hwnd=7, on_auto_learn_suggestion=mock.Mock(), **kwargs)
            time.sleep(0 if elevated else 0.4)
            self.read = inj.try_read_uia_selection_and_context.called
        self.state = state
        return out

    def test_a_private_text_is_pasted_as_it_is_and_forgotten(self):
        self.assertEqual(self.paste(private=True), WORDS)
        self.assertEqual((self.state["text"], self.state["timestamp"]), ("", 0.0))
        self.assertEqual(self.clipboard, [WORDS, (), ""])
        self.learn.assert_not_called()
        self.assertFalse(self.read)

    def test_the_clipboard_gets_back_what_it_held(self):
        self.paste(private=True, snapshot=("earlier",))
        self.assertEqual(self.clipboard, [WORDS, ("earlier",)])

    def test_the_app_is_not_told_the_words_when_windows_refuses_the_paste(self):
        self.assertEqual(self.paste(private=True, elevated=True), "")
        self.blocked.assert_called_once_with(7, "")

    def test_the_clipboard_gets_back_what_it_held_when_windows_refuses_the_paste(self):
        self.paste(private=True, elevated=True, snapshot=("earlier",))
        self.assertEqual(self.clipboard, [WORDS, ("earlier",)])
        self.paste(private=True, elevated=True)
        self.assertEqual(self.clipboard[-1], "")

    def test_another_text_waits_in_the_clipboard_when_windows_refuses_the_paste(self):
        out = self.paste(elevated=True, snapshot=("earlier",))
        self.assertEqual(self.clipboard, [out])
        self.blocked.assert_called_once_with(7, out)

    def test_another_text_is_remembered_as_usual(self):
        self.paste()
        self.assertIn("horse", self.state["text"])
        self.learn.assert_called_once()


class MacTests(unittest.TestCase):
    """PyObjC is replaced by doubles."""

    def setUp(self):
        doubles = {name: mock.MagicMock() for name in ("AppKit", "ApplicationServices", "Foundation", "Quartz")}
        patcher = mock.patch.dict(sys.modules, doubles)
        patcher.start()
        self.addCleanup(patcher.stop)
        for name in ("ax", "keys", "platform"):
            sys.modules.pop(f"engine.macos.{name}", None)
        self.platform = importlib.import_module("engine.macos.platform")
        self.ax, self.keys, self.quartz = self.platform.ax, self.platform.keys, doubles["Quartz"]

    def ask(self, role="AXTextField", secure=False, owner=0, front=5):
        self.quartz.CGSessionCopyCurrentDictionary.return_value = {"kCGSSessionSecureInputPID": owner} if owner else {}
        with mock.patch.object(self.ax, "focused_element", return_value="field"), \
                mock.patch.object(self.ax, "_attr", side_effect=lambda el, name: role if name == "AXSubrole" else None), \
                mock.patch.object(self.ax, "secure_input_is_on", return_value=secure), \
                mock.patch.object(self.ax, "frontmost_app", return_value={"pid": front}):
            return self.platform.focused_field_is_password({"hwnd": front}, ask_browsers=False)

    def test_a_secure_field(self):
        self.assertIs(self.ask(role="AXSecureTextField"), True)
        self.assertIs(self.ask(), False)

    def test_the_secure_keyboard_input_of_the_app_in_front(self):
        self.assertIs(self.ask(secure=True, owner=5), True)
        self.assertIs(self.ask(secure=True), True, "macOS does not say which app")
        self.assertIs(self.ask(secure=True, owner=6), False, "another app holds it")

    def test_it_never_raises(self):
        with mock.patch.object(self.ax, "focused_field_is_password", side_effect=OSError):
            self.assertIs(self.platform.focused_field_is_password(), False)

    def test_a_private_text_is_pasted_as_it_is_and_forgotten(self):
        written = []
        with mock.patch.multiple(
            self.keys, create=True, snapshot_pasteboard=lambda: {}, restore_pasteboard=lambda snap, **k: None,
            clipboard_change_count=lambda: 3, set_clipboard=lambda text, private=False: written.append((text, private)) or True,
        ), mock.patch.object(self.platform, "_format_for_cursor", lambda text, *a, **k: "Changed."):
            self.assertEqual(self.platform.inject_text_at_cursor(WORDS, target_hwnd=5, private=True), WORDS)
            time.sleep(0.8)
        self.assertEqual(written, [(WORDS, True), ("", False)])
        self.assertEqual((self.platform._mac_last_injection["text"], self.platform._mac_last_injection["timestamp"]), ("", 0.0))


class LinuxTests(unittest.TestCase):
    def test_the_question_never_reaches_the_windows_code(self):
        source = (importlib.resources.files("engine") / "linux" / "run.py").read_text(encoding="utf-8")
        self.assertIn('"focused_field_is_password"', source)
        from engine.linux import platform

        self.assertIs(platform.focused_field_is_password({"hwnd": 7}, ask_browsers=True), False)

    def test_a_private_text_is_pasted_as_it_is_and_forgotten(self):
        from engine.linux import platform

        held = [""]
        with mock.patch.object(platform, "keys", mock.MagicMock()) as keys, \
                mock.patch.object(platform, "_format_for_cursor", lambda text, *a, **k: "Changed."):
            keys.set_clipboard.side_effect = lambda text, *a, **k: held.__setitem__(0, text) or True
            keys.get_clipboard.side_effect = lambda: held[0]
            self.assertEqual(platform.inject_text_at_cursor(WORDS, target_hwnd=7, private=True), WORDS)
            self.assertIn(WORDS, [c.args[0] for c in keys.set_clipboard.call_args_list])
            time.sleep(0.8)
        self.assertEqual(held, [""])
        self.assertEqual((platform._linux_last_injection["text"], platform._linux_last_injection["timestamp"]), ("", 0.0))


if __name__ == "__main__":
    unittest.main()
