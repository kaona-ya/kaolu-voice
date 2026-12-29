#!/usr/bin/env node
// Static check of what the iPhone and Apple Watch apps exchange with the Kaolu Account.
//
// It fails (exit 1) when one of these rules is no longer visible in the sources:
//   1. the account client asks the choice of the person before it queues a change, before it takes an item of
//      the account and right before it sends; no other file of the phone reaches /v1/me/speech;
//   2. voice measurements (voiceprints, pitch) are neither sent nor read from the account;
//   3. the question about meetings and notes is asked by the app, closes only with an answer, and the texts
//      that say what a deletion does follow the answer, not the sign-in alone;
//   4. the watch asks before it sends or takes a note, and before it sends any audio to an AI service;
//   5. the dictations of someone signed in are not handed to the paired computer;
//   6. these texts exist in English and in French, and promise no API key from the account.
//
// The behaviour itself is run on a Mac by scripts/test-account-choice.sh.
// Usage: node apps/ios/scripts/check-account-choice.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const iosRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(iosRoot, rel), "utf8").replace(/\r\n/g, "\n");
const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

/** Body of `func name(` in src, braces balanced. */
function funcBody(src, name) {
  const start = src.search(new RegExp(`func ${name}\\(`));
  if (start < 0) return "";
  let depth = 0;
  let open = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") {
      if (open < 0) open = i;
      depth++;
    } else if (src[i] === "}" && --depth === 0) return src.slice(open, i + 1);
  }
  return "";
}

const swift = [];
for (const dir of ["KaonaSpeechApp", "KaonaSpeechKeyboard", "KaonaSpeechShareExtension", "KaonaSpeechWidgets", "KaonaSpeechWatch", "Shared"]) {
  for (const f of fs.readdirSync(path.join(iosRoot, dir))) if (f.endsWith(".swift")) swift.push(`${dir}/${f}`);
}
const client = read("Shared/KaonaIdClient.swift");
const app = read("KaonaSpeechApp/KaonaSpeechApp.swift");
const meetings = read("KaonaSpeechApp/KaonaConferenceStudio.swift");
const watch = read("KaonaSpeechWatch/KaonaSpeechWatchApp.swift");
const texts = read("Shared/KaonaLocalization.swift");

// 1. The one door to the account.
const withTheAccount = client.match(/withTheAccount: Set<String> = \[([^\]]*)\]/)?.[1] ?? "";
check(withTheAccount !== "", "KaonaAccountChoice.withTheAccount is missing");
check(!/"(note|conference|history|voiceprint)"/.test(withTheAccount), "meetings, notes, history or voiceprints go with the sign-in alone");
const queue = funcBody(client, "enqueueMutation");
check(/guard accountChoice\.allows\(kind\) else/.test(queue), "enqueueMutation: queues a change without asking the choice");
const sync = funcBody(client, "syncNow");
check(/guard let kind = item\["kind"\] as\? String, choice\.allows\(kind\) else \{ continue \}/.test(sync), "syncNow: takes an item of the account without asking the choice");
const send = funcBody(client, "sendQueue");
const drop = send.lastIndexOf("dropWhatIsNotAgreed()");
const put = send.indexOf('method: "PUT"');
check(drop >= 0 && drop < put && !/await/.test(send.slice(drop, put).replace(/try await requestJSON\($/, "")), "sendQueue: the choice is not read again right before the PUT");
check(/guard token == tok else/.test(send), "sendQueue: sends for another session than the one that agreed");
check((client.match(/method: "PUT", path: "\/v1\/me\/speech"/g) ?? []).length === 1, "the queue is not the only way to the account");
check(!/pending_mutations[\s\S]{0,400}(suffix|prefix)\(/.test(client) && !/queue\.(suffix|prefix)\(/.test(read("Shared/KaonaSharedConfig.swift")), "the queue is cut before it has left");
for (const rel of swift) {
  if (rel === "Shared/KaonaIdClient.swift" || rel.startsWith("KaonaSpeechWatch/")) continue;
  check(!read(rel).replace(/\/\/.*/g, "").includes("/v1/me/speech"), `${rel}: reaches the account outside of KaonaIdClient`);
}

check(/device: "iPhone Time-Machine"/.test(funcBody(read("KaonaSpeechApp/FlowAudioDaemon.swift"), "captureTimeMachineRetroactive")), "a rewound dictation is stored like one that goes to the account");

// 2. Voice stays on the phone.
for (const rel of swift) {
  const src = read(rel);
  check(!/kind: "voiceprint"|case "voiceprint"/.test(src), `${rel}: exchanges voiceprints with the account`);
  check(!/"pitch_hz"|"f0_hz"|"pitchHz"|"embedding_json"/.test(src), `${rel}: a voice measurement in what goes to or comes from the account`);
}
check(/s\.pitchHz = 0\.0/.test(funcBody(meetings, "decodeCloudConferencePayload")), "a received meeting may carry a pitch");
check(/pitchHere\[merged\.segments\[i\]\.id\]/.test(funcBody(meetings, "ingestSyncedConferencesFromCloud")), "a received meeting erases the pitch measured here");

// 3. The question, and texts that follow the answer.
const alert = app.match(/\.alert\(KaonaL10n\.tr\("sync\.meetings_notes_title"[\s\S]{0,900}/)?.[0] ?? "";
check(/asksMeetingsNotes/.test(alert) && /set: \{ _ in \}/.test(alert), "the app does not ask, or the question closes without an answer");
check(/answerMeetingsNotes\(true\)/.test(alert) && /answerMeetingsNotes\(false\)/.test(alert), "the question misses a yes or a no");
check(/set: \{ daemon\.answerMeetingsNotes\(\$0\) \}/.test(app), "no switch for meetings and notes in Settings");
check(/set: \{ daemon\.setHistorySync\(\$0\) \}/.test(app), "no switch for the dictation history in Settings");
for (const rel of swift) {
  check(!/isAuthenticated \? "(meetings\.delete|history\.clear)_msg_synced"/.test(read(rel)), `${rel}: a deletion is announced on other devices because of the sign-in alone`);
}
const all = funcBody(meetings, "queueAllForCloud");
check(/allows\("conference"\)/.test(all) && /newlyOpened\.isEmpty/.test(all), "queueAllForCloud: queues meetings without a yes, or before the account has been read");

for (const rel of swift) {
  check(!/updatedAt = ISO8601DateFormatter/.test(read(rel)), `${rel}: the date of a change is cut to the second`);
}
check(/let liveNotes = KaonaSharedConfig\.savedNotes\n\s*let notes = Self\.withLiveChanges\(outcome\.notes, from: curNotes, live: liveNotes\)\n\s*if notes != liveNotes \{\n\s*KaonaSharedConfig\.savedNotes = notes\n/.test(funcBody(client, "syncFromKeyboardExtensionIfStale").replaceAll("\r\n", "\n")), "the keyboard writes notes on a list read earlier");
check(/withLiveChanges\(outcome\.notes, from: snapshotNotes, live: notes\)/.test(read("KaonaSpeechApp/FlowAudioDaemon.swift")), "a round puts back the notes it began with");

// 4. The watch.
check(/guard syncsNotes,/.test(funcBody(watch, "pushNoteToKaonaCloud")), "watch: a note is sent without a yes");
check(/^\{\s*guard syncsNotes else \{ return \}/.test(funcBody(watch, "pullNotes")), "watch: notes are taken without a yes");
check(/store\.answerNotes\(true\)/.test(watch) && /store\.answerNotes\(false\)/.test(watch), "watch: no question");

const wrist = funcBody(watch, "transcribeCapture");
const gate = wrist.search(/guard cloudAIConsent == true else/);
check(gate >= 0 && gate < wrist.search(/transcribeVia/), "watch: audio is sent to an AI service without a yes");
check([...watch.matchAll(/Self\.transcribeVia/g)].length === [...wrist.matchAll(/Self\.transcribeVia/g)].length, "watch: another way to an AI service");
check(/store\.answerCloudAI\(true\)/.test(watch) && /store\.answerCloudAI\(false\)/.test(watch), "watch: no question about cloud AI");
check(/isOn: Binding\(get: \{ store\.cloudAIConsent == true \}/.test(watch), "watch: no switch for cloud AI in Settings");
check(/"groq_key_note", lang/.test(watch.slice(watch.indexOf('"groq_key", lang'), watch.indexOf("store.saveApiKeys("))), "watch: the key field does not say what a key allows");

// 5. The paired computer.
const handOver = funcBody(read("KaonaSpeechApp/FlowAudioDaemon.swift"), "syncOfflineEntriesWithPC");
check(/^\{\s*guard KaonaIdClient\.shared\.currentStatus\.handsHistoryToComputer else \{ return \}/.test(handOver), "dictations are handed to the paired computer whatever the account");

// 6. English and French.
const bothLanguages = (src, key) => {
  const values = [...src.matchAll(new RegExp(`"${key.replaceAll(".", "\\.")}": "([^"]+)"`, "g"))].map((m) => m[1]);
  return values.length === 2 && values[0] !== values[1];
};
/** The texts of the iPhone app are in more languages: the English one and the French one are read in their own part. */
const partOf = (lang) =>
  texts.split("private static let table")[1].replaceAll("\r\n", "\n").split(`\n        .${lang}: [\n`)[1]?.split("\n        ]")[0] ?? "";
const englishAndFrench = ["en", "fr"].map(partOf).join("\n");
for (const k of ["title", "message", "yes", "no", "switch", "hint"]) {
  check(bothLanguages(englishAndFrench, `sync.meetings_notes_${k}`), `sync.meetings_notes_${k}: not in English and in French`);
}
for (const k of ["switch", "hint"]) {
  check(bothLanguages(englishAndFrench, `sync.history_${k}`), `sync.history_${k}: not in English and in French`);
}
for (const k of ["cloud_title", "cloud_message", "cloud_allow", "cloud_deny", "cloud_switch", "cloud_off", "groq_key_note", "need_key"]) {
  check(bothLanguages(watch, k), `watch ${k}: not in English and in French`);
}
for (const k of ["title", "message", "yes", "no", "switch"]) {
  check(bothLanguages(watch, `sync_notes_${k}`), `watch sync_notes_${k}: not in English and in French`);
}

console.log("=== iOS: what goes to the Kaolu Account ===");
if (failures.length) {
  console.error(`\n✗ ${failures.length} problem(s):`);
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
console.log("✓ meetings and notes only after a yes, history only when turned on, voice measurements never");
