// Port of the local engine. One source for the main process, the engine it starts and the
// interface: KAONA_PORT (1024-65535), 18765 otherwise. A test build sets its own port so it
// never talks to, nor competes with, the installed app's engine.
const BRAND = require("./brand.json");
const DEFAULT_ENGINE_PORT = 18765;

function resolveEnginePort(env = process.env) {
  const raw = String((env && env.KAONA_PORT) || "").trim();
  if (/^\d+$/.test(raw)) {
    const port = Number(raw);
    if (port >= 1024 && port <= 65535) return port;
  }
  return DEFAULT_ENGINE_PORT;
}

// A test build: its own folders or its own port. The default port is not one: the engine receives it from
// the app, then the installer it runs for an update, then the app that installer starts.
function isTestInstance(env = process.env) {
  return Boolean(env.KAONA_USER_DATA_DIR || env.KAONA_VAULT_DIR) || resolveEnginePort(env) !== DEFAULT_ENGINE_PORT;
}

// The engine finds the pill window by this title. On a test port the title carries the port,
// so two instances never move or restyle each other's pill.
function pillWindowTitle(port) {
  return port === DEFAULT_ENGINE_PORT ? `${BRAND.folder}PillOverlay` : `${BRAND.folder}PillOverlay-${port}`;
}

module.exports = { DEFAULT_ENGINE_PORT, isTestInstance, pillWindowTitle, resolveEnginePort };
