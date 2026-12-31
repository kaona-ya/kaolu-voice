"""Windows installer hygiene, checked in the sources.

R1 no start with Windows by default, R2 nothing launched by a silent install and "Launch" unticked
on a first install, R3 no LAN traffic (Kaolu Clipboard hub, UDP 53318) until the user turns it on,
R4 no process-injection API in what ships.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


class InstallerHygieneTests(unittest.TestCase):
    def test_r1_no_autostart_by_default(self):
        nsi = read("installer/kaolu-voice.nsi")
        self.assertNotRegex(nsi, r"CurrentVersion\\Run")
        self.assertNotIn("$SMSTARTUP", nsi)
        self.assertRegex(read("engine/storage/db.py"), r'"open_at_login": False,')

    def test_app_shows_its_short_name_only(self):
        # Taskbar and Task Manager (file description), startup shortcut, macOS menu bar.
        self.assertIn('"FileDescription" "Kaolu Voice" `', read("installer/build_win_release.ps1"))
        self.assertIn('shortcut.Description = "Kaolu Voice"\n', read("engine/main.py"))
        self.assertIn('button.toolTip = "Kaolu Voice"\n', read("apps/macos/KaonaSpeechMac.swift"))

    def test_r2_launch_unticked_on_first_install(self):
        nsi = read("installer/kaolu-voice.nsi")
        finish = nsi.index("!insertmacro MUI_PAGE_FINISH")
        self.assertIn("!define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishShow", nsi[:finish])
        self.assertIn('ReadRegStr $IsUpdate HKCU "Software\\KaoluVoice" "InstallDir"', nsi)
        body = nsi[nsi.index("Function FinishShow"):]
        body = body[: body.index("FunctionEnd")]
        self.assertIn('StrCmp $IsUpdate ""', body)
        self.assertIn("SendMessage $mui.FinishPage.Run 0x00F1 0 0", body)
        # Nothing in the install section starts the app (a silent install shows no finish page).
        section = nsi[nsi.index('Section "Kaolu Voice"'):]
        section = section[: section.index("SectionEnd")]
        self.assertNotRegex(section, r"\bExec(Shell|Wait)?\b[^\n]*\$\{APP_EXE\}")

    def test_uninstaller_uses_no_plugin(self):
        # A plugin call (nsExec::, System::...) drops its DLL in %TEMP%.
        sources = read("installer/kaolu-voice.nsi") + "\n" + read("installer/kaona-i18n.nsh")
        code = "\n".join(line for line in sources.splitlines() if not line.lstrip().startswith(";"))
        self.assertNotRegex(code, r"\b\w+::\w+")
        # The elevated bridge task is still detected (through its task file) and then removed.
        section = code[code.index('Section "Uninstall"'):]
        section = section[: section.index("SectionEnd")]
        for task in ("KaoluVoiceUIPIBridge", "KaonaSpeechUIPIBridge"):
            self.assertIn(rf'FileOpen $0 "$WINDIR\Sysnative\Tasks\{task}" r', section)
            self.assertIn(f"/Delete /TN {task} /F", section)

    def test_former_program_folder_is_checked_before_it_is_removed(self):
        nsi = read("installer/kaolu-voice.nsi")
        find = nsi[nsi.index("!macro FIND_FORMER_DIR"):]
        find = find[: find.index("!macroend")]
        self.assertIn('StrCmp $0 "\\${FORMER_NAME}" 0 +2', find)
        self.assertIn('IfFileExists "$FormerDir\\${FORMER_EXE}"', find)
        section = nsi[nsi.index('Section "Kaolu Voice"'):]
        removal = section.index('RMDir /r "$FormerDir"')
        self.assertLess(section.index('File /r "${SOURCE_DIR}'), removal)
        self.assertLess(section.index('StrCmp $R5 "$FormerDir\\" former_removed'), removal)
        # The data folder of the former name is never removed.
        self.assertNotRegex(nsi, r'RMDir[^\n]*(FORMER_DATA|LOCALAPPDATA\\Kao)')

    def test_relative_jumps_never_cross_a_macro(self):
        # "+2" counts instructions, and a macro is several of them.
        lines = [l.strip() for l in read("installer/kaolu-voice.nsi").splitlines() if l.strip() and not l.strip().startswith(";")]
        for i, line in enumerate(lines):
            for n in re.findall(r"\+(\d)\b", line) if re.match(r"(StrCmp|IfFileExists|IfErrors|IntCmp)", line) else []:
                for crossed in lines[i + 1 : i + int(n)]:
                    self.assertNotRegex(crossed, r"^(\$\{|!)", line)

    def test_r3_lan_hub_off_until_enabled(self):
        hub = read("apps/desktop/electron/clipboard-hub.cjs")
        self.assertIn("lanHubEnabled: false,", hub)
        self.assertIn("lanHubEnabled: raw.lanHubEnabled === true,", hub)

    def test_r4_no_injection_api(self):
        pattern = re.compile(r"WriteProcessMemory|CreateRemoteThread|VirtualAllocEx|NtCreateThreadEx|QueueUserAPC")
        roots = ["engine", "native/uipi-bridge/src", "apps/desktop/electron", "installer"]
        hits = []
        for r in roots:
            for p in (ROOT / r).rglob("*"):
                if p.suffix not in {".py", ".rs", ".cjs", ".mjs", ".nsi", ".nsh", ".ps1"}:
                    continue
                if ".venv" in p.parts or "tests" in p.parts or "target" in p.parts:
                    continue
                if pattern.search(p.read_text(encoding="utf-8", errors="ignore")):
                    hits.append(str(p.relative_to(ROOT)))
        self.assertEqual(hits, [])


if __name__ == "__main__":
    unittest.main()
