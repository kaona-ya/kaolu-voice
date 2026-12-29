#!/usr/bin/env node
// Static check of what the first launch of a new installation clears (KaonaSpeechApp/KaonaInstallMark.swift).
//
// It fails (exit 1) when one of these rules is no longer visible in the sources:
//   1. the app decides at the very start of its launch, before anything reads the keychain;
//   2. the mark never travels: class WhenPasscodeSetThisDeviceOnly, in a keychain service of its own;
//   3. nothing else than KaonaInstallMark clears the keychain, and only on the « clear » answer;
//   4. everything the phone's targets keep in the keychain is in the one service that is cleared;
//   5. something written there since the installation keeps everything, and a shared note is added to the list as it
//      is at that moment.
//
// The decision itself is run on a Mac by scripts/test-install-mark.sh.
// Usage: node apps/ios/scripts/check-install-mark.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const iosRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(iosRoot, rel), "utf8").replace(/\r\n/g, "\n");
const code = (text) => text.replace(/^\s*\/\/.*$/gm, "");
const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

const phone = {};
for (const dir of ["KaonaSpeechApp", "KaonaSpeechKeyboard", "KaonaSpeechShareExtension", "KaonaSpeechWidgets", "Shared"]) {
  for (const f of fs.readdirSync(path.join(iosRoot, dir))) if (f.endsWith(".swift")) phone[`${dir}/${f}`] = code(read(`${dir}/${f}`));
}
const MARK = "KaonaSpeechApp/KaonaInstallMark.swift";
const CONFIG = "Shared/KaonaSharedConfig.swift";
const mark = phone[MARK] ?? "";
const config = phone[CONFIG];

// 1. First thing of the launch.
const app = phone["KaonaSpeechApp/KaonaSpeechApp.swift"];
const main = app.slice(app.indexOf("@main"));
check(/^\s*init\(\) \{\s*KaonaInstallMark\.thisInstallation\?\.run\(\)\n/m.test(main), "the app's init does not start with KaonaInstallMark");
// SwiftUI's wrappers make their value later; a plain stored property would be made before init.
const stored = main.slice(0, main.search(/^ {4}(?:private )?func /m)).split("\n").filter((l) => /^ {4}(?:private |static )*(?:let|var) \w+[^{]*=/.test(l));
check(stored.length === 0, `made before the app's init: ${stored.map((l) => l.trim()).join("; ")}`);

// 2. The mark stays on this phone, out of what is cleared.
const service = mark.match(/kSecAttrService as String: "([^"]+)"/)?.[1] ?? "";
const cleared = config.match(/keychainService = "([^"]+)"/)?.[1] ?? "";
check(service !== "" && cleared !== "" && service !== cleared, "the mark needs a keychain service of its own");
check(/kSecAttrAccessible as String\] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly/.test(mark), "the mark is not kept WhenPasscodeSetThisDeviceOnly");
check((mark.match(/kSecAttrAccessible\w+/g) ?? []).every((x) => /^kSecAttrAccessible(WhenPasscodeSetThisDeviceOnly)?$/.test(x)), "the mark has a second class");

// 3. One caller, one answer.
const callers = Object.entries(phone).filter(([, text]) => /(?<!func )forgetPreviousInstallation/.test(text)).map(([f]) => f);
check(callers.join() === MARK, `forgetPreviousInstallation is used by ${callers.join(", ") || "nothing"}`);
check(/if action == \.clear \{ clear\(\) \}/.test(mark) && (mark.match(/\bclear\(\)/g) ?? []).length === 1, "clear() runs outside the « clear » answer");
check(/guard mark == \.present, !stamped else \{ return \.record \}/.test(mark), "without a mark, or with a stamp, something other than « keep » can come out");

// 4. One keychain service for the phone.
for (const [file, text] of Object.entries(phone)) {
  if (file === MARK || file === CONFIG) continue;
  check(!/SecItem(Add|Update|Delete|CopyMatching)/.test(text), `${file}: reaches the keychain without KaonaSharedConfig`);
}
check((config.match(/kSecAttrService as String: (?!keychainService)/g) ?? []).length === 0, "KaonaSharedConfig keeps something in another keychain service");

// 5. The share and the keyboard, used before the app.
check(/installedAt: \{ oldest\(\[URL\(fileURLWithPath: NSHomeDirectory\(\)\), documents\]\) \}/.test(mark) && /isWritten: KaonaSharedConfig\.isKeychainWritten\(since:\)/.test(mark), "what was written since the installation is not looked at");
check(/func isKeychainWritten[\s\S]{0,700}kSecAttrModificationDate as String\] as\? Date \?\? \.distantFuture\) >= date/.test(config), "an item of the keychain without a date does not count as recent");
check(/func appendNoteFromExtension\([^)]*\) \{\s*KaonaSyncRules\.add\(note, [\s\S]*?read: \{ savedNotes \}, write: \{ savedNotes = \$0 \}\)/.test(config), "a shared note is added to a list read earlier");
const daemon = Object.values(phone).find((text) => text.includes("func ingestExtensionAddedNotes()")) ?? "";
check(/KaonaSyncRules\.sendAdded\(\s*in: notes, announced: \{ KaonaSharedConfig\.extensionAddedNoteIds \},\s*(?:\/\/.*\s*)?keep: \{ KaonaSharedConfig\.savedNotes = KaonaSharedConfig\.savedNotes \}, send: sendAddedNotes,\s*write: \{ KaonaSharedConfig\.extensionAddedNoteIds = \$0 \}\s*\)/.test(daemon), "a shared note can be taken off before it is kept and sent");
check((Object.values(phone).join("\n").match(/extensionAddedNoteIds = /g) ?? []).length === 1 && (Object.values(phone).join("\n").match(/"kaona_ext_note_ids"/g) ?? []).length === 2, "the notes that wait for the app are changed in another place");

console.log("=== iOS: a new installation starts empty, everything else keeps its data ===");
if (failures.length) {
  console.error(`✗ ${failures.length} problem(s):`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log("✓ decided first, mark kept on this phone, one keychain service cleared");
