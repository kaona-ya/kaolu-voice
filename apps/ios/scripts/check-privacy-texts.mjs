// What the iPhone app says about where voice and text go, compared with what the code does.
// Usage: node apps/ios/scripts/check-privacy-texts.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const problems = [];
const check = (ok, text) => { if (!ok) problems.push(text); };

const texts = read("Shared/KaonaLocalization.swift");
const block = (lang) =>
  texts.split("private static let table")[1].replaceAll("\r\n", "\n").split(`\n        .${lang}: [\n`)[1]?.split("\n        ]")[0] ?? "";
/** The values of a key in one language. */
const values = (key, lang) =>
  [...block(lang).matchAll(new RegExp(`"${key.replaceAll(".", "\\.")}": "((?:[^"\\\\]|\\\\.)*)"`, "g"))].map((m) => m[1]);
function say(key, en, fr, not = null) {
  const found = ["en", "fr"].flatMap((lang) => {
    const one = values(key, lang);
    check(one.length === 1, `${key} (${lang}): ${one.length} text(s), 1 expected`);
    return one.slice(0, 1);
  });
  for (const [i, want] of [en, fr].entries()) {
    for (const re of want) check(re.test(found[i] || ""), `${key} (${i ? "fr" : "en"}): ${re} missing`);
    if (not) check(!not.test(found[i] || ""), `${key} (${i ? "fr" : "en"}): says ${not}`);
  }
}

// Outside strict mode and password fields a recognition request is left as is: Apple may then use its servers.
const policy = read("Shared/KaonaNetworkGate.swift").split("func applyRecognitionPolicy")[1].split("\n    }")[0];
check(/guard isStrictMode \|\| onDeviceOnly else \{ return true \}/.test(policy), "the recognition policy changed: review these texts");

const staysHere = /dictations stay on your iPhone or go|dictées restent sur ton iPhone ou vont|dictation then stays|dictée reste alors/;
say("settings.privacy_note",
  [/Apple/, /servers/, /strict no-network mode/i, /Groq or Gemini/],
  [/Apple/, /serveurs/, /mode sans réseau strict/i, /Groq ou Gemini/], staysHere);
say("consent.cloud_message",
  [/Groq, Inc\./, /Google LLC/, /notes/, /meetings/, /speech recognition/],
  [/Groq, Inc\./, /Google LLC/, /notes/, /réunions/, /reconnaissance vocale/], staysHere);
// A password goes to none of them (check-sensitive-fields.mjs reads the code).
for (const [lang, promise] of [
  ["en", /into a password field is never sent to them/],
  ["fr", /champ de mot de passe ne leur est jamais envoyé/],
  ["de", /in ein Passwortfeld diktierst, wird nie an sie gesendet/],
  ["ar", /في حقل كلمة مرور لا يُرسل إليهما أبدًا/],
]) check(promise.test(values("consent.cloud_message", lang)[0] || ""), `consent.cloud_message (${lang}): ${promise} missing`);
say("consent.cloud_toggle_hint", [/audio/i, /meetings/, /notes/], [/audio/i, /réunions/, /notes/]);

// No API key comes from the account.
check(!/speech\/keys/.test(read("Shared/KaonaIdClient.swift")), "KaonaIdClient: API keys go through the account");
say("settings.kaona_id.desc", [/dictionary/, /only if you agree/], [/dictionnaire/, /que si tu es d’accord/], /API/);
const wrist = read("KaonaSpeechWatch/KaonaSpeechWatchApp.swift");
check(!/speech\/keys/.test(wrist), "the watch takes API keys from the account");
check(/if !defaults\.bool\(forKey: Self\.accountKeyRemovedKey\) \{\s*defaults\.removeObject\(forKey: "kaona_gemini_api_key"\)/.test(wrist), "the watch keeps the Gemini key copied from the account");
for (const key of ["pair_title", "need_key"]) {
  for (const [, text] of wrist.matchAll(new RegExp(`"${key}": "([^"]*)"`, "g"))) {
    check(!(/Kaolu Account/.test(text) && /API|transcri/i.test(text)), `watch ${key}: says that Kaolu Account brings a key: ${text}`);
  }
}

// Other devices reach the memory through the account, and only what the person syncs.
say("memory.desc", [/if you sync/], [/si tu le synchronises/]);
say("memory.empty_corpus", [/dictate/i], [/dicte/i], /Sign in to Kaolu Account or|Connecte ton Compte Kaolu ou/);

// iOS shows these when it asks for the permission.
for (const target of ["KaonaSpeechApp", "KaonaSpeechKeyboard", "KaonaSpeechShareExtension"]) {
  const reason = read(`${target}/Info.plist`).match(/NSSpeechRecognitionUsageDescription<\/key>\s*<string>([^<]*)/)?.[1] || "";
  check(/Apple speech recognition/.test(reason), `${target}: the permission text does not name Apple speech recognition`);
  check(!/on-device|privately|offline/i.test(reason), `${target}: the permission text promises on-device recognition`);
}

console.log("=== iOS: privacy texts ===");
if (problems.length) {
  console.log(`\n✗ ${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join("\n")}`);
  process.exit(1);
}
console.log("✓ the texts say where voice and text go");
