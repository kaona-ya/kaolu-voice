// Microsoft Store (MSIX) build of Kaolu Voice: package identity, Store assets and the guards
// that keep the Store build off kaona-api, the UIPI bridge and the Startup folder.
// `npm test` runs it; engine/tests/test_windows_store.py
// covers the engine side.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const pkg = JSON.parse(read("../package.json"));

test("appx: Kaonaya.KaonaFlow by Kaonaya, runFullTrust only, no auto-launch", () => {
  const a = pkg.build.appx;
  assert.equal(a.identityName, "Kaonaya.KaonaFlow");
  assert.equal(a.applicationId, "KaonaFlow");
  assert.equal(a.displayName, "Kaolu Voice");
  assert.equal(a.publisher, "CN=Kaonaya");
  assert.equal(a.publisherDisplayName, "Kaonaya");
  assert.deepEqual(a.capabilities, ["runFullTrust"]);
  assert.equal(a.addAutoLaunchExtension, false);
  assert.match(a.artifactName, /_x64\.msix$/);
  // The prepackaged app's exe keeps its historic name.
  assert.equal(pkg.build.win.executableName, "Kaolu Voice");
  assert.match(pkg.scripts["dist:msix"], /build_win_release\.ps1 -SkipInstaller -SkipZip && node scripts\/build-msix\.mjs$/);
});

test("Store assets: 6 logos at 100 % and 200 %, right sizes", () => {
  const sizes = { StoreLogo: [50, 50], Square44x44Logo: [44, 44], SmallTile: [71, 71], Square150x150Logo: [150, 150], Wide310x150Logo: [310, 150], LargeTile: [310, 310] };
  for (const [name, [w, h]] of Object.entries(sizes)) {
    for (const [suffix, k] of [["", 1], [".scale-200", 2]]) {
      const buf = fs.readFileSync(new URL(`../build/appx/${name}${suffix}.png`, import.meta.url));
      assert.equal(buf.readUInt32BE(16), w * k, `${name}${suffix} width`);
      assert.equal(buf.readUInt32BE(20), h * k, `${name}${suffix} height`);
    }
  }
});

test("Store assets: transparent icons, with the unplated forms for the taskbar", () => {
  assert.equal(pkg.build.appx.backgroundColor, "transparent");
  for (const size of [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]) {
    for (const form of ["", "_altform-unplated", "_altform-lightunplated"]) {
      const name = `Square44x44Logo.targetsize-${size}${form}.png`;
      const buf = fs.readFileSync(new URL(`../build/appx/${name}`, import.meta.url));
      assert.equal(buf.readUInt32BE(16), size, `${name} width`);
      assert.equal(buf[25], 6, `${name} has transparency`);
    }
  }
});

test("build-msix: prepackaged win-unpacked, own output folder, no UIPI bridge exe", () => {
  const s = read("./build-msix.mjs");
  assert.match(s, /prepackaged: STAGE/);
  assert.match(s, /KaonaUipiBridge\.exe/);
  assert.match(s, /const OUT = path\.join\(RELEASE, "msix"\)/);
  assert.match(s, /KAONA_MSIX_IDENTITY_NAME/);
  assert.match(s, /KAONA_MSIX_PUBLISHER/);
});

test("installer script: -SkipInstaller builds no NSIS setup", () => {
  const ps = read("../../../installer/build_win_release.ps1");
  assert.match(ps, /\[switch\]\$SkipInstaller = \$false/);
  assert.match(ps, /if \(\$SkipInstaller\) \{[\s\S]*?\} elseif \(\$MakensisCandidates\.Count -gt 0\) \{/);
});

test("main: Store flag from process.windowsStore, passed to the engine, no quit-request watcher", () => {
  const m = read("../electron/main.cjs");
  assert.match(m, /Boolean\(process\.windowsStore\)/);
  assert.match(m, /if \(IS_WINDOWS_STORE\) childEnv\.KAONA_WINDOWS_STORE = "1";\s*else delete childEnv\.KAONA_WINDOWS_STORE;/);
  assert.match(m, /if \(process\.platform !== "win32" \|\| IS_WINDOWS_STORE\) return;/);
  assert.match(m, /ipcMain\.on\("kaona-flow:platform-info-sync"/);
});

const { MARKER, resolvePaths, storeLocalFolder } = require("../electron/app-paths.cjs");
const { migrate } = require("../electron/legacy-migration.cjs");

test("store folder: real path of the package's own data, null outside a package", () => {
  const env = { LOCALAPPDATA: "C:\\Users\\user\\AppData\\Local" };
  const own = `${env.LOCALAPPDATA}\\Packages\\Example.App_abc123def456g`;
  const at = (execPath, there = true) => storeLocalFolder({ execPath, env, fsx: { existsSync: (p) => there && p === own } });
  assert.equal(at("C:\\Program Files\\WindowsApps\\Example.App_2.0.1.0_x64__abc123def456g\\app\\App.exe"), `${own}\\LocalCache\\Local`);
  assert.equal(at("X:\\Program Files\\WindowsApps\\Example.App_2.0.1.0_x64__abc123def456g\\app\\App.exe"), `${own}\\LocalCache\\Local`);
  assert.equal(at("C:\\Program Files\\WindowsApps\\Example.App_2.0.1.0_x64__abc123def456g\\app\\App.exe", false), null);
  assert.equal(at("C:\\Users\\user\\AppData\\Local\\Programs\\App\\App.exe"), null);
});

// `local` stands for %LOCALAPPDATA% as the package sees it, `own` for its real folder.
function storeProfile(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "voice-store-"));
  const local = path.join(home, "Local");
  const own = path.join(home, "Own");
  const put = (base, rel, text = "x") => {
    fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
    fs.writeFileSync(path.join(base, rel), text);
  };
  const has = (rel) => fs.existsSync(path.join(own, "KaoluVoice", rel));
  const opts = { platform: "win32", home, appData: path.join(home, "Roaming"), env: { LOCALAPPDATA: local }, storeLocal: own };
  try {
    fn({ local, own, put, has, opts });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}
const database = (base, text) => {
  const file = path.join(base, "KaoluVoice", "runtime", "data", "kaona_flow.sqlite");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new (require("node:sqlite").DatabaseSync)(file);
  db.exec("CREATE TABLE IF NOT EXISTS t (v TEXT)");
  if (text) db.prepare("INSERT INTO t VALUES (?)").run(text);
  const rows = db.prepare("SELECT v FROM t").all().map((r) => r.v);
  db.close();
  return rows;
};

test("store data: a new user works in the package's real folder", () => {
  storeProfile(({ own, has, opts }) => {
    const vault = path.join(own, "KaoluVoice");
    assert.equal(resolvePaths(opts).vault, vault);
    assert.equal(migrate(opts), "fresh");
    assert.ok(has(MARKER));
    const after = resolvePaths(opts);
    assert.deepEqual([after.vault, after.token, after.former], [vault, vault, false]);
  });
});

test("store data: what the app from the site left is copied once, never moved", () => {
  storeProfile(({ local, own, put, has, opts }) => {
    put(local, `KaoluVoice/${MARKER}`, "{}");
    put(local, "KaoluVoice/models/a.bin");
    put(local, "KaoluVoice/runtime/engine/main.py");
    put(path.join(opts.appData, "Kaolu Voice"), "Preferences", "kept");
    database(local, "dictated");
    assert.deepEqual([resolvePaths(opts).vault, resolvePaths(opts).former], [path.join(local, "KaoluVoice"), true]);
    assert.equal(migrate(opts), "migrated");
    assert.deepEqual(database(own), ["dictated"]);
    assert.ok(has("models/a.bin") && has("runtime/engine-consent.txt") && !has("runtime/engine"));
    assert.ok(fs.existsSync(path.join(local, "KaoluVoice/runtime/engine/main.py")));
    assert.equal(fs.readFileSync(path.join(opts.appData, "Kaolu Voice", "Preferences"), "utf8"), "kept");
    assert.equal(resolvePaths(opts).vault, path.join(own, "KaoluVoice"));
    database(local, "later");
    assert.equal(migrate(opts), "done");
    assert.deepEqual(database(own), ["dictated"]);
  });
});

test("store data: a package already started before its engine ever ran still takes the data", () => {
  storeProfile(({ local, own, put, opts }) => {
    put(own, `KaoluVoice/${MARKER}`, "{}");
    database(local, "dictated");
    assert.equal(migrate(opts), "migrated");
    assert.deepEqual(database(own), ["dictated"]);
  });
});

test("store data: an older name is read where the package sees it", () => {
  storeProfile(({ local, has, put, opts }) => {
    put(local, "KaonaSpeech/models/a.bin");
    assert.equal(migrate(opts), "migrated");
    assert.ok(has("models/a.bin") && has(MARKER));
  });
});

test("main: real folder given to uv and to the engine in the Store build only", () => {
  const m = read("../electron/main.cjs");
  assert.match(m, /const STORE_LOCAL = process\.platform === "win32" && process\.windowsStore \? storeLocalFolder\(\) : null;/);
  assert.match(m, /STORE_LOCAL \? \{ UV_CACHE_DIR: path\.join\(ENGINE_ROOT, "uv-cache"\) \}/);
  assert.match(m, /if \(STORE_LOCAL\) childEnv\.KAONA_VAULT_DIR = PATHS\.vault;\s*else delete childEnv\.KAONA_VAULT_DIR;/);
});

function loadPreload(sendSync) {
  let exposed = null;
  const realLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "electron") {
      return {
        contextBridge: { exposeInMainWorld: (_k, v) => { exposed = v; } },
        ipcRenderer: { sendSync, invoke: () => Promise.resolve(), send: () => {}, on: () => {}, removeListener: () => {} },
      };
    }
    return realLoad.call(this, request, ...rest);
  };
  try {
    delete require.cache[require.resolve("../electron/preload.cjs")];
    require("../electron/preload.cjs");
  } finally {
    Module._load = realLoad;
  }
  return exposed;
}

test("preload: windowsStore from the main process, false when unknown", () => {
  assert.equal(loadPreload((ch) => (ch === "kaona-flow:platform-info-sync" ? { windowsStore: true } : null)).windowsStore, true);
  assert.equal(loadPreload(() => ({ windowsStore: false })).windowsStore, false);
  assert.equal(loadPreload(() => undefined).windowsStore, false);
  assert.equal(loadPreload(() => { throw new Error("no handler"); }).windowsStore, false);
});

test("renderer: no update check, no UIPI bridge, no start-up switch in the Store build", () => {
  const d = read("../src/components/Dashboard.tsx");
  const s = read("../src/components/SettingsAdvancedCards.tsx");
  assert.match(d, /const handleCheckUpdate = async \(\) => \{\s*\/\/[^\n]*\n\s*if \(IS_WINDOWS_STORE\) return;/);
  assert.match(d, /IS_WINDOWS_STORE \? t\("settings\.storeManaged"\)/);
  assert.match(d, /\{!IS_WINDOWS_STORE && \(\s*<button[^\n]*onClick=\{handleCheckUpdate\}/);
  assert.match(d, /\{IS_WINDOWS_STORE \? \(\s*\/\/[^\n]*\n\s*<SetRow[^\n]{0,160}settings\.storeStartup/);
  for (const h of ["handleToggleUipi", "handleUpdateUipi"]) {
    assert.match(s, new RegExp(`const ${h} = async \\(\\) => \\{\\s*if \\(IS_WINDOWS_STORE\\) return;`), h);
  }
  assert.match(s, /if \(!IS_WIN\) return null;[\s\S]{0,120}if \(IS_WINDOWS_STORE\) return <SetRow[^\n]*adv\.uipiStoreUnavailable/);
  assert.match(s, /if \(IS_WIN && !IS_WINDOWS_STORE\) apiFetch<UipiBridgeStatus>/);
});

test("15 languages: the Store texts", () => {
  const t = read("../src/i18n/translations.ts");
  for (const key of ["settings.storeManaged", "settings.storeVersion", "settings.storeStartup", "adv.uipiStoreUnavailable"]) {
    assert.equal(t.split(`"${key}":`).length - 1, 15, key);
  }
  assert.match(t, /"settings\.storeManaged": "Updated by the Microsoft Store"/);
  assert.match(t, /"settings\.storeManaged": "Mis à jour par le Microsoft Store"/);
});

console.log(`\n${passed}/${passed} passed.`);
