#!/usr/bin/env node
// Static check of what becomes of a dictation on iOS: test-dictation-rule.sh runs the rule itself on the Mac, this one
// checks that the keyboard and the app go through it.
//
// It fails (exit 1) when one of these is no longer visible in the sources:
//   1. one place only writes dictated words, after the rule;
//   2. the live dictation writes and deletes only in the field of the dictation;
//   3. a dictation that waits is not replaced by a new one, and the cross takes away only the one that is shown;
//   4. the keyboard says when it closes, even with its app only or when another one takes its place, and keeps what
//      its own microphone heard; one that is no longer on the screen neither writes nor talks with the app;
//   5. the app reads the whole request of the keyboard, sends each text back with the number of its dictation and what it
//      heard live, but for a password, and stops the microphone without the keyboard;
//   6. the identifier of the field is read in a way that accepts that there is none, with what else iOS says of it, and
//      the text around the cursor is not read again for each key;
//   7. the words that wait are saved, and offered when the keyboard opens again;
//   8. the app is believed to dictate only as long as it gives signs of life, and the keyboard ends the dictation of an
//      app that is gone, never its own.
//
// Usage: node apps/ios/scripts/check-dictation-rule.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const iosRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(iosRoot, rel), "utf8").replace(/\r\n/g, "\n");
const keyboard = read("KaonaSpeechKeyboard/KeyboardViewController.swift");
const rule = read("KaonaSpeechKeyboard/KaonaDictationRule.swift");
const daemon = read("KaonaSpeechApp/FlowAudioDaemon.swift");

const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
};
const count = (src, text) => src.split(text).length - 1;

/** Body of the function whose declaration contains `signature`, up to its closing brace. */
function body(src, signature) {
  const start = src.indexOf(`func ${signature}`);
  if (start < 0) {
    failures.push(`func ${signature} is missing`);
    return "";
  }
  const lineStart = src.lastIndexOf("\n", start) + 1;
  const indent = src.slice(lineStart).match(/^ */)[0];
  return src.slice(start, src.indexOf(`\n${indent}}\n`, start));
}
const before = (src, first, second) => src.includes(first) && src.includes(second) && src.indexOf(first) < src.indexOf(second);

// 1. One place writes.
const words = body(keyboard, "wordsCome(\n");
check(count(keyboard, "writeDictatedText(") === 2, "writeDictatedText has another caller than wordsCome");
check(/switch Self\.dictation\.wordsCome\([^\n]*in: fieldInFront\) \{\n\s*case \.write where fits \|\| isReplaceField:\n\s*writeDictatedText\([^\n]*\n\s*case \.write, \.keep:\n/.test(words), "words are written without the rule");
check(words.includes("let fits = !Self.dictation.takes(text, fromApp: fromApp) || Self.dictation.fits(text, in: fieldInFront)"), "words that don't fit the field do not wait");
check(count(keyboard, "Self.dictation.wordsCome(") === 1, "the rule is asked for words in another place");
check(before(body(keyboard, "wordsCome(_ payload"), "guard isOnScreen, !isBetweenFields", "acknowledgeInjection("), "words are taken before the field in front is known");

// 2. The live dictation.
const writes = body(keyboard, "writeDictatedText(");
check(count(keyboard, "applyLcpDiffInField(from: liveStreamedTextInField") === 1 && count(keyboard, "applyLcpDiffInField(from: change.old, to: change.new)") === 1 && writes.includes("applyLcpDiffInField(from: change.old, to: change.new)"), "live words are corrected in another place");
check(/Self\.dictation\.takes\(candidateFinal, fromApp: fromApp\)\s*\? Self\.dictation\.replaces\(by: candidateFinal, in: fieldInFront\)/.test(writes), "the final words don't take the place of the live ones as the rule says");
check(count(keyboard, "fromApp: true") === 1 && words.includes("fromApp: Bool = false") && body(keyboard, "wordsCome(_ payload").includes("fromApp: true"), "words of the keyboard's microphone can be refused, or an answer of the app written");
check(!/\breturn\b/.test(writes), "words that the rule writes are dropped");
check(body(keyboard, "rollbackLiveFieldStreamIfNeeded(").includes("Self.dictation.takesBack(in: field)"), "more live words are taken back than the field shows");
check(before(body(keyboard, "finalizeLiveStreamAsCommittedIfNeeded("), "Self.dictation.isFor(fieldInFront)", "Self.dictation.ends()"), "words can come again after a dictation that the app ended");
check(count(keyboard, "finalizeLiveStreamAsCommittedIfNeeded()") === 2, "live words are left as they are during a dictation");
check(before(body(keyboard, "applyLivePartialToHostField("), "guard Self.dictation.writesLive(target, in: fieldInFront) else { return }", "applyLcpDiffInField("), "live words are written without checking the field");
check(before(body(keyboard, "applyLivePartialToHostField("), "Self.dictation.hears(target)", "Self.dictation.writesLive(target"), "the final words are compared with those of the field only");
check(before(body(keyboard, "rollbackLiveFieldStreamIfNeeded("), "guard Self.dictation.isFor(field)", "proxyDeleteBackward?()"), "live words are deleted without checking the field");
check(before(body(keyboard, "beginLiveFieldStreamIfEligible("), "Self.dictation.writesLive(in: fieldInFront)", "proxyDeleteBackward?()"), "the selection is deleted without checking the field");

// 3. The dictation that waits.
const start = body(keyboard, "triggerVoiceAction(");
check(before(start, `if endpoint == "/start" && showsDictationThatWaits() { return }`, "voiceState ="), "a dictation starts while another one waits");
check(body(keyboard, "startDirectInKeyboardDictation(").trimStart().split("\n")[1]?.includes("guard !showsDictationThatWaits()"), "the keyboard's microphone starts while another dictation waits");
check(before(body(keyboard, "startDirectVoiceEdit("), "!showsDictationThatWaits()", "Self.dictation.begins("), "a voice edit starts while a dictation waits");
const again = body(keyboard, "sendDictationAgain(");
check(again.includes("guard mainButton == .sendAgain"), "« Send again » does not follow the rule");
check(/guard let before = Self\.dictation\.sendsAgain\(\n[^\n]*in: field, live: live, began: kept == nil \? Self\.keptInApp\?\.began : kept\?\.began, waitedSince: kept\?\.since \?\? Date\(\)\n\s*\) else \{\n\s*showPartlyHere\(\)\n\s*return\n/.test(again) && again.includes("isLiveFieldStreamActive = !Self.dictation.written.isEmpty"), "« Send again » does not look for what is already in the field");
check(again.includes("let kept = Self.kept.kept\n") && before(again, "showPartlyHere()", "Self.kept.forget()") && !again.includes("Self.keptInApp = "), "what « Send again » cannot write does not wait any more");
check(words.includes("if since != nil && !fits { showPartlyHere() }"), "« Send again » writes nothing and does not say why");
check(before(body(keyboard, "sendKeptAppWordsAgain("), "Self.writtenWithoutApp = Self.keptInApp?.number", "sendWordsAgain(words)") && /if !kept\.isEmpty && kept == Self\.writtenWithoutApp \{\n\s*Self\.keptInApp = nil\n\s*tellApp\("\/forget_kept"\)/.test(body(keyboard, "noticeAppDictation(")), "a dictation that was sent again is offered a second time");
check(/if Self\.kept\.waits \{\n\s*Self\.kept\.forget\(\)\n\s*\} else \{\n\s*Self\.keptInApp = nil/.test(body(keyboard, "forgetKeptDictation(")), "the cross takes away more than the dictation that is shown");

// 4. The keyboard closes.
const closes = body(keyboard, "leaveDictation(");
check(before(body(keyboard, "stopLifecycle("), "leaveDictation()", "rests()"), "the keyboard closes without a word");
const opens = body(keyboard, "startLifecycle(");
check(/if previous !== self \{\n\s*previous\?\.stopLifecycle\(\)\n[^}]*\}\n\s*Self\.onScreen = self\n/.test(opens) && count(keyboard, "Self.onScreen = self") === 1, "a keyboard takes the place of another one without closing it");
check(keyboard.includes("kept.onChange = { onScreen?.refreshDictationWaits() }") && before(opens, "Self.onScreen = self", "refreshDictationWaits()"), "the keyboard on the screen does not know that a dictation waits");
check(/Self\.keptInApp = \(kept, Self\.dictation\.written\.isEmpty \? live : Self\.dictation\.written, words, Self\.dictation\.field\)\n\s*Self\.dictation\.forget\(\)\n\s*isLiveFieldStreamActive = false/.test(body(keyboard, "noticeAppDictation(")), "the live words of a dictation that the app keeps are still expected");
const follows = body(keyboard, "followHostApp(");
check(/^\s*followHostApp\(\)$/m.test(body(keyboard, "viewDidLoad(")), "the keyboard does not follow its app");
check(/#selector\(hostLeaves\), name: \.NSExtensionHostDidEnterBackground/.test(follows) && /^\s*coordinator\.stopLifecycle\(\)$/m.test(body(keyboard, "hostLeaves(")), "the keyboard does not follow its app when it leaves the screen");
check(/#selector\(hostComesBack\), name: \.NSExtensionHostWillEnterForeground/.test(follows) && body(keyboard, "hostComesBack(").includes("coordinator.startLifecycle()"), "the keyboard does not follow its app when it comes back");
check(/^\s*coordinator\.stopLifecycle\(\)$/m.test(body(keyboard, "viewWillDisappear(")), "the microphone does not stop when the keyboard closes");
for (const name of ["configureAdaptivePolling(", "pollDaemonState(", "noticeField("]) {
  check(/guard isOnScreen/.test(body(keyboard, name)), `${name.slice(0, -1)} runs in a keyboard that is no longer on the screen`);
}
check(before(closes, "if Self.dictation.isPrivate {\n                cancelDirectInKeyboardDictation()", "keepRecording("), "what the keyboard heard is lost, or a password kept, when it closes");
check(/Self\.dictation\.closes\(\) != nil[\s\S]*darwinKeyboardCloses/.test(closes), "the app is not told that the keyboard closes");

// 5. The app.
check(before(body(daemon, "handleIPCConnection("), "isWholeIPCRequest(received)", "processIPCRequest("), "a request of the keyboard is read before it is all there");
const payloads = [...daemon.matchAll(/KaonaPendingInjection\(([\s\S]*?)\n?\s*\)\n/g)].map((m) => m[1]);
check(payloads.length === 5, `${payloads.length} texts for the keyboard instead of 5: say which dictation the new one comes from`);
check(payloads.filter((p) => !/dictation: (number|dictation)/.test(p)).join() === "text: finalRewrite", "a dictated text goes to the keyboard without its number");
check(/isPrivate: true/.test(body(daemon, "deliverSensitiveFieldDictation(")), "a password goes to the keyboard without its mark");
check(count(keyboard, "fromApp: true, live: payload.live ?? \"\",") === 1 && words.includes("Self.dictation.written : Self.asWrittenLive(live)\n") && words.includes("let began = isCurrent ? Self.dictation.field : nil\n") && (words.match(/written: written, began: began, since: since\)/g) ?? []).length === 2, "the final words that wait lose what the live ones left in the field");
const keep = body(daemon, "keepDictationUnderWay(");
const shared = read("Shared/KaonaSharedConfig.swift");
check(body(daemon, "deliverFinalDictationResult(").includes("dictation: number, live: number == dictationNumber ? liveWords : nil)") && daemon.includes('"pending_live": pending?.live ?? ""') && body(keyboard, "pendingInjection(in").includes('live: json["pending_live"] as? String'), "the live words don't come with the final ones");
check(keep.includes("keptDictation = (number, heard, writtenLive(heard))") && daemon.includes('"kept_live": keptDictation?.live ?? ""') && body(daemon, "sendKeptDictationAgain(").includes("liveWords = kept.live"), "the live words of a dictation that waits are not sent");
check(body(daemon, "writtenLive(").includes("mayBeInField && !isForPassword ? heard : \"\"") && count(daemon, "liveWords = writtenLive(") === 2 && (daemon.match(/\bliveWords = /g) ?? []).length === 6 && shared.includes("self.live = isPrivate ? nil : live"), "the live words of a password are sent");
check(before(keep, "!isForPassword, !isVoiceEditSession", "keepForRecovery("), "a password or a voice edit is kept");
check(!/transcribe|callRemote|callDirect/.test(keep), "a dictation that waits is sent somewhere");
check(body(daemon, "numberDictation(").includes("mayBeInField = keyboardSettings.liveFieldStreamingDictation") && daemon.includes("didSet { if keyboardSettings.liveFieldStreamingDictation { mayBeInField = true } }") && count(daemon, "mayBeInField = ") === 3, "live words that were never written in the field are looked for there, or those that were are not");
check(body(keyboard, "noticeField(").includes("Self.keptInApp = (number, written.isEmpty ? nil : written, livePartial, began)") && body(keyboard, "noticeAppDictation(").includes("if Self.keptInApp?.live == nil { Self.keptInApp?.live = live }") && again.includes("$0.live ?? (settings.liveFieldStreamingDictation ? Self.asWrittenLive($0.words) : \"\")"), "the keyboard does not hear from the app which live words are in the field");
const watch = body(daemon, "watchKeyboard(");
check(before(watch, "applicationState == .active", "timeIntervalSince(self.keyboardSeen ?? appLeft) > (self.keyboardSeen == nil ? Self.keyboardReturns : Self.keyboardSilence)"), "the keyboard's silence counts while the app it opened is in front");
check(body(daemon, "numberDictation(").includes("if forKeyboard { watchKeyboard() }") && watch.includes("self.keyboardIsGone()"), "the microphone can listen without end for a keyboard that never comes back");
check(/^\s*if isListeningForKeyboard \{ keyboardSeen = Date\(\) \}$/m.test(body(daemon, "keyboardIsThere(")), "the app does not see the keyboard");
check(before(body(daemon, "keyboardIsGone("), "isListeningForKeyboard, UIApplication.shared.applicationState != .active", "keepDictationUnderWay()"), "the microphone stops for a dictation that is not the keyboard's");

// 6. The field.
const field = body(keyboard, "kaonaDictatedField(");
check(field.includes("id: kaonaFieldId(of: proxy)"), "the field is read without its identifier");
check(before(body(keyboard, "kaonaFieldId("), `responds(to: NSSelectorFromString("documentIdentifier"))`, `value(forKey: "documentIdentifier") as? UUID`), "the identifier is read as if there were always one");
check(!/\.documentIdentifier/.test(keyboard), "documentIdentifier is read directly");
check(/isPassword: KaonaSharedConfig\.isSensitiveInputField\(\s*isSecureTextEntry: proxy\.isSecureTextEntry,\s*textContentTypeRaw: kaonaContentTypeRaw\(of: proxy\)\s*\)/.test(field), "a password field is not told from another one");
for (const [part, text] of [["type", 'type: "\\(kaonaContentTypeRaw(of: proxy) ?? "") \\(proxy.keyboardType?.rawValue ?? 0)"'], ["text", "before: proxy.documentContextBeforeInput"], ["text", "after: proxy.documentContextAfterInput"], ["place", "proxy.keyboardAppearance == .default ? .web : .app"], ["opening", "opening: KeyboardSessionCoordinator.openings"]]) {
  check(field.includes(text), `the ${part} of the field is not read`);
}
check(/if previous !== self \{[^}]*Self\.openings \+= 1/.test(opens), "the openings of the keyboard are not counted");

const notice = body(keyboard, "noticeField(");
check(before(notice, "if !Self.dictation.watchesField, !Self.closedWhileDictating, let id = proxyReadFieldId?(), id == Self.frontFieldId {", "let field = fieldInFront") && count(notice, "fieldInFront") === 1, "the text around the cursor is read again for each key");
check(/private var isBetweenFields: Bool \{\n\s*guard proxyReadFieldId\?\(\) == nil else/.test(keyboard), "the text around the cursor is read to know whether there is a field");
const sync = body(keyboard, "syncFromHostProxy(").replace(/\/\/.*/g, "");
check(!/documentContext|fieldInFront|proxyRead/.test(sync.slice(0, sync.indexOf("elapsedSinceKeystroke < 0.28"))), "a key pressed in a row reads the text around the cursor");

check(!/openMainApp/.test(body(keyboard, "startDirectInKeyboardDictation(")) && !/openMainApp/.test(body(keyboard, "triggerVoiceAction(")) && !/openMainApp/.test(body(keyboard, "askApp(")), "a dictation opens the app when the keyboard can make it");
check(/opts: AVAudioSession\.CategoryOptions = \[[^\]]*\.mixWithOthers/.test(shared), "the app stops the music when it records");

// 7. The words that wait.
check(keyboard.includes("kept.save = { keptWords.save($0) }") && opens.includes("Self.kept.opens(Self.dictationOrder, saved: { Self.keptWords.read() })"), "the words that wait end with the process, or last more than a day");
check(count(keyboard, "kept.keepSound(") === 2 && count(keyboard, "heard: recording.partial") === 2, "a sound waits without the words that were heard");
const keeps = keyboard.split("\n").filter((line) => /Self\.kept\.keep(Sound|Words|Written)\(/.test(line));
check(keeps.length === 4 && keeps.every((line) => /since: (since|Self\.dictation\.waitedSince)\)$/.test(line.trim())), "a dictation that waits again starts its day again");
check(/completeFileProtection/.test(rule) && /isExcludedFromBackup = true/.test(rule), "the words that wait can be read on a locked device, or leave it in a backup");

// 8. The app ends without a word.
const property = (src, name) => body(src.replaceAll(`static var ${name}:`, `static func ${name}:`), `${name}:`);
check(property(shared, "recordingState").includes("guard isFlowDaemonActive else { return \"idle\" }"), "a closed app is still believed to dictate");
check(property(shared, "isFlowDaemonReadyForBackgroundStart").includes("isStandbyMicWarmShared && isFlowDaemonActive"), "a closed app is still believed to have its microphone ready");
check(body(daemon, "ensureHeartbeatTimerRunning(").includes("withTimeInterval: 3.2, repeats: true"), "the app signs less often than the keyboard expects");
const poll = body(keyboard, "pollDaemonState(");
check(/^func [^\n]*\{\n\s*if isDirectKeyboardDictationActive \{ return \}/.test(poll) && before(poll, "if self.isDirectKeyboardDictationActive || !self.isOnScreen { return }", "self.appIsSilent(") && count(keyboard, "appIsSilent(") === 2, "the keyboard can end its own dictation when the app is closed");
const silent = body(keyboard, "appIsSilent(");
check(before(silent, "KaonaDictatingApp.isGone(", "Self.keptInApp = nil") && before(silent, "KaonaDictatingApp.isGone(", "KaonaSharedConfig.recordingState = \"idle\""), "a dictation ends while its app still gives signs of life");
check(/if !isPrivate, !isVoiceEditMode, !livePartial\.isEmpty \{[\s\S]*wordsCome\(words, of: Self\.dictation\.number, \.stopped, isPrivate: false, inHistory: false\)/.test(silent) && silent.includes("let isPrivate = Self.dictation.isPrivate || KaonaSharedConfig.dictationTargetIsSensitiveField"), "without its app, a password or a voice edit is written, or what was heard is lost");
check(/Self\.dictation\.forget\(\)\n\s*showNoDictation\(\)\n\s*showDirectFallbackToast\(/.test(silent) && !silent.includes("Self.dictation.ends()"), "the keyboard waits without end for a closed app, or the late words of one that was asleep are lost");

if (failures.length) {
  console.error(`check-dictation-rule: ${failures.length} problem(s)`);
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log("check-dictation-rule: OK (iOS keyboard and app)");
