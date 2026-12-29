#!/usr/bin/env node
// The apps are called Kaolu …: no former name (Kaona Flow, Kaona Speech, Kao Speak…) comes back in the
// texts, and what must keep its former value (update signatures, store identifiers) keeps it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const FORMER =
  /Kaona[ -](?:Flow|Speech|Studio|OS|Frame|Darkroom|Create|Sample|Lens|Player|Music|Video|Files|PDF|Capture|Wheel|ID|Memory|Voice)(?![A-Za-z])|Kao[ -](?:Shared|Speak|Suite|Lab|Lens|Player|Files|Clip|Clipboard|Wheel|Account|Memory|ID|Voice)(?![A-Za-z])|KaoSpeak|kao-?speak|Compte Kao(?![a-z])|Kaolu[ -](?:Clip|Wheel)(?![A-Za-z])|Kao[ ]?Lu(?![a-z])/g;

// History, code of others, and binaries.
const SKIPPED = /^(CHANGELOG|docs\/release-notes\/|vendor\/|apps\/desktop\/package-lock\.json|apps\/desktop\/scripts\/check-app-names\.mjs)/;
// Where a former name is needed, and why.
const ALLOWED = {
  "apps/android/play/whatsnew/en-US.txt": "tells the change of name",
  "apps/android/play/whatsnew/fr-FR.txt": "tells the change of name",
  "apps/desktop/electron/app-paths.cjs": "folders and keyring name to migrate from",
  "apps/desktop/electron/legacy-migration.cjs": "folder of the clipboard items to bring back",
  "apps/desktop/tests/migration.test.mjs": "migration",
  "apps/desktop/scripts/check-updates.mjs": "update from the former name",
  "apps/desktop/electron/main.cjs": "bundle at the former name to rename",
  "apps/desktop/scripts/sign-notarize-macos.sh": "folder of the app in the update archive",
  "apps/desktop/tests/former-name.test.mjs": "bundle at the former name to rename",
  "apps/ios/KaonaSpeechWatch/KaonaSpeechWatchApp.swift": "notes stored by earlier versions",
  "apps/ios/Shared/KaonaSharedConfig.swift": "dictation: former name to current one",
  "apps/macos/build_full_app.sh": "app at the former name to close",
  "engine/app_paths.py": "folders and keyring name to migrate from",
  "installer/build_linux_release.sh": "former packages to replace",
  "installer/linux/install-update.py": "former packages to replace",
  "native/uipi-bridge/src/main.rs": "token of an app at a former name",
  "engine/main.py": "startup entries to remove",
  "engine/macos/run.py": "startup entry to remove",
  "engine/storage/db.py": "dictionary: former names to current ones",
  "engine/tests/test_app_paths.py": "migration",
  "engine/tests/test_kaolu_dictionary.py": "former names to current ones",
  "engine/tests/test_kaona_suite_names.py": "former names to current ones",
  "engine/win32/uipi_bridge.py": "former bridge to remove",
  "installer/kaolu-voice.nsi": "former install to replace",
};
// Values other programs, stores or servers know: a change breaks updates, links or accounts.
const KEPT = [
  ["engine/update_signature.py", "kaona-flow-update:v2"],
  ["engine/update_signature.py", "kaona-flow-update:v3"],
  ["apps/desktop/electron/update-signature.cjs", "kaona-flow-update:v3"],
  ["apps/desktop/package.json", '"identityName": "Kaonaya.KaonaFlow"'],
  ["apps/desktop/package.json", '"applicationId": "KaonaFlow"'],
  ["engine/sync/kaona_id.py", '"kaona-flow"'],
  ["installer/kaolu-voice.nsi", 'KAONA_LINK "kaonaspeech"'],
  ["apps/android/app/build.gradle.kts", 'applicationId = "fr.lucasmoreau.kaona.flow"'],
  ["apps/android/app/src/main/AndroidManifest.xml", "KaonaSpeechIMEService"],
  ["apps/ios/generate_xcodeproj.py", "fr.lucasmoreau.kaonaspeech"],
  ["apps/desktop/package.json", '"appId": "com.kaona.speech"'],
  ["apps/macos/build_full_app.sh", "fr.lucasmoreau.kaonaspeech.mac"],
];
// The same names on every platform: apps/desktop/electron/brand.json is the reference.
const BRAND = JSON.parse(fs.readFileSync(ROOT + "apps/desktop/electron/brand.json", "utf8"));
const SAME = [
  ["engine/brand.py", (k) => new RegExp(`^${{ brand: "BRAND", app: "APP_NAME", slug: "SLUG", folder: "FOLDER", suite: "SUITE_NAME", signIn: "SIGN_IN_NAME", account: "ACCOUNT_NAME", accountFr: "ACCOUNT_NAME_FR" }[k]} = "(.*)"$`, "m"), ["brand", "app", "slug", "folder", "suite", "signIn", "account", "accountFr"]],
  ["apps/ios/Shared/KaonaSharedConfig.swift", (k) => new RegExp(`static let ${k === "brand" ? "name" : k} = "(.*)"`), ["brand", "app", "suite", "signIn", "account", "accountFr"]],
  ["apps/android/app/src/main/java/fr/lucasmoreau/kaonaspeech/KaonaBrand.kt", (k) => new RegExp(`const val ${{ brand: "NAME", app: "APP", suite: "SUITE", signIn: "SIGN_IN", account: "ACCOUNT", accountFr: "ACCOUNT_FR" }[k]} = "(.*)"`), ["brand", "app", "suite", "signIn", "account", "accountFr"]],
  ["installer/kaolu-voice.nsi", () => /KAONA_LINK "(kaolu\w*)"/, ["scheme"]],
  ["installer/build_linux_release.sh", () => /x-scheme-handler\/(kaolu\w*);/, ["scheme"]],
  ["apps/ios/KaonaSpeechApp/Info.plist", () => /<string>(kaolu\w*)<\/string>/, ["scheme"]],
  ["apps/android/app/src/main/AndroidManifest.xml", () => /android:scheme="(kaolu\w*)"/, ["scheme"]],
  ["apps/desktop/package.json", () => /"productName": "(.*)"/, ["app"]],
  ["installer/kaolu-voice.nsi", () => /!define APP_NAME "(.*)"/, ["app"]],
];
// Every app of the suite is known, by its current name, wherever the names are listed for the dictation.
const LISTS = [
  "engine/brain/lexicon.py", "engine/brain/prompts.py", "engine/storage/db.py", "apps/ios/Shared/KaonaSharedConfig.swift",
  "apps/android/app/src/main/java/fr/lucasmoreau/kaonaspeech/KaonaSpeechEngine.kt",
];
// A new name made from the brand and a former word.
const MIXED = /Kaolu (?:Speech|Speak|Flow|Studio|OS|Frame|Darkroom|Create|Sample|Lens|Music|Video|PDF)(?![A-Za-z])/g;

const problems = [];
const used = new Set();
const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }).split("\0");
for (const file of files) {
  if (!file || SKIPPED.test(file) || !fs.existsSync(ROOT + file)) continue;
  const data = fs.readFileSync(ROOT + file);
  if (data.subarray(0, 8000).includes(0)) continue;
  data.toString("utf8").split("\n").forEach((line, i) => {
    for (const hit of line.match(MIXED) || []) problems.push(`${file}:${i + 1}: ${hit}`);
    const hits = line.match(FORMER);
    if (!hits) return;
    if (ALLOWED[file]) used.add(file);
    else problems.push(`${file}:${i + 1}: ${hits.join(", ")}`);
  });
}
for (const file of Object.keys(ALLOWED)) if (!used.has(file)) problems.push(`${file}: exception no longer needed`);
for (const [file, value] of KEPT)
  if (!fs.readFileSync(ROOT + file, "utf8").includes(value)) problems.push(`${file}: ${value} must not change`);
for (const [file, pattern, keys] of SAME) {
  const text = fs.readFileSync(ROOT + file, "utf8").replace(/\r/g, "");
  for (const key of keys) {
    const found = (text.match(pattern(key)) || [])[1];
    if (found !== BRAND[key]) problems.push(`${file}: "${found}" instead of "${BRAND[key]}" (brand.json, ${key})`);
  }
}
for (const file of LISTS) {
  const text = fs.readFileSync(ROOT + file, "utf8");
  for (const name of BRAND.apps) if (!text.includes(`"${name}"`)) problems.push(`${file}: "${name}" missing (brand.json, apps)`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} problem(s) with the names of the apps.`);
  process.exit(1);
}
console.log(`app names: ${files.length} files, no former name outside ${used.size} listed files, ${KEPT.length} fixed values kept`);
