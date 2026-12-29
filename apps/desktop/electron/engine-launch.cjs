// Lancement du moteur Python par le processus principal.
// - Le journal (engine.log) est ouvert juste avant le lancement et refermé ici dès que l'enfant le
//   tient : l'enfant garde sa propre copie, le processus principal n'en garde aucune.
// - Un moteur qui s'arrête peu après son départ n'est pas relancé toutes les 4 s : l'attente double à
//   chaque arrêt rapide (4 s, 8 s, 16 s… jusqu'à 2 min) et repart de zéro après une minute de marche,
//   ou tout de suite quand l'utilisateur relance lui-même (`reset()`).
// npm test : scripts/check-engine-launch.mjs.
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
  launchWithLog,
  createRelaunchPolicy,
};
