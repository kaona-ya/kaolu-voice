// What the app says and asks about the Kaolu Account: the question on meetings and notes, the
// settings card, and the privacy sentences, compared with what the engine does. `npm test` runs it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

/** Bundles a small entry of ours and returns its exports. */
async function load(contents) {
  const out = await build({
    stdin: { contents, resolveDir: path.join(root, "src"), loader: "tsx" },
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic", logLevel: "silent",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty" },
  });
  const mod = { exports: {} };
  const { createRequire } = await import("node:module");
  new Function("module", "exports", "require", out.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
  return mod.exports;
}

const { TRANSLATIONS, translateKey, render, renderKeys, renderAccountData } = await load(`
  import { renderToStaticMarkup } from "react-dom/server";
  import { TRANSLATIONS, translateKey } from "./i18n/translations";
  import KeysOnlyHere from "./components/KeysOnlyHere";
  import { MeetingsNotesQuestionView } from "./components/MeetingsNotesQuestion";
  import { AccountDataQuestionView } from "./components/AccountDataQuestion";
  export { TRANSLATIONS, translateKey };
  export const renderAccountData = (lang, confirming) => renderToStaticMarkup(
    <AccountDataQuestionView
      t={(k, v) => translateKey(lang, k, v)} account="camille@example.com" confirming={confirming} busy={false} error={null}
      onKeep={() => {}} onFresh={() => {}} onConfirming={() => {}} btnSecondary="secondary"
    />
  );
  export const render = (lang) => renderToStaticMarkup(
    <MeetingsNotesQuestionView
      t={(k, v) => translateKey(lang, k, v)} account="camille@example.com" busy={false} error={null}
      onAnswer={() => {}} btnSecondary="secondary"
    />
  );
  export const renderKeys = (lang, names, vaultUnreadable = false) => renderToStaticMarkup(
    <KeysOnlyHere
      t={(k, v) => translateKey(lang, k, v)} names={names} vaultUnreadable={vaultUnreadable} busy={false}
      onSend={() => {}} textSecondary="secondary" btnSecondary="secondary"
    />
  );
`);

await test("the question names what goes, the account, and gives two plain answers", () => {
  for (const [lang, words] of [["en", ["meetings", "notes", "participants"]], ["fr", ["réunions", "notes", "participants"]]]) {
    const html = render(lang);
    for (const w of [...words, "camille@example.com"]) assert.ok(html.includes(w), `${lang}: « ${w} » missing`);
    const buttons = html.match(/<button[^>]*>/g) || [];
    assert.equal(buttons.length, 2, lang);
    // Same look for yes and no, and nothing is ticked or focused in advance.
    const cls = buttons.map((b) => b.match(/class="([^"]*)"/)[1]);
    assert.equal(cls[0], cls[1], `${lang}: one answer stands out`);
    assert.ok(!/autofocus|checked/i.test(html), lang);
    assert.ok(!html.includes("kaonaId."), `${lang}: untranslated key`);
  }
});

await test("the window shows the question, and the settings card writes the answer through its own route", () => {
  assert.ok(read("src/components/Dashboard.tsx").includes("<MeetingsNotesQuestion"));
  const card = read("src/components/KaonaIdCard.tsx");
  assert.ok(card.includes("answerMeetingsNotes("));
  for (const f of ["src/components/KaonaIdCard.tsx", "src/components/Dashboard.tsx", "src/components/MeetingsNotesQuestion.tsx"]) {
    const src = read(f);
    assert.ok(!/kaona_id_sync_(conferences|voiceprints)|sync_(conferences|voiceprints)/.test(src), f);
  }
});

await test("another account: the question names it, and erasing is asked once more", () => {
  for (const lang of Object.keys(TRANSLATIONS)) {
    const [asked, confirming] = [false, true].map((c) => renderAccountData(lang, c));
    const label = (key) => `>${translateKey(lang, key)}<`;
    for (const html of [asked, confirming]) {
      assert.ok(html.includes("camille@example.com"), lang);
      assert.ok(!/kaonaId\.|common\.|\{account\}/.test(html), `${lang}: raw text`);
      const cls = (html.match(/<button[^>]*>/g) || []).map((b) => b.match(/class="([^"]*)"/)[1]);
      assert.equal(cls.length, 2, lang);
      assert.equal(cls[0], cls[1], `${lang}: one answer stands out`);
    }
    assert.ok(asked.includes(label("kaonaId.other.keep")) && asked.includes(label("kaonaId.other.fresh")), lang);
    assert.ok(!asked.includes(label("kaonaId.other.freshConfirm")), lang);
    assert.ok(confirming.includes(label("kaonaId.other.freshConfirm")) && confirming.includes(label("common.cancel")), lang);
  }
  // Both answers send the settings of this computer, and the account wins where the two differ (kaona_id.py).
  for (const [lang, words] of [["en", ["settings", "sent", "those of the account win"]], ["fr", ["réglages", "envoyés", "ceux du compte l'emportent"]]]) {
    for (const key of ["kaonaId.other.keepWhat", "kaonaId.other.freshWhat"]) {
      for (const w of words) assert.ok(translateKey(lang, key).includes(w), `${lang} ${key}: « ${w} » missing`);
    }
  }
  assert.ok(read("src/components/Dashboard.tsx").includes("<AccountDataQuestion"));
  assert.ok(read("src/components/AccountDataQuestion.tsx").includes('"/api/kaona-id/account-data"'));
});

await test("deleting a meeting announces the other devices only when meetings are synced", () => {
  assert.match(read("src/components/Dashboard.tsx"), /account\.connected && account\.sync_meetings_notes/);
});

await test("no language promises that audio never leaves the computer, or that everything is blocked", () => {
  for (const [lang, table] of Object.entries(TRANSLATIONS)) {
    const privacy = table["settings.privacy.desc"];
    // The multimodal mode sends the recording to Gemini: the sentence has to say so.
    if (privacy) assert.ok(privacy.includes("Gemini"), `${lang}: settings.privacy.desc`);
    // Meetings are summarized with the same key, and the vision shortcut sends an image.
    const words = { en: [/meetings/, /image/], fr: [/réunions/, /image/], es: [/reuniones/, /imagen/] }[lang] || [];
    for (const w of words) assert.match(privacy, w, `${lang}: settings.privacy.desc`);
    const strict = table["adv.blocks100OfOutboundNetwork"];
    if (strict) assert.ok(!/100\s?%|%\s?100|0 octet/.test(strict), `${lang}: adv.blocks100OfOutboundNetwork`);
  }
  assert.ok(!/Air-Gapped|zéro requête/i.test(read("src/components/Dashboard.tsx")), "sidebar badge");
});

await test("the badge names the strict local mode, as its switch does, in every language", () => {
  const mode = {
    en: "strict local mode", fr: "local strict", es: "local estricto", de: "strikter lokalmodus", it: "locale rigorosa", pt: "local estrito",
    nl: "strikte lokale modus", pl: "tryb lokalny", tr: "yerel mod", ru: "строго локальный режим", ja: "厳格ローカルモード",
    zh: "严格本地模式", ko: "엄격 로컬 모드", ar: "الوضع المحلي الصارم", sv: "strikt lokalt läge",
  };
  assert.deepEqual(Object.keys(TRANSLATIONS).sort(), Object.keys(mode).sort());
  for (const [lang, name] of Object.entries(mode)) {
    const badge = TRANSLATIONS[lang]["adv.airGappedActive"];
    assert.ok(badge?.toLowerCase().includes(name), `${lang}: « ${badge} »`);
  }
});

await test("the account card says what always follows the account, and what stays on the computer", () => {
  for (const [lang, words] of [
    ["en", ["dictionary", "snippets", "styles", "settings"]],
    ["fr", ["dictionnaire", "snippets", "styles", "réglages"]],
  ]) {
    for (const key of ["kaonaId.desc", "kaonaId.privacyDesc"]) {
      const text = translateKey(lang, key).toLowerCase();
      for (const w of words) assert.ok(text.includes(w), `${lang} ${key}: « ${w} » missing`);
      assert.ok(!/by default|par défaut/.test(text), `${lang} ${key}`);
    }
    assert.match(translateKey(lang, "kaonaId.voiceStays"), lang === "en" ? /[Vv]oiceprints/ : /[Ee]mpreintes/);
  }
});

await test("the keys that stayed on this computer are listed by service, with one button to send them", () => {
  assert.equal(renderKeys("en", []), "");
  const seen = new Set();
  for (const lang of Object.keys(TRANSLATIONS)) {
    for (const unreadable of [false, true]) {
      const html = renderKeys(lang, ["GEMINI_API_KEY", "OPENAI_API_KEY"], unreadable);
      assert.ok(html.includes("Google Gemini, OpenAI"), `${lang}: services missing`);
      assert.ok(!/_API_KEY|kaonaId\.|\{names\}/.test(html), `${lang}: raw text`);
      assert.equal((html.match(/<button/g) || []).length, 1, lang);
      seen.add(html);
    }
  }
  assert.equal(seen.size, 2 * Object.keys(TRANSLATIONS).length, "two sentences, in each language");
  assert.match(renderKeys("fr", ["XAI_API_KEY"]), /seulement sur cet ordinateur\u00a0: xAI Grok\..*Envoyer au compte/);
  const card = read("src/components/KaonaIdCard.tsx");
  assert.ok(card.includes('call("/api/kaona-id/keys", { names: keysOnlyHere })'));
});

await test("the README describes the strict mode as the engine applies it", () => {
  const readme = read("../../README.md");
  assert.ok(!/tout accès au réseau|all network access/.test(readme));
  assert.match(readme, /réseau local reste ouvert/);
  assert.match(readme, /local network stays open/);
});

console.log(`\n${passed}/9 passed.`);
