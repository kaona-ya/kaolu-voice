#!/usr/bin/env node
// Static check of the log that says why the app closed (KaonaSpeechApp/KaonaClosingLog.swift, KaonaClosingRule.swift).
//
// It fails (exit 1) when one of these rules is no longer visible in the sources:
//   1. private builds only: the App Store version holds nothing of it;
//   2. it reads of the app only what it was doing, its sound, its memory and the battery: nothing said, typed or shown;
//   3. it stays on the phone: nothing in it sends anything, and it is left out of the backups;
//   4. it is opened at launch before the app does anything else, and hears of each sign of life.
//
// test-closing-log.sh runs the rule itself on the Mac.
// Usage: node apps/ios/scripts/check-closing-log.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const iosRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(iosRoot, rel), "utf8").replace(/\r\n/g, "\n").replace(/^\s*\/\/.*$/gm, "");
const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
};

/** What the App Store version compiles of a source: both sides of any other condition count. */
function storeVersion(source) {
  const open = [];
  return source.split("\n").filter((line) => {
    const [, word, condition] = line.trim().match(/^#(if|elseif|else|endif)\b\s*(.*)$/) ?? [];
    if (!word) return open.every((block) => block.kept);
    if (word === "if") open.push({ kept: condition !== "!KAONA_APP_STORE", otherwise: condition !== "KAONA_APP_STORE" });
    else if (word === "endif") open.pop();
    else open.at(-1).kept = open.at(-1).otherwise;
    return false;
  }).join("\n");
}

// 1. Private builds only.
const LOG = "KaonaSpeechApp/KaonaClosingLog.swift";
const RULE = "KaonaSpeechApp/KaonaClosingRule.swift";
for (const file of [LOG, RULE]) check(storeVersion(read(file)).trim() === "", `${file}: a part of it goes into the App Store version`);
for (const dir of ["KaonaSpeechApp", "KaonaSpeechKeyboard", "KaonaSpeechShareExtension", "KaonaSpeechWidgets", "KaonaSpeechWatch", "Shared"]) {
  for (const name of fs.readdirSync(path.join(iosRoot, dir)).filter((f) => f.endsWith(".swift"))) {
    check(!/KaonaClosing|KaonaLifeRecord|MetricKit/.test(storeVersion(read(`${dir}/${name}`))), `${dir}/${name}: the App Store version uses the log`);
  }
}

// 2. Nothing said, typed or shown.
const log = read(LOG);
const watched = ["$state", "$isStandbyMicWarm", "$isSilentKeepAliveActive"];
const allowed = [...watched, "state", "soundNow", "keyboardSettings", "processMemoryMB", "batteryPercent"];
const taken = [...log.matchAll(/\bdaemon\??\.(\$?\w+)/g)].map((m) => m[1]);
check(taken.length > 0 && taken.every((name) => allowed.includes(name)), `it reads ${taken.filter((name) => !allowed.includes(name)).join(", ")} of the app`);
check([...log.matchAll(/\bsettings\.(\w+)/g)].every((m) => ["backgroundMicKeepWarmEnabled", "standbyTimeoutMinutes"].includes(m[1])), "it reads other settings than those of the microphone");
check(!/KaonaSharedConfig|KaonaIdClient|UserDefaults|FlowAudioDaemon\.shared|portName|exceptionReason|composedMessage|callStackTree/.test(log), "it reads more than it says");

// 3. On this phone.
check(!/URLSession|URLRequest|NWConnection|UIPasteboard|UIActivity/.test(log + read(RULE)), "it can send something");
check(/isExcludedFromBackup = true/.test(log), "it goes into the backups of the phone");

// 4. From the launch, at each sign of life.
const app = read("KaonaSpeechApp/KaonaSpeechApp.swift");
check(/KaonaInstallMark\.thisInstallation\?\.run\(\)\n\s*#if !KAONA_APP_STORE\n\s*KaonaClosingLog\.shared\.open\(\)\n/.test(app), "it is not opened right after the installation is known");
const daemon = read("KaonaSpeechApp/FlowAudioDaemon.swift");
const heart = daemon.slice(daemon.indexOf("func ensureHeartbeatTimerRunning()"), daemon.indexOf("public func startBackgroundFlowSession()"));
check(heart.includes("KaonaClosingLog.shared.beat()"), "it does not hear of the signs of life");
check(daemon.split("KaonaClosingLog.shared.follow(self)").length === 2, "it does not follow the app");
// The signs of life stop with the sound: without these, the last thing it knows is that the sound was on.
check(watched.every((name) => taken.includes(name)), "it does not hear of the sound being cut");

if (failures.length) {
  console.error(`check-closing-log: ${failures.length} problem(s)`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log("check-closing-log: OK");
