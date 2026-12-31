#!/usr/bin/env node
// Static check for password fields on iOS: dictations and typing in a password or one-time-code field never
// reach the history, the memory, Kaolu Account sync, the clipboard, auto-learn or the AI context, as on
// Android (EditorInfo password variations, node.isPassword) and on the desktop (IsPassword,
// AXSecureTextField).
//
// It fails (exit 1) when one of these rules is no longer visible in the sources:
//   1. KaonaSharedConfig.isSensitiveInputField treats secure entry and the content types
//      password, new-password and one-time-code (UITextContentType raw values) as sensitive;
//   2. the keyboard computes it from the proxy before the fast typing path can return;
//   3. every persistCursorContextForCrossProcess call of the keyboard says whether the field is
//      sensitive, and the dictation request tells the app ("sensitive");
//   4. auto-learn, manual learning and voice edit refuse a sensitive field;
//   5. the app reads the flag in deliverFinalDictationResult before it writes any history, and
//      the sensitive branch writes neither history, memory, note, clipboard nor sync;
//   6. the app and the keyboard send it to the paired computer marked `private`, and only when the signed
//      ping of that computer says that it keeps nothing of such a dictation;
//   7. what is dictated there goes to no online AI service, whatever was agreed to: neither to be transcribed
//      (Groq, Gemini, Apple's servers) nor to be rewritten, and a text says when nothing else can listen;
//   8. the app shows its words nowhere while they are said, and does not give them to the keyboard; the keyboard does
//      not show them either when it listens with its own microphone, and its report does not say their length;
//   9. its sound is not kept: no file among the recent dictations, and the working file goes at the end.
//
// What it cannot prove: that the app builds (Xcode, on the Mac) or how a given host app tags its
// fields. Usage: node apps/ios/scripts/check-sensitive-fields.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const iosRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(iosRoot, rel), "utf8").replace(/\r\n/g, "\n");

const shared = read("Shared/KaonaSharedConfig.swift");
const keyboard = read("KaonaSpeechKeyboard/KeyboardViewController.swift");
const daemon = read("KaonaSpeechApp/FlowAudioDaemon.swift");

const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

/** Body of `func name(` in src, braces balanced (strings with braces are rare enough here). */
function funcBody(src, name) {
  const start = src.search(new RegExp(`func ${name}\\(`));
  if (start < 0) return null;
  const open = src.indexOf("{", src.indexOf(")", start));
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(open, i + 1);
  }
  return null;
}

// 1. The rule itself, then a table run against the cases it lists.
const rule = funcBody(shared, "isSensitiveInputField");
check(rule, "KaonaSharedConfig.isSensitiveInputField is missing");
if (rule) {
  check(/isSecureTextEntry == true\s*\{\s*return true/.test(rule), "isSensitiveInputField: secure entry must be sensitive");
  const caseLine = rule.match(/case ([^:]+):\s*return true/);
  const listed = caseLine ? [...caseLine[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
  const isSensitive = (secure, ct) => secure === true || listed.includes(ct ?? "");
  const table = [
    [true, null, true],
    [false, "password", true], // UITextContentType.password
    [false, "new-password", true], // .newPassword
    [false, "one-time-code", true], // .oneTimeCode
    [null, "username", false],
    [false, "emailAddress", false],
    [null, null, false],
  ];
  for (const [secure, ct, want] of table) {
    check(isSensitive(secure, ct) === want, `isSensitiveInputField(${secure}, ${ct}) should be ${want}`);
  }
}
// 1 bis. The key that goes to the next keyboard, where a password manager shows its suggestions: sign-in fields
// only, never a password field, and it reads and writes nothing.
const wants = funcBody(shared, "wantsPasswordsKey");
check(
  wants && /if isSensitive \{ return false \}/.test(wants) && /case "username", "email": return true/.test(wants) &&
    /case "": return isEmailKeyboard/.test(wants),
  "wantsPasswordsKey: user name and e-mail fields only"
);
check(
  /case \.globeSwitch, \.passwordsSwitch:\n\s*coordinator\?\.proxyAdvanceInputMode\?\(\)\n/.test(keyboard),
  "the passwords key only goes to the next keyboard"
);

const persist = funcBody(shared, "persistCursorContextForCrossProcess");
check(
  persist && /dictationTargetIsSensitiveField = sensitive/.test(persist) && /sensitive \? "" : before/.test(persist),
  "persistCursorContextForCrossProcess must store the flag and drop the context of a sensitive field"
);

// 2. Keyboard: traits read before the fast path.
const sync = funcBody(keyboard, "syncFromHostProxy");
check(sync, "KeyboardSessionCoordinator.syncFromHostProxy is missing");
if (sync) {
  const ruleAt = sync.indexOf("isSensitiveInputField(");
  const fastAt = sync.indexOf("elapsedSinceKeystroke < 0.28");
  check(ruleAt >= 0 && fastAt >= 0 && ruleAt < fastAt, "syncFromHostProxy: sensitivity must be computed before the fast typing path");
  check(/kaonaContentTypeRaw\(of: proxy\)/.test(sync.slice(0, fastAt)), "syncFromHostProxy: textContentType must be part of the rule");
  const rawHelper = funcBody(keyboard, "kaonaContentTypeRaw");
  check(rawHelper && /proxy\.textContentType/.test(rawHelper) && /rawValue/.test(rawHelper), "kaonaContentTypeRaw must read textContentType");
}
check(/proxyIsSensitiveField = \{/.test(keyboard), "KeyboardViewController must give the coordinator proxyIsSensitiveField");

// 3. Every context handed to the app says whether the field is sensitive.
const persistCalls = [...keyboard.matchAll(/persistCursorContextForCrossProcess\(([^\n]*)\)/g)];
check(persistCalls.length > 0, "no persistCursorContextForCrossProcess call found in the keyboard");
for (const m of persistCalls) {
  check(/sensitive: (isSensitiveFieldNow|isPrivate)$/.test(m[1]), `keyboard context without the sensitive flag: ${m[0]}`);
}
const trigger = funcBody(keyboard, "triggerVoiceAction");
check(
  trigger && /let isPrivate = isSensitiveFieldNow \|\| \(endpoint != "\/start" && Self\.dictation\.isPrivate\)/.test(trigger)
    && /askApp\([^\n]*sensitive: isPrivate\)/.test(trigger),
  "triggerVoiceAction must say whether the field is sensitive"
);
const ask = funcBody(keyboard, "askApp");
check(ask && /"sensitive": sensitive \? "1" : "0"/.test(ask), "askApp must send \"sensitive\" to the app");
check(ask && /"before_text": sensitive \? ""/.test(ask) && /"after_text": sensitive \? ""/.test(ask), "askApp must not send the context of a sensitive field");

// 4. Learning and voice edit.
for (const name of [
  "acceptAutoLearnCandidate",
  "proposeManualDictionaryLearn",
  "schedulePostDictationAutoLearnCheck",
  "prepareColdDirectVoiceEdit",
  "startDirectVoiceEdit",
  "beginLiveFieldStreamIfEligible",
]) {
  const body = funcBody(keyboard, name);
  check(body && /isSensitiveFieldNow|currentIsSecureField/.test(body), `${name} must refuse a sensitive field`);
}
check(
  /set \{ lastInjectedSnapshotStorage = \(newValue\.isEmpty \|\| isSensitiveFieldNow\)/.test(keyboard),
  "lastInjectedSnapshot must not keep what went into a sensitive field"
);

// 5. The app.
const deliver = funcBody(daemon, "deliverFinalDictationResult");
check(deliver, "FlowAudioDaemon.deliverFinalDictationResult is missing");
if (deliver) {
  const flagAt = deliver.indexOf("if sensitiveTarget ?? isForPassword {");
  const histAt = deliver.indexOf("history.insert");
  check(flagAt >= 0 && histAt > flagAt, "deliverFinalDictationResult must read the flag before writing history");
  check(/deliverSensitiveFieldDictation\([^)]*\)\s*return/.test(deliver), "the sensitive branch must return early");
}
const sensitiveBranch = funcBody(daemon, "deliverSensitiveFieldDictation");
check(sensitiveBranch, "FlowAudioDaemon.deliverSensitiveFieldDictation is missing");
if (sensitiveBranch) {
  for (const [re, what] of [
    [/history|savedHistory/, "history"],
    [/KaonaMemoryEngine/, "memory"],
    [/saveVoiceNote/, "notes"],
    [/UIPasteboard/, "clipboard"],
    [/syncAll|enqueueMutation|pushPendingCloud/, "Kaolu Account sync"],
  ]) {
    check(!re.test(sensitiveBranch), `deliverSensitiveFieldDictation must not touch ${what}`);
  }
  check(/pendingInjection = /.test(sensitiveBranch), "deliverSensitiveFieldDictation must still hand the text to the keyboard");
}
check(/json\["sensitive"\] as\? String\) == "1"/.test(daemon), "the app must read \"sensitive\" from the keyboard's request");

// 6. The paired computer.
const ping = funcBody(shared, "keepsNothingOfPrivateDictations");
check(ping && /verifyResponse\(resp, data: data, nonce: nonce\)/.test(ping) && /private_dictation"\] as\? Bool\) == true/.test(ping), "the answer of the computer is not read from its signed ping");
check(ping && /^\{\s*guard KaonaSharedConfig\.hasV3Pairing else \{ return false \}/.test(ping), "a password goes through a computer without a v3 pairing");
check(/if shouldUsePC && sensitiveTarget \{[\s\S]{0,220}?shouldUsePC = await KaonaGatewaySigner\.keepsNothingOfPrivateDictations/.test(daemon), "app: a password goes through any computer");
check(/isPrivate: sensitiveTarget/.test(daemon) && /"private": isPrivate \? true : nil/.test(daemon), "app: a password is not marked private for the computer");
const direct = read("KaonaSpeechKeyboard/KaonaDirectKeyboardDictationEngine.swift");
check(/isPrivate, await !KaonaGatewaySigner\.keepsNothingOfPrivateDictations/.test(direct) && /"private": isPrivate/.test(direct), "keyboard: a password goes through any computer, or without its mark");
check(/let isPrivate = Self\.dictation\.isPrivate \|\| isSensitiveFieldNow/.test(keyboard), "keyboard: its own microphone does not know the field is a password");
check(/!self\.isFlushingContinuitySegment && !self\.isForPassword/.test(daemon), "app: a password is cut into segments kept in the history");

// 7. No online AI service.
const gate = funcBody(read("Shared/KaonaNetworkGate.swift"), "applyRecognitionPolicy");
check(
  gate && /guard isStrictMode \|\| onDeviceOnly else \{ return true \}/.test(gate) && /requiresOnDeviceRecognition = true/.test(gate),
  "applyRecognitionPolicy: cannot be asked to stay on the device"
);
const finish = funcBody(daemon, "transcribeSavedFile") ?? "";
for (const [key, call] of [["groq", "callDirectGroqWhisperTurbo("], ["gemini", "callDirectGeminiCloud("]]) {
  const reads = [...finish.matchAll(new RegExp(`let ${key}Key = (.*)KaonaSharedConfig\\.${key}ApiKey`, "g"))];
  check(reads.length === 1 && reads[0][1] === 'sensitiveTarget ? "" : ', `app: the ${key} key is read for a password`);
  const at = finish.indexOf(call);
  check(at > 0 && finish.slice(0, at).lastIndexOf(`!${key}Key.isEmpty`) > (reads[0]?.index ?? Infinity), `app: ${call} does not wait for the ${key} key`);
}
// Any other sender would need its own rule.
for (const [call, places] of [["callDirectGroqWhisperTurbo(", ["captureTimeMachineRetroactive", "transcribeSavedFile"]], ["callDirectGeminiCloud(", ["transcribeSavedFile"]]]) {
  const count = (src) => src.split(`await ${call}`).length - 1;
  check(count(daemon) === places.length && places.every((name) => count(funcBody(daemon, name) ?? "") === 1), `app: ${call} is called from somewhere else`);
}
check(/let pendingVoiceEdit = sensitiveTarget \? nil : self\.activeVoiceEditRequest/.test(finish), "app: a password can be an instruction for a voice edit");
check(/let wasMemoryQuery = !sensitiveTarget && self\.isMemoryVoiceQuerySession/.test(finish), "app: a password can be a question to the memory");
check(/transcribeOnDeviceMultilingualSpeechFile\(\s*url: wavURL, liveHint: "", onDeviceOnly: sensitiveTarget\s*\)/.test(finish), "app: the recording of a password may go to Apple");
const file = funcBody(daemon, "recognizeSingleLocaleFile") ?? "";
check(/applyRecognitionPolicy\(to: req, recognizer: recognizer, onDeviceOnly: onDeviceOnly\)/.test(file), "app: the recognition of a recording does not follow onDeviceOnly");
check(
  [...(funcBody(daemon, "transcribeOnDeviceMultilingualSpeechFile") ?? "").matchAll(/recognizeSingleLocaleFile\(([^\n]*)\)/g)].filter((m) => m[1].endsWith("onDeviceOnly: onDeviceOnly")).length === 2,
  "app: a language of the recording does not follow onDeviceOnly"
);
const live = funcBody(daemon, "startLiveSpeechRecognizerTask") ?? "";
check(
  /let isPrivate = isForPassword\n\s*guard KaonaNetworkGate\.applyRecognitionPolicy\(to: req, recognizer: recognizer, onDeviceOnly: isPrivate\)/.test(live),
  "app: a password may go to Apple while it is said"
);
const begin = funcBody(daemon, "startRecording") ?? "";
const priv = begin.indexOf("tapBridge.setPrivate(beganInPasswordField)");
check(priv >= 0 && priv < begin.indexOf("tapBridge.setCapturing(true"), "app: the time machine is not told of a password");
// What began in a password field stays one to the end, whatever the keyboard says meanwhile.
const began = begin.indexOf("beganInPasswordField = KaonaSharedConfig.dictationTargetIsSensitiveField\n");
check(began >= 0 && began < priv && priv < begin.indexOf("startLiveSpeechRecognizerTask("), "app: a dictation does not remember that it began in a password field");
check(/var isForPassword: Bool \{ beganInPasswordField \|\| KaonaSharedConfig\.dictationTargetIsSensitiveField \}/.test(daemon), "app: isForPassword must read both");
check(/let sensitiveTarget = isForPassword\n/.test(finish), "app: the end of a dictation forgets that it began in a password field");
check(daemon.split("dictationTargetIsSensitiveField").length - 1 === 5, "app: the keyboard's flag is read or changed from somewhere else: use isForPassword or forgetPasswordField");
const forget = funcBody(daemon, "forgetPasswordField") ?? "";
check(/guard number == nil \|\| number == dictationNumber else \{ return \}/.test(forget) && daemon.split("beganInPasswordField = false").length === 3 && /beganInPasswordField = false/.test(forget), "app: a dictation can be forgotten by another one");
check(/if !\(snap\.isCapturing && snap\.isPrivate\),\s*let publishedRingSec = bridge\.appendTimeMachineSamples\(/.test(daemon), "app: the time machine keeps the sound of a password");
check(daemon.split("bridge.appendTimeMachineSamples(").length === 2, "app: the time machine is fed from somewhere else");
const lowered = begin.split("dictationTargetIsSensitiveField = false").length - 1;
check(lowered === 1 && /if !forKeyboard \{ KaonaSharedConfig\.dictationTargetIsSensitiveField = false \}/.test(begin), "app: a dictation of the keyboard may forget that its field is a password");
check(/nothingCouldListen = sensitiveTarget && !passwordHasEngine\n/.test(finish) && /nothingCouldListen \? "err\.password_engine"/.test(finish) && /if nothingCouldListen \{ KaonaSharedConfig\.postAgentToastForKeyboard/.test(finish), "app: does not say when nothing can listen to a password");

check(/applyRecognitionPolicy\(to: req, recognizer: rec, onDeviceOnly: pendingIsPrivate\)/.test(direct) && /pendingIsPrivate = isPrivate/.test(direct), "keyboard: a password may go to Apple while it is said");
check(/directMicEngine\.start\([^)]*\(\)[\s\S]{0,260}?isPrivate: isSensitiveFieldNow\s*\)/.test(funcBody(keyboard, "startDirectInKeyboardDictation") ?? ""), "keyboard: its microphone starts without knowing the field is a password");
const written = funcBody(direct, "transcribe") ?? "";
check(/let groqKey = isPrivate \? "" : KaonaSharedConfig\.groqApiKey/.test(written) && written.split("ApiKey").length === 2, "keyboard: a key is read for a password");
check(/isPrivate && self\.directMicEngine\.lastHadNoEngine\s*\? KaonaL10n\.tr\("err\.password_engine"/.test(keyboard), "keyboard: does not say when nothing can listen to a password");
for (const [name, sends] of [
  ["syncAIDraftAndConversationState", "proxyReadContext?()"],
  ["performKeyboardAIRewrite", "KaonaSmartReplyEngine."],
  ["armQuickRephrase", "quickRephraseActiveText = "],
  ["triggerOrCycleQuickRephrase", "KaonaSmartReplyEngine."],
  ["triggerTimeMachineFromKeyboard", "/capture_time_machine"],
]) {
  const body = funcBody(keyboard, name) ?? "";
  const asks = body.indexOf("isSensitiveFieldNow");
  check(asks >= 0 && body.indexOf(sends) > asks, `${name}: the text or the sound of a password field can go to an AI service`);
}

// 8. Nothing shown by the app while it is said.
check(/var shownLiveWords: String \{ isForPassword \? "" : livePartialTranscript \}/.test(daemon), "app: shownLiveWords gives the words of a password");
check(/"live_partial": shownLiveWords,/.test(daemon), "app: the keyboard is given the words of a password while they are said");
check(!/livePartialTranscript/.test(funcBody(daemon, "syncLiveActivityState") ?? "livePartialTranscript"), "app: the Live Activity shows the words of a password");
check(
  daemon.split("livePartialShared = candidate").length === 2 && /if !self\.isForPassword \{\s*KaonaSharedConfig\.livePartialShared = candidate/.test(live),
  "app: the words of a password are shared while they are said"
);
const orb = read("KaonaSpeechApp/KaonaSpeechApp.swift").split("private var voiceOrbCard: some View {")[1]?.split("\n    }\n")[0] ?? "";
check(/daemon\.shownLiveWords/.test(orb) && !/livePartialTranscript/.test(orb), "app: its first screen shows the words of a password");

const heard = keyboard.split("directMicEngine.onLivePartial = {")[1]?.split("\n        }\n")[0] ?? "";
const hides = heard.indexOf("guard !Self.dictation.isPrivate, !self.isSensitiveFieldNow else { return }");
check(hides >= 0 && hides < heard.indexOf("livePartial") && hides < heard.indexOf("applyLivePartialToHostField"), "keyboard: its bar shows the words of a password");
check(direct.split("onLivePartial?(").length === 2 && /if !self\.pendingIsPrivate \{ self\.onLivePartial\?\(text\) \}/.test(direct), "keyboard: its microphone gives the words of a password while they are said");
check(
  /isPrivate \? "partial=private" : "partial=/.test(written) && direct.split("partialSnapshot.count").length === 2 &&
    /"finished_ok " \+ \(isPrivate \? "" : "chars="/.test(funcBody(keyboard, "transcribeInKeyboard") ?? ""),
  "keyboard: its report says how long a password is"
);

// 9. No sound kept.
check(/^\{\s*guard !isForPassword else \{ return nil \}/.test(funcBody(daemon, "saveRollingDictationAudio") ?? ""), "app: the sound of a password is kept with the recent dictations");
check(
  /Task \{\s*(\/\/[^\n]*\s*)?defer \{ if !fromRecovery \{ try\? FileManager\.default\.removeItem\(at: wavURL\) \} \}/.test(finish),
  "app: the working file of a dictation stays after its transcription"
);
check(daemon.split("captureWavURL(of: entryId)").length === 2 && /Self\.removeCaptureFiles\(\)/.test(daemon), "app: the working files are not one per dictation, or stay after a launch");

check(!/\.write\(to|FileManager|livePartialShared/.test(direct), "keyboard: its microphone writes what it hears in a file or a shared setting");
check(/lastWasUnheard, !isPrivate \{\s*Self\.kept\.keepSound/.test(funcBody(keyboard, "transcribeInKeyboard") ?? ""), "keyboard: the sound of a password that nothing heard waits for « Send again »");
check(/if Self\.dictation\.isPrivate \{\s*cancelDirectInKeyboardDictation\(\)/.test(funcBody(keyboard, "leaveDictation") ?? ""), "keyboard: the sound of a password is kept when the keyboard closes");

if (failures.length) {
  console.error(`check-sensitive-fields: ${failures.length} problem(s)`);
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log("check-sensitive-fields: OK (iOS keyboard and app)");
