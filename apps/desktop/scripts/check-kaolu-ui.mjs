/* The shared interface kit (vendor/kaolu-ui) in Kaolu Voice: loaded once and never changed, one page
   of settings in the order common to the Kaolu apps, the sidebar, the code of the account in
   circles, the same texts in the 15 languages and no name of another publisher's app. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const file = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const read = (rel) => fs.readFileSync(file(rel), "utf8").replace(/\r\n/g, "\n");
const KIT = {
  "kaolu-ui.js": "1eb2623a5de1abf13fa03906eb60df33efd4b28eeec7daf832bf7e8a2e473d36",
  "kaolu-ui.css": "63f13614e0e2825d6cfc2cfa1b9b937e7851951ca926482e3313a01ad5f72d99",
};
let passed = 0;
let total = 0;
async function test(name, fn) {
  total++;
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}
async function load(rel) {
  const out = await build({ entryPoints: [file(rel)], bundle: true, write: false, platform: "node", format: "cjs", logLevel: "silent" });
  const mod = { exports: {} };
  new Function("module", "exports", out.outputFiles[0].text)(mod, mod.exports);
  return mod.exports;
}

const dashboard = read("../src/components/Dashboard.tsx");
const page = dashboard.slice(dashboard.indexOf('<div className="ku-set vk-set" ref={settingsPage}>'));

await test("the kit is one version, copied as it is and loaded once, after the styles of the app", () => {
  const kit = "../../../vendor/kaolu-ui";
  assert.deepEqual(fs.readdirSync(file(kit)), ["1.0.2"]);
  assert.match(read("../../../.gitattributes"), /^vendor\/kaolu-ui\/\*\* -text$/m);
  const sums = Object.fromEntries(
    ["kaolu-ui.js", "kaolu-ui.css"].map((f) => [f, createHash("sha256").update(fs.readFileSync(file(`${kit}/1.0.2/${f}`))).digest("hex")])
  );
  assert.deepEqual(sums, KIT, "a copy of the kit was changed: make a new version instead");
  const main = read("../src/main.tsx");
  const order = ['"./index.css"', "kaolu-ui.js", "kaolu-ui.css", '"./kaolu.css"'].map((x) => main.indexOf(x));
  assert.ok(order.every((x, i) => x > (i ? order[i - 1] : 0)), String(order));
  assert.equal(main.split("window.KaoluUI.tips()").length, 2, "help bubbles are started once");
  assert.match(main, /=== "dashboard"\) \{\s*window\.KaoluUI\.setWindowStyle/, "the pill and the other windows keep their look");
});

await test("Settings: one page, in the common order, the bug report last", () => {
  const order = [
    'id="launch"', 'id="language"', 'id="theme"', 'id="window"', 'id="accent"', 'id="animated-background"',
    't("ku.dictation")', 't("ku.general")', 'data-setting="account"', 'id="shortcuts"', 't("ku.updates")', 'className="ku-set__last"',
  ].map((x) => page.indexOf(x));
  assert.ok(order.every((x, i) => x > (i ? order[i - 1] : 0)), String(order));
  assert.ok(!/<Segmented/.test(page.slice(0, order.at(-1))), "tabs in the settings");
  // What opens a line of the page names a line that exists.
  const lines = new Set([...page.matchAll(/(?:\bid|data-setting)="([a-z-]+)"/g)].map((m) => m[1]));
  const asked = [...dashboard.matchAll(/openSetting\("([^"]+)"\)/g)].map((m) => m[1]);
  const tour = [...read("../src/components/OnboardingTour.tsx").matchAll(/tab: "settings", section: "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(asked.length >= 3 && tour.length >= 1, "no link to a line of the settings found");
  for (const id of [...asked, ...tour]) assert.ok(lines.has(id), `no line « ${id} » in the settings`);
});

await test("the pairing and the heavy cards exist only while their line is unfolded", () => {
  assert.match(read("../src/components/KaoluUi.tsx"), /\{open && <div className="ku-fold__in">/);
  for (const card of ["MobilePairingSettings", "McpSettings", "HardwareModelsSettings", "VaultSettings"]) {
    const at = page.indexOf(`<${card}`);
    assert.ok(at > 0 && page.lastIndexOf("<SetFold", at) > page.lastIndexOf("</SetFold>", at), card);
  }
});

await test("the wheels turn without a sound, the theme shows while it turns", () => {
  const wheels = read("../src/components/KaoluUi.tsx");
  assert.ok(!/play|sound|KaonaSons/i.test(wheels));
  assert.match(page, /onTick=\{showKaonaTheme\}\s*onChange=\{selectKaonaTheme\}/);
});

await test("sidebar: folded with the mouse, Settings, ? and Quit at the bottom", () => {
  const side = read("../src/components/VoiceSidebar.tsx");
  assert.ok(side.includes("kit.sidebar(") && side.includes("kit.foot(") && side.includes("kit.guideKey("));
  const order = ["ku-foot__settings", "ku-foot__help", "ku-foot__quit"].map((x) => side.indexOf(x));
  assert.ok(order[0] > 0 && order[1] > order[0] && order[2] > order[1]);
  assert.ok(!/PanelLeft|side\.collapse/.test(side + dashboard), "a button that folds the sidebar");
  assert.match(dashboard, /onQuit=\{\(\) => window\.kaonaElectron\?\.quitApp\(\)\}/);
});

await test("the code of the account is typed in the circles of the kit", () => {
  const card = read("../src/components/KaonaIdCard.tsx");
  assert.ok(card.includes("<KuCode") && !card.includes('placeholder="123456"'));
});

await test("accents: Kaolu and the ones of the other apps, one of them the colour of the theme", async () => {
  const { ACCENT_CHOICES } = await load("../src/accentColor.ts");
  assert.equal(ACCENT_CHOICES.find((a) => a.id === "kaolu")?.hex, "#c4a8ff");
  assert.equal(ACCENT_CHOICES[0].hex, "");
  assert.equal(new Set(ACCENT_CHOICES.map((a) => a.id)).size, ACCENT_CHOICES.length);
});

await test("15 languages: no name of another publisher's app, except where it says who gets the data", async () => {
  const names = /Wispr|Discord|Claude|Antigravity|\bCursor (?:read|lire)|NVIDIA|Notion|Figma|\bZoom\b|\bTeams\b|WhatsApp|\bOBS\b|Slack|WeSpeaker|GTCRN|Superwhisper|Spotify/;
  const { TRANSLATIONS } = await load("../src/i18n/translations.ts");
  const screens = await load("../src/i18n/screenStrings.ts");
  const shell = await load("../src/i18n/shellStrings.ts");
  let seen = 0;
  for (const table of [TRANSLATIONS, ...Object.values(screens), ...Object.values(shell)]) {
    for (const [lang, strings] of Object.entries(table)) {
      for (const [key, text] of Object.entries(typeof strings === "string" ? { [lang]: strings } : strings || {})) {
        if (typeof text !== "string") continue;
        seen++;
        assert.ok(!names.test(text), `${lang} ${key} : ${text}`);
      }
    }
  }
  assert.ok(seen > 9000, `${seen} texts read`);
});

console.log(`\n${passed}/${total} passed.`);
