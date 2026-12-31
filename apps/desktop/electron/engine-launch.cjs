// Lancement du moteur Python par le processus principal.
// - Le journal (engine.log) est ouvert juste avant le lancement et refermé ici dès que l'enfant le
//   tient : l'enfant garde sa propre copie, le processus principal n'en garde aucune.
// - Un moteur qui s'arrête peu après son départ n'est pas relancé toutes les 4 s : l'attente double à
//   chaque arrêt rapide (4 s, 8 s, 16 s… jusqu'à 2 min) et repart de zéro après une minute de marche,
//   ou tout de suite quand l'utilisateur relance lui-même (`reset()`).
// npm test : scripts/check-engine-launch.mjs.
// - Sous Windows, le moteur porte le nom de l'app (`namedWindowsPython`) ; en quittant, il s'arrête
//   lui-même et n'est tué que s'il tarde (`stopEngine`).
const path = require("path");

const RELAUNCH_BASE_MS = 4 * 1000;
const RELAUNCH_MAX_MS = 2 * 60 * 1000;
const HEALTHY_RUN_MS = 60 * 1000;

/**
 * Lance `cmd args` avec `options` ; sa sortie va dans `logFile` (ajout) quand il est donné, sinon nulle
 * part. Le descripteur du journal est toujours refermé dans ce processus, que le lancement réussisse
 * ou non. Retourne l'enfant de `spawn`.
 */
function launchWithLog({ spawn, fs, cmd, args, options, logFile }) {
  let fd = null;
  let stdio = "ignore";
  if (logFile) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fd = fs.openSync(logFile, "a");
      stdio = ["ignore", fd, fd];
    } catch (e) {
      fd = null;
      stdio = "ignore";
    }
  }
  try {
    return spawn(cmd, args, { ...options, stdio });
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (e) {}
    }
  }
}

const NAMED_PYTHON = "Kaolu Voice Engine.exe";

/**
 * Windows : le moteur tourne sous « Kaolu Voice Engine », pas sous « python.exe ».
 * `source` est le lanceur de Python livré avec l'app, à son nom et à son icône ; il doit se trouver à
 * côté de python312.dll, donc dans le dossier du Python de l'environnement (`home` de pyvenv.cfg).
 * `__PYVENV_LAUNCHER__` lui donne l'environnement à utiliser, comme le fait le python.exe d'un venv.
 * Retourne `{ cmd, env }` ; le python.exe habituel quand une pièce manque.
 */
function namedWindowsPython({ fs, python, source, log = () => {} }) {
  const usual = { cmd: python, env: {} };
  try {
    if (!source || !fs.existsSync(source)) return usual;
    const cfg = fs.readFileSync(path.join(path.dirname(path.dirname(python)), "pyvenv.cfg"), "utf8");
    const home = (/^home\s*=\s*(.+?)\s*$/m.exec(cfg) || [])[1];
    if (!home || !fs.existsSync(path.join(home, "python312.dll"))) return usual;
    const cmd = path.join(home, NAMED_PYTHON);
    const wanted = fs.readFileSync(source);
    let present = null;
    try {
      present = fs.readFileSync(cmd);
    } catch (e) {}
    if (!present || !present.equals(wanted)) fs.writeFileSync(cmd, wanted);
    return { cmd, env: { __PYVENV_LAUNCHER__: python } };
  } catch (e) {
    log(`nom du moteur : ${e.message}`);
    return usual;
  }
}

const CLEAN_STOP_MS = 4 * 1000;
const MEETING_STOP_MS = 60 * 1000;
const KILL_GRACE_MS = 1500;

/**
 * Arrête le moteur : `requestStop()` lui demande de s'arrêter lui-même et répond `null` (pas de
 * réponse) ou `{ savingMeeting }`. Il a quelques secondes, davantage quand il enregistre d'abord une
 * réunion en cours ; ensuite l'enfant est tué. Retourne "clean", "killed" ou "none" (rien à arrêter).
 */
async function stopEngine({
  child,
  requestStop,
  cleanMs = CLEAN_STOP_MS,
  meetingMs = MEETING_STOP_MS,
  graceMs = KILL_GRACE_MS,
}) {
  const alive = () => Boolean(child) && child.exitCode === null && child.signalCode === null;
  const ended = (ms) =>
    new Promise((resolve) => {
      if (!alive()) return resolve(true);
      const done = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        child.removeListener("exit", done);
        resolve(false);
      }, ms);
      child.once("exit", done);
    });
  const answer = await requestStop().catch(() => null);
  if (!alive()) return answer ? "clean" : "none";
  if (answer && (await ended(answer.savingMeeting ? meetingMs : cleanMs))) return "clean";
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    try {
      child.kill(signal);
    } catch (e) {}
    if (await ended(graceMs)) break;
  }
  return "killed";
}

/**
 * Espacement des relances : `canStart()` avant de lancer, `started()` puis `exited()` à l'arrêt,
 * `reset()` quand l'utilisateur relance lui-même.
 */
function createRelaunchPolicy({
  now = Date.now,
  baseMs = RELAUNCH_BASE_MS,
  maxMs = RELAUNCH_MAX_MS,
  healthyMs = HEALTHY_RUN_MS,
} = {}) {
  let fastExits = 0;
  let startedAt = null;
  let notBefore = 0;
  return {
    canStart() {
      return now() >= notBefore;
    },
    started() {
      startedAt = now();
    },
    exited() {
      const ran = startedAt === null ? 0 : now() - startedAt;
      startedAt = null;
      fastExits = ran >= healthyMs ? 0 : fastExits + 1;
      notBefore = fastExits === 0 ? 0 : now() + Math.min(maxMs, baseMs * 2 ** (fastExits - 1));
    },
    reset() {
      fastExits = 0;
      notBefore = 0;
    },
    get fastExits() {
      return fastExits;
    },
    get waitMs() {
      return Math.max(0, notBefore - now());
    },
  };
}

module.exports = {
  RELAUNCH_BASE_MS,
  RELAUNCH_MAX_MS,
  HEALTHY_RUN_MS,
  NAMED_PYTHON,
  namedWindowsPython,
  stopEngine,
  launchWithLog,
  createRelaunchPolicy,
};
