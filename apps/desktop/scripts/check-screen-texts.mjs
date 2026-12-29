// Every text of the screens comes from the language tables: no sentence written in a component, every key read by
// a component exists, and each of the 15 languages has its own version with the same variables. `npm test` runs it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const LANGS = ["en", "fr", "es", "de", "it", "pt", "nl", "pl", "tr", "ru", "ar", "sv", "ja", "ko", "zh"];

let passed = 0;
let total = 0;
function test(name, fn) {
  total++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const files = [
  ...fs.readdirSync(path.join(SRC, "components")).filter((f) => f.endsWith(".tsx")).map((f) => `components/${f}`),
  "main.tsx",
  "App.tsx",
];
const parse = (rel) =>
  ts.createSourceFile(rel, fs.readFileSync(path.join(SRC, rel), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

// Read on screen or by a screen reader.
const TEXT_ATTRIBUTES = new Set(["title", "placeholder", "aria-label", "alt", "ariaLabel", "label", "data-rail-tip"]);
// Accents and French function words: never in a name, a unit or a shortcut.
const FRENCH = /[«»œàâçèéêëîïôùû]|\b(?:le|la|les|des|une|avec|pour|dans|sur|vous|votre|ton|tes|cette|aucun|aucune|réunion|annuler|du|au|cliquer|clique)\b/i;
// A sentence: two words of at least three letters, or one capitalised word of at least four.
const ENGLISH = /\p{L}{3,}[ ,.:'’-]+\p{L}{3,}|^\p{Lu}\p{Ll}{3,}$/u;
// Languages are listed under their own names, codes included.
const LANGUAGE_NAME = /^(?:[A-Z]{2}(?:\+[A-Z]{2})? · )/;
// Products, models, devices and file formats keep their names.
const PROPER = /^(?:Kaona|Kaolu|Speak|Google|Gemini|xAI|Grok|DeepSeek|Anthropic|Claude|OpenAI|GPT|Whisper|Parakeet|NVIDIA|CUDA|Discord|Spotify|Markdown|Perplexity|Antigravity|Ollama|Groq|Mistral|Wispr|Flow|Tailscale|WeSpeaker|QR|API)\b|^Studio Voice$|^(?:Small|Base) Int8 |^python -m /;

function writtenTexts(rel, isWritten) {
  const source = parse(rel);
  const found = [];
  const look = (node, raw) => {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!/\p{L}|[«»]/u.test(text) || LANGUAGE_NAME.test(text) || !isWritten(text)) return;
    found.push(`${rel}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${text.slice(0, 80)}`);
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) look(node, node.text);
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const parent = node.parent;
      const inAttribute = ts.isJsxAttribute(parent) && TEXT_ATTRIBUTES.has(parent.name.getText());
      const inChild = ts.isConditionalExpression(parent) && ts.isJsxExpression(parent.parent) && !ts.isJsxAttribute(parent.parent.parent);
      if (inAttribute || inChild) look(node, node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("no French sentence written in a screen", () => {
  assert.deepEqual(files.flatMap((f) => writtenTexts(f, (s) => FRENCH.test(s))), []);
});

test("no English sentence written in a screen", () => {
  assert.deepEqual(files.flatMap((f) => writtenTexts(f, (s) => ENGLISH.test(s) && !PROPER.test(s))), []);
});

/** The object literals of a table file, by variable name (or by language inside SCREEN_STRINGS). */
function tables() {
  const source = ts.createSourceFile("t.ts", fs.readFileSync(path.join(SRC, "i18n/screenStrings.ts"), "utf8"), ts.ScriptTarget.Latest, true);
  const entries = (obj) => new Map(obj.properties.map((p) => [p.name.text, p.initializer.text]));
  const out = {};
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText() === "SCREEN_EN") out.en = entries(node.initializer);
    if (ts.isVariableDeclaration(node) && node.name.getText() === "SCREEN_STRINGS")
      for (const p of node.initializer.properties) if (ts.isObjectLiteralExpression(p.initializer)) out[p.name.getText()] = entries(p.initializer);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}
const TABLES = tables();

test("the 15 languages have every key, with the same variables and line breaks", () => {
  assert.deepEqual(Object.keys(TABLES).sort(), [...LANGS].sort());
  const variables = (s) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
  for (const lang of LANGS) {
    assert.deepEqual([...TABLES[lang].keys()].sort(), [...TABLES.en.keys()].sort(), lang);
    for (const [key, english] of TABLES.en) {
      const text = TABLES[lang].get(key);
      assert.ok(text.trim(), `${lang} ${key} is empty`);
      assert.equal(variables(text), variables(english), `${lang} ${key}`);
      assert.equal(text.split("\n").length, english.split("\n").length, `${lang} ${key}`);
    }
  }
});

test("French, German and Arabic have every text of the app", () => {
  const source = ts.createSourceFile("t.ts", fs.readFileSync(path.join(SRC, "i18n/translations.ts"), "utf8"), ts.ScriptTarget.Latest, true);
  const keysOf = {};
  const visit = (node) => {
    const name = ts.isVariableDeclaration(node) && /^([A-Z]{2})_STRINGS$/.exec(node.name.getText());
    if (name) {
      let value = node.initializer;
      while (!ts.isObjectLiteralExpression(value)) value = value.expression;
      keysOf[name[1]] = new Set(value.properties.filter(ts.isPropertyAssignment).map((p) => p.name.text));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const lang of ["FR", "DE", "AR"]) assert.deepEqual([...keysOf.EN].filter((k) => !keysOf[lang].has(k)), [], lang);
});

test("a language written in its own alphabet has no text left in English", () => {
  const ALPHABET = { ru: /\p{Script=Cyrillic}/u, ar: /\p{Script=Arabic}/u, ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u, ko: /\p{Script=Hangul}/u, zh: /\p{Script=Han}/u };
  for (const [lang, own] of Object.entries(ALPHABET))
    for (const [key, text] of TABLES[lang])
      if (/\p{Ll}{4,}/u.test(TABLES.en.get(key).replace(/\{\w+\}/g, "")) && TABLES.en.get(key) !== "Markdown")
        assert.ok(own.test(text), `${lang} ${key}: ${text}`);
});

test("the screens say « meeting », never « conference » or « take »", () => {
  for (const [key, text] of TABLES.en) assert.ok(!/\bconference|\btakes?\b/i.test(text), `en ${key}: ${text}`);
  for (const [key, text] of TABLES.fr) assert.ok(!/conf[ée]rence/i.test(text), `fr ${key}: ${text}`);
});

test("no name of an internal part in a text or a screen", () => {
  const INTERNAL = /UIPI|\bUAC\b|PBKDF2|faster-whisper|VRAM|\bMCP\b/;
  for (const file of ["i18n/translations.ts", "i18n/screenStrings.ts"]) {
    const lines = fs.readFileSync(path.join(SRC, file), "utf8").split("\n");
    assert.deepEqual(lines.filter((l) => [...l.matchAll(/": "((?:[^"\\]|\\.)*)"/g)].some((t) => INTERNAL.test(t[1]))), [], file);
  }
  assert.deepEqual(files.flatMap((f) => writtenTexts(f, (t) => INTERNAL.test(t))), []);
});

test("what an assistant can do with the app is what the app offers it", () => {
  const texts = fs.readFileSync(path.join(SRC, "i18n/translations.ts"), "utf8").match(/"adv\.giveAntigravityClaudeCodeOr": ".*"/g);
  assert.equal(texts.length, LANGS.length);
  const server = fs.readFileSync(path.join(SRC, "../../../engine/mcp_server.py"), "utf8");
  assert.ok(!/"name": "\w*(speak|say|alert)\w*"/.test(server));
  const ALOUD = /aloud|voix haute|voz alta|\blaut\b|alta voce|hardop|na głos|sesli|вслух|音声で|朗读|소리 내어|بصوت|högt/;
  for (const text of texts) assert.ok(!ALOUD.test(text), text);
});

test("the field that adds a person is as wide as its text", () => {
  const field = /<input(?:(?!\/>)[\s\S])*meet\.personAdd(?:(?!\/>)[\s\S])*\/>/.exec(fs.readFileSync(path.join(SRC, "components/Dashboard.tsx"), "utf8"))[0];
  assert.match(field, /\[field-sizing:content\]/);
  assert.ok(!/[ `]w-\d/.test(field), "fixed width");
});

console.log(`check-screen-texts: ${passed}/${total}`);
