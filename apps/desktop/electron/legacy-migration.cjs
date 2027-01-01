// First start under the current name: copies the data kept under a former name (app-paths.cjs, FORMER).
//
//   - Nothing is moved or deleted: the former folders stay as they are.
//   - Every file is compared with its source (SHA-256) before it takes its name; a database is copied
//     while its writers are held, then checked (PRAGMA quick_check).
//   - The marker is written last. Interrupted or refused (disk full, damaged file…), the app keeps using
//     the former folders and tries again at its next start; files already copied are not copied again.
//   - Models are hard links when the disk allows it: no extra space, and deleting one side keeps the other.
//   - The engine's code and Python are not copied (they hold absolute paths): the app installs them
//     again, as after an update.
//
// Runs synchronously before Electron is ready, while main.cjs holds the former app's instance lock.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { FORMER_KEYRING_MARK, MARKER, candidates, hasContent, isMigrated } = require("./app-paths.cjs");

const TMP = ".migrating";
// Rebuilt by Chromium, or valid for one run only.
const SKIP_USER_DATA = new Set([
  "Cache", "Code Cache", "GPUCache", "GPUPersistentCache", "GrShaderCache", "ShaderCache", "GraphiteDawnCache",
  "DawnCache", "DawnGraphiteCache", "DawnWebGPUCache", "blob_storage", "Crashpad", "lockfile", "DevToolsActivePort",
  "SingletonLock", "SingletonCookie", "SingletonSocket",
  "Kao Shared", // brought into SHARED by mergeClipboard
]);
const SKIP_VAULT = new Set([
  MARKER, // written last, by this migration only
  "engine-token", "quit-request", "logs", "updates", "runtime/engine", "runtime/python",
  "runtime/engine-build.txt", "runtime/requirements-installed.txt",
]);
// The clipboard items; "Kao Shared" is the name one former version gave to this folder.
const SHARED = "Kaona Shared";
const LINK_VAULT = ["models/", "hf/"];

function sha256(file) {
  const h = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0; ) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest("hex");
}

function sqlite() {
  return require("node:sqlite").DatabaseSync;
}

/** A consistent copy, even if an engine left running still writes: its writes wait for the copy. */
function copyDatabase(from, to) {
  const tmp = to + TMP;
  for (const s of ["", "-wal", "-shm"]) fs.rmSync(tmp + s, { force: true });
  const Database = sqlite();
  const src = new Database(from);
  try {
    src.exec("PRAGMA busy_timeout = 10000; BEGIN IMMEDIATE");
    fs.copyFileSync(from, tmp);
    if (fs.existsSync(`${from}-wal`)) fs.copyFileSync(`${from}-wal`, `${tmp}-wal`);
    src.exec("ROLLBACK");
  } finally {
    src.close();
  }
  const copy = new Database(tmp);
  try {
    const [row] = copy.prepare("PRAGMA quick_check").all();
    if (!row || Object.values(row)[0] !== "ok") throw new Error(`base de données illisible : ${path.basename(from)}`);
    copy.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    copy.close();
  }
  for (const s of ["-wal", "-shm"]) fs.rmSync(tmp + s, { force: true });
  fs.renameSync(tmp, to);
}

function copyFile(from, to, { link = false } = {}) {
  const st = fs.statSync(from);
  try {
    const done = fs.statSync(to);
    if (done.size === st.size && (done.ino === st.ino || Math.abs(done.mtimeMs - st.mtimeMs) < 2)) return;
  } catch {}
  const tmp = to + TMP;
  fs.rmSync(tmp, { force: true });
  let linked = false;
  if (link) {
    try {
      fs.linkSync(from, tmp);
      linked = true;
    } catch {}
  }
  if (!linked) {
    fs.copyFileSync(from, tmp);
    if (sha256(from) !== sha256(tmp)) throw new Error(`copie différente de l'original : ${path.basename(from)}`);
    fs.chmodSync(tmp, st.mode);
    fs.utimesSync(tmp, st.atime, st.mtime);
  }
  fs.renameSync(tmp, to);
}

/** A symbolic link (model caches): relative, kept as is; to the former folder, made to point to the new one. */
function copyLink(from, to, roots) {
  let target = fs.readlinkSync(from);
  if (path.isAbsolute(target)) {
    const rel = path.relative(roots.former, target);
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) target = path.join(roots.current, rel);
  }
  fs.rmSync(to, { force: true });
  try {
    fs.symlinkSync(target, to);
  } catch {
    if (fs.existsSync(from) && fs.statSync(from).isFile()) copyFile(from, to); // links not allowed (Windows)
  }
}

function copyTree(roots, { skip = new Set(), links = [], keep = new Set() } = {}) {
  const walk = (rel) => {
    fs.mkdirSync(path.join(roots.current, rel), { recursive: true, mode: 0o700 });
    for (const entry of fs.readdirSync(path.join(roots.former, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      if (skip.has(r) || entry.name.endsWith(TMP)) continue;
      const from = path.join(roots.former, r);
      const to = path.join(roots.current, r);
      if (entry.isSymbolicLink()) copyLink(from, to, roots);
      else if (entry.isDirectory()) walk(r);
      else if (!entry.isFile()) continue; // sockets, pipes
      else if (keep.has(r) && fs.existsSync(to)) continue;
      else if (/\.sqlite-(wal|shm)$/.test(entry.name)) continue; // part of the database copy
      else if (entry.name.endsWith(".sqlite")) copyDatabase(from, to);
      else copyFile(from, to, { link: links.some((prefix) => r.startsWith(prefix)) });
    }
  };
  walk("");
}

/** The clipboard list names its files by full path: the copies are in the new folder. */
function mergeClipboard(roots) {
  const list = (dir) => {
    try {
      const items = JSON.parse(fs.readFileSync(path.join(roots.former, dir, "clipboard", "items.json"), "utf8"));
      return Array.isArray(items) ? items : [];
    } catch {
      return []; // none, or unreadable as it already was
    }
  };
  const repoint = (o, dir) => {
    if (!o || typeof o !== "object") return;
    const from = path.join(roots.former, dir);
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string" && (v.startsWith(from + "\\") || v.startsWith(from + "/"))) {
        o[k] = path.join(roots.current, SHARED) + v.slice(from.length);
      } else repoint(v, dir);
    }
  };
  const found = [];
  for (const dir of ["Kao Shared", SHARED]) {
    const items = list(dir);
    if (dir !== SHARED && fs.existsSync(path.join(roots.former, dir))) {
      copyTree({ former: path.join(roots.former, dir), current: path.join(roots.current, SHARED) }, { skip: new Set(["clipboard/items.json"]) });
    }
    repoint(items, dir);
    if (items.length) found.push(items);
  }
  if (!found.length) return;
  let [items] = found;
  if (found.length > 1) {
    // Two lists: each item once, pinned ones first, then the latest, as the app keeps them.
    const known = new Set(items.map((x) => x && x.id));
    items = [...items, ...found[1].filter((x) => x && !known.has(x.id))].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")),
    );
  }
  const file = path.join(roots.current, SHARED, "clipboard", "items.json");
  const tmp = file + TMP;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * Returns "done" (already migrated), "fresh" (nothing at a former name), "migrated", or "failed"
 * (the former folders stay in use). opts: as candidates() in app-paths.cjs.
 */
function migrate(opts, log = () => {}) {
  const c = candidates(opts);
  if (isMigrated(c)) return "done";
  const found = [c.userData, c.vault, c.token].some((x) => hasContent(x.former));
  try {
    if (found) {
      if (!c.direct && hasContent(c.userData.former)) {
        copyTree(c.userData, { skip: SKIP_USER_DATA });
        mergeClipboard(c.userData);
        const lan = path.join(c.userData.current, "kaona-lan");
        const mark = path.join(lan, FORMER_KEYRING_MARK); // already there when the identity is older still
        if ((opts.platform || process.platform) !== "win32" && fs.existsSync(path.join(lan, "identity.json")) && !fs.existsSync(mark)) {
          fs.writeFileSync(mark, JSON.stringify({ name: c.keyring }));
        }
      }
      // The language just picked in the installer wins over the former one.
      const keep = new Set(["install-language.txt"]);
      if (hasContent(c.vault.former)) {
        copyTree(c.vault, { skip: SKIP_VAULT, links: LINK_VAULT, keep });
        // An engine already installed (or accepted) is installed again without asking.
        const had = ["engine-consent.txt", "engine-build.txt", "engine"].some((f) => fs.existsSync(path.join(c.vault.former, "runtime", f)));
        const consent = path.join(c.vault.current, "runtime", "engine-consent.txt");
        if (had && !fs.existsSync(consent)) {
          fs.mkdirSync(path.dirname(consent), { recursive: true });
          fs.writeFileSync(consent, new Date().toISOString());
        }
      }
      if (c.token.current !== c.vault.current && hasContent(c.token.former)) copyTree(c.token, { skip: SKIP_VAULT, keep });
    }
    fs.mkdirSync(c.vault.current, { recursive: true, mode: 0o700 });
    const marker = path.join(c.vault.current, MARKER);
    fs.writeFileSync(marker + TMP, JSON.stringify({ version: 1, migrated: found, at: new Date().toISOString() }));
    fs.renameSync(marker + TMP, marker);
    return found ? "migrated" : "fresh";
  } catch (e) {
    log(`copie des données interrompue, anciens dossiers gardés : ${e && e.message ? e.message : e}`);
    return "failed";
  }
}

module.exports = { migrate, copyDatabase };
