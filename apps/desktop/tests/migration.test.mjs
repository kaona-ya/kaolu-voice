// Data kept under a former name: copied, checked, never deleted; the former folders stay in use
// until the copy is complete.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const paths = require("../electron/app-paths.cjs");
const { migrate } = require("../electron/legacy-migration.cjs");
const { DatabaseSync } = require("node:sqlite");

const put = (file, text) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text));
const read = (...p) => fs.readFileSync(path.join(...p), "utf8");
function profile(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kaolu-voice-migration-"));
  const open = [];
  t.after(() => {
    for (const db of open) db.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  const opts = { platform: process.platform, home, env: { LOCALAPPDATA: path.join(home, "Local") }, appData: path.join(home, "Roaming") };
  return { opts, c: paths.candidates(opts), open };
}
function filled(t) {
  const x = profile(t);
  const { vault, userData } = x.c;
  put(path.join(vault.former, "secrets.dpapi"), "sealed");
  put(path.join(vault.former, "engine-token"), "old-token");
  put(path.join(vault.former, "models", "m.bin"), "weights");
  put(path.join(vault.former, "runtime", "engine", "main.py"), "code");
  put(path.join(vault.former, "runtime", "engine-build.txt"), "2.11.0");
  put(path.join(vault.former, "runtime", "data", "audio", "a.opus"), "sound");
  put(path.join(userData.former, "Local Storage", "leveldb", "1.log"), "ui");
  put(path.join(userData.former, "Cache", "x"), "cache");
  const clip = path.join(userData.former, "Kaona Shared", "clipboard", "c.png");
  put(clip, "png");
  put(path.join(path.dirname(clip), "items.json"), JSON.stringify([{ id: "1", createdAt: "2026-12-01", filePath: clip }, { id: "2", createdAt: "2026-12-02", filePath: "/elsewhere/f" }]));
  const db = new DatabaseSync(path.join(vault.former, "runtime", "data", "kaona_flow.sqlite"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE h (t TEXT); INSERT INTO h VALUES ('in the WAL')");
  x.open.push(db);
  return { ...x, db };
}

test("everything is copied, nothing is removed, the new folders are then used", (t) => {
  const { opts, c } = filled(t);
  assert.equal(paths.resolvePaths(opts).vault, c.vault.former);
  assert.equal(migrate(opts), "migrated"); // the database is still open, as with an engine left running
  const now = paths.resolvePaths(opts);
  assert.deepEqual([now.vault, now.userData, now.former], [c.vault.current, c.userData.current, false]);
  assert.equal(read(now.vault, "secrets.dpapi"), "sealed");
  assert.equal(read(now.vault, "models", "m.bin"), "weights");
  assert.equal(read(now.vault, "runtime", "data", "audio", "a.opus"), "sound");
  assert.equal(read(now.userData, "Local Storage", "leveldb", "1.log"), "ui");
  assert.ok(fs.existsSync(path.join(now.vault, "runtime", "engine-consent.txt")), "the engine comes back without asking");
  for (const f of ["engine-token", "runtime/engine", "runtime/engine-build.txt"]) assert.ok(!fs.existsSync(path.join(now.vault, f)), f);
  assert.ok(!fs.existsSync(path.join(now.userData, "Cache")));
  const items = JSON.parse(read(now.userData, "Kaona Shared", "clipboard", "items.json"));
  assert.deepEqual(items.map((i) => i.filePath), [path.join(now.userData, "Kaona Shared", "clipboard", "c.png"), "/elsewhere/f"]);
  const copy = new DatabaseSync(path.join(now.vault, "runtime", "data", "kaona_flow.sqlite"));
  assert.equal(copy.prepare("SELECT t FROM h").get().t, "in the WAL");
  copy.close();
  for (const f of ["secrets.dpapi", "engine-token", "runtime/engine/main.py", "runtime/data/kaona_flow.sqlite"])
    assert.ok(fs.existsSync(path.join(c.vault.former, f)), `kept: ${f}`);
  assert.equal(migrate(opts), "done");
});

test("a damaged database stops the migration: the former folders stay in use, then a new try completes it", (t) => {
  const { opts, c, db } = filled(t);
  const file = path.join(c.vault.former, "runtime", "data", "other.sqlite");
  put(file, "not a database, long enough to be read as a wrong header ".repeat(40));
  const said = [];
  assert.equal(migrate(opts, (m) => said.push(m)), "failed");
  assert.equal(said.length, 1);
  assert.deepEqual([paths.resolvePaths(opts).vault, paths.resolvePaths(opts).userData], [c.vault.former, c.userData.former]);
  db.exec("INSERT INTO h VALUES ('written meanwhile')");
  fs.rmSync(file);
  put(path.join(c.vault.former, "secrets.dpapi"), "sealed again");
  assert.equal(migrate(opts), "migrated");
  assert.equal(read(c.vault.current, "secrets.dpapi"), "sealed again");
  const copy = new DatabaseSync(path.join(c.vault.current, "runtime", "data", "kaona_flow.sqlite"));
  assert.equal(copy.prepare("SELECT count(*) n FROM h").get().n, 2);
  copy.close();
});

test("new computer: current names at once; an empty former folder does not count", (t) => {
  const { opts, c } = profile(t);
  fs.mkdirSync(c.vault.former, { recursive: true });
  put(path.join(c.vault.current, "install-language.txt"), "1036");
  assert.equal(paths.resolvePaths(opts).vault, c.vault.current);
  assert.equal(migrate(opts), "fresh");
  // A former version installed again later does not take the folders back.
  put(path.join(c.vault.former, "engine-token"), "x");
  assert.equal(paths.resolvePaths(opts).vault, c.vault.current);
});

test("the language picked in the installer wins over the former one", (t) => {
  const { opts, c } = filled(t);
  put(path.join(c.vault.former, "install-language.txt"), "1033");
  put(path.join(c.vault.current, "install-language.txt"), "1036");
  assert.equal(migrate(opts), "migrated");
  assert.equal(read(c.vault.current, "install-language.txt"), "1036");
});

// --- Two former names: "Kaona Speech", then "Kao Speak" ---

/** A profile with data at both former names; `kaoComplete`: Kao Speak had finished its own migration. */
function twoNames(t, { kaoComplete = true, newer = "kao" } = {}) {
  const { opts } = profile(t);
  const [kao, kaona] = paths.formerFolders(opts);
  for (const [name, f] of [["kao", kao], ["kaona", kaona]]) {
    put(path.join(f.vault, "secrets.dpapi"), name);
    put(path.join(f.userData, "Preferences"), name);
    const file = path.join(f.vault, "runtime", "data", "kaona_flow.sqlite");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE h (t TEXT); INSERT INTO h VALUES ('${name}')`);
    db.close();
    const at = new Date(name === newer ? "2026-12-20T00:00:00Z" : "2026-12-10T00:00:00Z");
    fs.utimesSync(file, at, at);
  }
  if (kaoComplete) put(path.join(kao.vault, paths.MARKER), JSON.stringify({ version: 1, migrated: true }));
  return { opts, kao, kaona };
}
function historyOf(vault) {
  const db = new DatabaseSync(path.join(vault, "runtime", "data", "kaona_flow.sqlite"));
  try {
    return db.prepare("SELECT t FROM h").get().t;
  } finally {
    db.close();
  }
}

for (const [title, setup, expected] of [
  ["Kao Speak migrated and used last: its data is taken", {}, "kao"],
  ["Kaona Speech used again after Kao Speak: its data is taken", { newer: "kaona" }, "kaona"],
  ["Kao Speak had not finished its migration: Kaona Speech is still the reference", { kaoComplete: false }, "kaona"],
]) {
  test(title, (t) => {
    const { opts, kao, kaona } = twoNames(t, setup);
    const source = expected === "kao" ? kao : kaona;
    assert.deepEqual([paths.resolvePaths(opts).vault, paths.resolvePaths(opts).userData], [source.vault, source.userData]);
    assert.equal(migrate(opts), "migrated");
    const now = paths.resolvePaths(opts);
    assert.equal(path.basename(now.userData), "Kaolu Voice");
    assert.deepEqual([read(now.vault, "secrets.dpapi"), read(now.userData, "Preferences"), historyOf(now.vault)], [expected, expected, expected]);
    for (const [name, f] of [["kao", kao], ["kaona", kaona]]) assert.equal(historyOf(f.vault), name, "both former folders are kept");
  });
}

test("Kao Speak only: the marker of its own migration does not make a failed copy look complete", (t) => {
  const { opts, kao, kaona } = twoNames(t);
  fs.rmSync(kaona.vault, { recursive: true });
  fs.rmSync(kaona.userData, { recursive: true });
  const bad = path.join(kao.vault, "runtime", "data", "other.sqlite");
  put(bad, "not a database, long enough to be read as a wrong header ".repeat(40));
  assert.equal(migrate(opts), "failed");
  assert.equal(paths.resolvePaths(opts).vault, kao.vault);
  fs.rmSync(bad);
  assert.equal(migrate(opts), "migrated");
  assert.equal(historyOf(paths.resolvePaths(opts).vault), "kao");
});

test("the clipboard items of Kao Speak and those it had left behind are both found again", (t) => {
  const { opts, kao } = twoNames(t);
  const add = (dir, id, createdAt, pinned = false) => {
    const folder = path.join(kao.userData, dir, "clipboard");
    put(path.join(folder, `${id}.png`), id);
    put(path.join(folder, "items.json"), JSON.stringify([{ id, createdAt, pinned, filePath: path.join(folder, `${id}.png`) }]));
  };
  add("Kao Shared", "new", "2026-12-20T00:00:00Z");
  add("Kaona Shared", "old", "2026-12-10T00:00:00Z", true);
  assert.equal(migrate(opts), "migrated");
  const { userData } = paths.resolvePaths(opts);
  const items = JSON.parse(read(userData, "Kaona Shared", "clipboard", "items.json"));
  assert.deepEqual(items.map((i) => i.id), ["old", "new"], "pinned first");
  for (const i of items) {
    assert.ok(i.filePath.startsWith(userData));
    assert.equal(read(i.filePath), i.id);
  }
  assert.ok(!fs.existsSync(path.join(userData, "Kao Shared")));
});

test("the identity of this computer keeps the keyring name it was sealed under", (t) => {
  const { opts, kao } = twoNames(t);
  const mark = path.join(kao.userData, "kaona-lan", paths.FORMER_KEYRING_MARK);
  const was = (userData, former) => paths.formerKeyringName(userData, { former, keyring: paths.candidates(opts).keyring });
  assert.equal(was(kao.userData, true), "Kao Speak");
  put(mark, JSON.stringify({ name: "Kaona Flow" })); // paired before Kao Speak
  assert.equal(was(kao.userData, true), "Kaona Flow");
  put(path.join(path.dirname(mark), "identity.json"), "{}");
  assert.equal(migrate(opts), "migrated");
  const { userData } = paths.resolvePaths(opts);
  assert.equal(was(userData, false), "Kaona Flow");
  put(path.join(userData, "kaona-lan", paths.FORMER_KEYRING_MARK), JSON.stringify({ name: "Something else" }));
  assert.equal(was(userData, false), null);
});
