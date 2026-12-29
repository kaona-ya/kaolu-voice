// Folders of the app in the user's profile. One rule, shared with the engine (engine/app_paths.py):
// the folder at the current name is used once its migration is complete (MARKER), or when there is
// nothing at a former name; until then the former folder stays in use, untouched.
const fs = require("fs");
const os = require("os");
const path = require("path");
const BRAND = require("./brand.json");

const APP_NAME = BRAND.app;
const MARKER = "migration.json";
// Former names, latest first: window data, engine data (Windows and macOS, then Linux), and the name
// the app had in the system keyring (macOS, Linux).
const FORMER = [
  { name: "Kao Speak", folder: "KaoSpeak", unix: "kao-speak", keyring: "Kao Speak" },
  { name: "Kaona Speech", folder: "KaonaSpeech", unix: "kaona-speech", keyring: "Kaona Flow" },
];
// File that says under which former name the identity of this computer is sealed.
const FORMER_KEYRING_MARK = "keyring-name.json";
const DATABASE = ["runtime", "data", "kaona_flow.sqlite"];

function hasContent(dir, fsx = fs) {
  try {
    return fsx.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

/** Last time the database of this folder was written, in whole milliseconds (as the engine does); 0 without one. */
function lastUsed(vault, fsx = fs) {
  const at = (file) => {
    try {
      return Math.floor(fsx.statSync(file).mtimeMs);
    } catch {
      return 0;
    }
  };
  const db = path.join(vault, ...DATABASE);
  return Math.max(at(db), at(`${db}-wal`));
}

function bases({ platform = process.platform, env = process.env, home = os.homedir(), appData }) {
  const p = platform === "win32" ? path.win32 : path.posix;
  if (platform === "win32") {
    const local = env.LOCALAPPDATA || p.join(home, "AppData", "Local");
    return { p, userData: appData, vault: local, token: local, unix: false };
  }
  if (platform === "darwin") {
    const support = p.join(home, "Library", "Application Support");
    return { p, userData: appData, vault: support, token: support, unix: false };
  }
  return { p, userData: appData, vault: env.XDG_DATA_HOME || p.join(home, ".local", "share"), token: p.join(home, ".config"), unix: true };
}

function foldersOf(b, g) {
  const name = b.unix ? g.unix : g.folder;
  return { userData: b.p.join(b.userData, g.name), vault: b.p.join(b.vault, name), token: b.p.join(b.token, name), keyring: g.keyring };
}

/** Folders of each former name, latest name first. `appData`: Electron's per-user application folder. */
function formerFolders(opts) {
  const b = bases(opts);
  return FORMER.map((g) => foldersOf(b, g));
}

/**
 * The former folders to copy from. The latest name counts once its own migration was complete (before
 * that, it worked on the folders of the older name); when both hold data, the one used last.
 */
function pickFormer(list, fsx = fs) {
  const used = (f) => hasContent(f.vault, fsx) || hasContent(f.userData, fsx);
  const [latest, oldest] = list;
  const complete = fsx.existsSync(path.join(latest.vault, MARKER));
  if (!used(oldest)) return complete || used(latest) ? latest : oldest;
  return complete && lastUsed(latest.vault, fsx) >= lastUsed(oldest.vault, fsx) ? latest : oldest;
}

/** Current and former folder of each kind. */
function candidates(opts) {
  const now = foldersOf(bases(opts), { name: BRAND.app, folder: BRAND.folder, unix: BRAND.slug });
  const before = pickFormer(formerFolders(opts), opts.fsx || fs);
  const both = (kind) => ({ current: now[kind], former: before[kind] });
  return { userData: both("userData"), vault: both("vault"), token: both("token"), keyring: before.keyring };
}

function isMigrated(c, fsx = fs) {
  return fsx.existsSync(path.join(c.vault.current, MARKER));
}

/** The folders to use now: { userData, vault, token, former } (former: true while the old ones are in use). */
function resolvePaths(opts) {
  const fsx = opts.fsx || fs;
  const c = candidates(opts);
  const former = !isMigrated(c, fsx) && (hasContent(c.vault.former, fsx) || hasContent(c.userData.former, fsx));
  const pick = (x) => (former ? x.former : x.current);
  return { userData: pick(c.userData), vault: pick(c.vault), token: pick(c.token), former };
}

/** Former name under which the identity in `userData` is sealed in the system keyring, or null. */
function formerKeyringName(userData, { former, keyring }, fsx = fs) {
  try {
    const { name } = JSON.parse(fsx.readFileSync(path.join(userData, "kaona-lan", FORMER_KEYRING_MARK), "utf8"));
    if (FORMER.some((g) => g.keyring === name)) return name;
  } catch {
    /* no mark */
  }
  return former ? keyring : null;
}

module.exports = {
  APP_NAME, BRAND, FORMER, FORMER_KEYRING_MARK, MARKER,
  candidates, formerFolders, formerKeyringName, hasContent, isMigrated, resolvePaths,
};
