// The texts of the iPhone app: complete in English, French, German and Arabic, and written for everyone.
// Usage: node apps/ios/scripts/check-screen-texts.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const problems = [];
const check = (ok, text) => { if (!ok) problems.push(text); };

const source = fs.readFileSync(path.join(root, "Shared/KaonaLocalization.swift"), "utf8").replaceAll("\r\n", "\n");
const table = source.slice(source.indexOf("private static let table:"));
/** The texts of a language, by key. */
function texts(lang) {
  const block = table.split(`\n        .${lang}: [\n`)[1]?.split("\n        ]")[0] ?? "";
  const pairs = [...block.matchAll(/^\s*"([\w.]+)": "((?:[^"\\]|\\.)*)"/gm)];
  const seen = new Set();
  for (const [, key] of pairs) {
    check(!seen.has(key), `${lang}: ${key} is there twice`);
    seen.add(key);
  }
  return new Map(pairs.map(([, key, text]) => [key, text]));
}
const en = texts("en");
check(en.size > 400, `only ${en.size} English texts were read`);

const holes = (text) => [...text.matchAll(/\{\d\}|%[@d]/g)].map((m) => m[0]).sort().join(" ");
const all = { en, fr: texts("fr"), de: texts("de"), ar: texts("ar") };
for (const [lang, map] of Object.entries(all)) {
  for (const key of en.keys()) check(map.has(key), `${lang}: ${key} is missing`);
  for (const [key, text] of map) {
    check(en.has(key), `${lang}: ${key} has no English text`);
    check(holes(text) === holes(en.get(key) ?? ""), `${lang}: ${key} does not have the same values as in English`);
    check(!/[\u{1F000}-\u{1FAFF}\u2713\u2714\u23E9-\u23F3\u2328\u26A1]/u.test(text), `${lang}: ${key} has a symbol drawn in the text`);
  }
}
for (const [key, text] of all.fr) {
  // The formal style is the one that says « vous ».
  check(key === "style.formal_hint" || !/(?<!rendez-)\b(vous|votre|vos)\b/i.test(text), `fr: ${key} says « vous »`);
}

// Every text asked for exists, and none is written in two languages in the middle of the code.
for (const dir of ["KaonaSpeechApp", "KaonaSpeechKeyboard", "KaonaSpeechShareExtension", "Shared"]) {
  for (const name of fs.readdirSync(path.join(root, dir))) {
    if (!name.endsWith(".swift") || name === "KaonaLocalization.swift") continue;
    const code = fs.readFileSync(path.join(root, dir, name), "utf8");
    for (const [, key] of code.matchAll(/KaonaL10n\.tr\("([\w.]+)"/g)) {
      check(en.has(key) || source.includes(`"${key}":`), `${name}: ${key} does not exist`);
    }
    // Instructions for the language model, and a list of names of its own.
    if (["KaonaSmartReplyEngine.swift", "KaonaMemoryEngine.swift", "KaonaPogoSearchCatalog.swift"].includes(name)) continue;
    for (const [pair] of code.matchAll(/== \.fr\)?\s*\?\s*"[^"\n]{3,}"\s*:\s*"[^"\n]{3,}"/g)) {
      check(/"fr[-_+]/.test(pair), `${name}: a text is written in French and English in the code: ${pair.slice(0, 70)}`);
    }
  }
}

console.log("=== iOS: screen texts ===");
if (problems.length) {
  console.log(`\n✗ ${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`✓ ${en.size} texts, complete in English, French, German and Arabic`);
