// A test build runs its engine on KAONA_PORT: the main process, the engine it starts, the
// interface and the compiled CSP must all follow that one value, 18765 by default.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createRequire } from "node:module";
import { DEFAULT_ENGINE_PORT as UI_DEFAULT, resolveEnginePort as uiPort } from "../src/enginePort.ts";

const require = createRequire(import.meta.url);
const { DEFAULT_ENGINE_PORT, isTestInstance, pillWindowTitle, resolveEnginePort } = require("../electron/engine-port.cjs");
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

test("the main process reads KAONA_PORT and keeps 18765 otherwise", () => {
  assert.equal(DEFAULT_ENGINE_PORT, 18765);
  assert.equal(resolveEnginePort({}), 18765);
  assert.equal(resolveEnginePort({ KAONA_PORT: "18800" }), 18800);
  for (const bad of ["80", "70000", "18800abc", "-1", " ", "0x4970"]) {
    assert.equal(resolveEnginePort({ KAONA_PORT: bad }), 18765, bad);
  }
});

test("an app started after an update is not a test build: it brings back the data at its first start", () => {
  // The app gives KAONA_PORT to its engine, whose installer starts the new version with the same environment.
  assert.equal(isTestInstance({}), false);
  assert.equal(isTestInstance({ KAONA_PORT: String(DEFAULT_ENGINE_PORT) }), false);
  assert.equal(isTestInstance({ KAONA_PORT: "abc" }), false); // the engine uses the default port
  for (const env of [{ KAONA_PORT: "18800" }, { KAONA_VAULT_DIR: "/v" }, { KAONA_USER_DATA_DIR: "/u", KAONA_PORT: "18765" }]) {
    assert.equal(isTestInstance(env), true, JSON.stringify(env));
  }
  const main = read("../electron/main.cjs");
  assert.match(main, /IS_PACKAGED && !IS_AGENT_SANDBOX && !require\("\.\/engine-port\.cjs"\)\.isTestInstance\(process\.env\)/);
  assert.doesNotMatch(main, /process\.env\.KAONA_PORT/);
});

test("the interface uses the port the main process gives, with the same bounds", () => {
  assert.equal(UI_DEFAULT, 18765);
  assert.equal(uiPort(18800), 18800);
  assert.equal(uiPort("18800"), 18800);
  assert.equal(uiPort(undefined), 18765);
  assert.equal(uiPort(80), 18765);
});

test("one source: no hard-coded engine port left in the main process or the interface", () => {
  const main = read("../electron/main.cjs");
  assert.match(main, /const ENGINE_PORT = require\("\.\/engine-port\.cjs"\)\.resolveEnginePort\(process\.env\)/);
  assert.match(main, /KAONA_PORT: String\(ENGINE_PORT\)/);
  assert.match(main, /ipcMain\.on\("engine-port"/);
  assert.doesNotMatch(main, /18765/);
  assert.match(read("../electron/preload.cjs"), /getEnginePort: \(\) => ipcRenderer\.sendSync\("engine-port"\)/);
  assert.doesNotMatch(read("../src/api.ts"), /18765/);
  assert.match(read("../src/api.ts"), /ENGINE_PORT = resolveEnginePort\(electronEnginePort\(\)\)/);
  assert.match(read("../vite.config.ts"), /process\.env\.KAONA_PORT/);
});

test("the pill window title carries a test port, like the engine expects", () => {
  assert.equal(pillWindowTitle(18765), "KaoluVoicePillOverlay");
  assert.equal(pillWindowTitle(18800), "KaoluVoicePillOverlay-18800");
  const main = read("../electron/main.cjs");
  assert.doesNotMatch(main, /setTitle\("KaoluVoicePillOverlay"\)/);
  assert.match(main, /pillWindowTitle\(ENGINE_PORT\)/);
});
