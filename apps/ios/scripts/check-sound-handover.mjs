#!/usr/bin/env node
// Static check of the way the app goes from the microphone to the silent sound, and back (KaonaSpeechApp/FlowAudioDaemon.swift).
//
// It fails (exit 1) when one of these rules is no longer visible in the sources:
//   1. the microphone is not stopped before the silent sound takes over: only KaonaSoundHandover decides of the order;
//   2. the silent sound is stopped only once the microphone runs, or when the user puts the app to sleep;
//   3. a refused silent sound is asked for again when the app is back on the screen.
//
// test-sound-handover.sh runs the order itself on the Mac.
// Usage: node apps/ios/scripts/check-sound-handover.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const iosRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(iosRoot, "KaonaSpeechApp/FlowAudioDaemon.swift"), "utf8").replace(/\r\n/g, "\n").replace(/^\s*\/\/.*$/gm, "");
const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
};
/** The body of a function of the class. */
const body = (name) => source.match(new RegExp(`\\n    [^\\n]*func ${name}\\([^]*?\\n    }\\n`))?.[0] ?? "";
const times = (text, what) => text.split(what).length - 1;

// 1. The microphone goes off inside the handover.
const cut = body("cutMicrophoneStandby");
check(/if allowSilentKeepAlive \{\n\s*enterIdleBackgroundKeepAlive\(\)\n\s*\} else \{\n\s*stopMicrophone\(\)\n\s*\}/.test(cut), "the silent sound does not take over from the microphone");
check(!/engine\.stop\(\)|audioEngine = nil/.test(cut) && times(cut, "stopMicrophone()") === 1, "the microphone is stopped before the silent sound");
check(/KaonaSoundHandover\(/.test(body("enterIdleBackgroundKeepAlive")), "the handover is not used");

// 2. The silent sound waits for the microphone.
const warm = body("ensureAudioEngineWarm");
check(times(warm, "stopSilence()") === 1 && warm.indexOf("stopSilence()") > warm.indexOf("try engine.start()"), "the silent sound stops before the microphone runs");
check(times(warm, "keepSilenceWithoutMicrophone()") === 2 && times(warm, "return false") === 2, "a refused microphone leaves the app without a sound");
check(times(source, "silentKeepAlivePlayer?.stop()") === 1, "the silent sound is stopped elsewhere");

// 3. Back on the screen.
check(/didBecomeActiveNotification[^]{0,900}isSilenceMissing[^]{0,300}enterIdleBackgroundKeepAlive\(\)/.test(source), "a refused silent sound is not asked for again");

if (failures.length) {
  for (const failure of failures) console.error(`FAILED: ${failure}`);
  process.exit(1);
}
console.log("sound handover: OK");
