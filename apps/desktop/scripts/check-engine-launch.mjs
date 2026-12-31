// npm test: the engine's log is closed in the main process once the child holds it, and an engine
// that stops soon after its start is relaunched later and later (electron/engine-launch.cjs).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const {
  launchWithLog,
  createRelaunchPolicy,
  RELAUNCH_BASE_MS,
  RELAUNCH_MAX_MS,
  HEALTHY_RUN_MS,
  NAMED_PYTHON,
  namedWindowsPython,
  stopEngine,
} = require("../electron/engine-launch.cjs");

// 1. A real child: its output reaches the log, and the main process keeps no descriptor of it.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaona-engine-launch-"));
const logFile = path.join(dir, "logs", "engine.log");
const opened = [];
const recordingFs = {
  ...fs,
  openSync: (...a) => {
    const fd = fs.openSync(...a);
    opened.push(fd);
    return fd;
  },
};
for (let i = 0; i < 3; i++) {
  const child = launchWithLog({
    spawn,
    fs: recordingFs,
    cmd: process.execPath,
    args: ["-e", `console.log("run ${i}")`],
    options: { windowsHide: true },
    logFile,
  });
  await new Promise((resolve, reject) => {
    child.on("exit", resolve);
    child.on("error", reject);
  });
}
assert.equal(opened.length, 3, "the log is opened once per launch");
for (const fd of opened) {
  assert.throws(() => fs.fstatSync(fd), { code: "EBADF" }, `descriptor ${fd} still open in the main process`);
}
assert.deepEqual(fs.readFileSync(logFile, "utf8").trim().split(/\r?\n/), ["run 0", "run 1", "run 2"]);

// 2. A launch that throws still closes the log.
const closed = [];
const fakeFs = { mkdirSync() {}, openSync: () => 42, closeSync: (fd) => closed.push(fd) };
assert.throws(() =>
  launchWithLog({
    spawn: () => {
      throw new Error("spawn failed");
    },
    fs: fakeFs,
    cmd: "x",
    args: [],
    options: {},
    logFile: path.join(dir, "x.log"),
  })
);
assert.deepEqual(closed, [42]);

// 3. Without a log, nothing is opened and the output goes nowhere.
let seenStdio = null;
launchWithLog({
  spawn: (_c, _a, o) => {
    seenStdio = o.stdio;
    return {};
  },
  fs: { openSync: () => assert.fail("no log, no open") },
  cmd: "x",
  args: [],
  options: {},
  logFile: null,
});
assert.equal(seenStdio, "ignore");

// 4. Relaunches: 4 s, 8 s, 16 s… capped, and back to none after a healthy run.
let t = 0;
const policy = createRelaunchPolicy({ now: () => t });
assert.ok(policy.canStart());
const waits = [];
for (let i = 0; i < 10; i++) {
  policy.started();
  t += 1000; // stops one second after its start
  policy.exited();
  waits.push(policy.waitMs);
  assert.ok(!policy.canStart(), "no relaunch right after a fast stop");
  t += policy.waitMs;
  assert.ok(policy.canStart());
}
assert.deepEqual(waits.slice(0, 4), [RELAUNCH_BASE_MS, 2 * RELAUNCH_BASE_MS, 4 * RELAUNCH_BASE_MS, 8 * RELAUNCH_BASE_MS]);
assert.ok(waits.every((w) => w <= RELAUNCH_MAX_MS));
assert.equal(waits.at(-1), RELAUNCH_MAX_MS);
// Launches over 10 fast stops: far fewer than one every 4 s.
const total = waits.reduce((a, b) => a + b, 0) + 10 * 1000;
assert.ok(total / 10 > 4 * RELAUNCH_BASE_MS, "relaunches are spaced out");
policy.started();
t += HEALTHY_RUN_MS;
policy.exited();
assert.equal(policy.fastExits, 0);
assert.ok(policy.canStart(), "a healthy run resets the wait");
// The user starts it again (second instance, setup consent): no wait.
for (let i = 0; i < 5; i++) {
  policy.started();
  t += 1000;
  policy.exited();
}
assert.ok(!policy.canStart());
policy.reset();
assert.ok(policy.canStart(), "a start asked by the user does not wait");
assert.equal(policy.fastExits, 0);

// 5. main.cjs launches the engine through engine-launch.cjs only.
const main = fs.readFileSync(path.join(here, "..", "electron", "main.cjs"), "utf8");
assert.ok(!/openSync\([^)]*engine\.log/.test(main), "main.cjs opens engine.log itself");
assert.match(main, /engineLaunch\.launchWithLog\(/);
assert.match(main, /engineRelaunch\.canStart\(\)/);
assert.equal((main.match(/engineRelaunch\.reset\(\)/g) || []).length, 2, "second instance and setup consent start at once");

// 6. Quit: the engine that stops by itself is not killed, the one that stays is, and nothing is left.
const runEngine = async (code) => {
  const child = spawn(process.execPath, ["-e", code], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  await new Promise((resolve) => child.stdout.once("data", resolve));
  return child;
};
const over = (child) => child.exitCode !== null || child.signalCode !== null;
const OBEYS = 'process.stdin.once("data", () => setTimeout(() => process.exit(0), 300)); console.log("ready")';
const STAYS = 'setInterval(() => {}, 1000); console.log("ready")';
const ask = (child, answer) => async () => {
  child.stdin.write("stop");
  return answer;
};
let child = await runEngine(OBEYS);
assert.equal(await stopEngine({ child, requestStop: ask(child, { savingMeeting: false }) }), "clean");
assert.equal(child.exitCode, 0, "it left by itself");
child = await runEngine(STAYS);
let begun = Date.now();
assert.equal(await stopEngine({ child, requestStop: ask(child, { savingMeeting: false }), cleanMs: 400 }), "killed");
assert.ok(Date.now() - begun >= 390, "it had its time first");
assert.ok(over(child), "nothing is left");
child = await runEngine(OBEYS);
assert.equal(
  await stopEngine({ child, requestStop: ask(child, { savingMeeting: true }), cleanMs: 1, meetingMs: 5000 }),
  "clean",
  "a meeting being recorded gets the time to be saved",
);
child = await runEngine(STAYS);
begun = Date.now();
assert.equal(await stopEngine({ child, requestStop: async () => null, cleanMs: 60_000 }), "killed", "no answer: no wait");
assert.ok(Date.now() - begun < 5000 && over(child));
assert.equal(await stopEngine({ child: null, requestStop: async () => null }), "none");
assert.match(main, /let quitReady = !gotTheLock;/, "a second start stops no engine");
assert.equal((main.match(/pythonProc\.kill\(\)/g) || []).length, 1, "only the end of before-quit kills it without asking first");

// 7. Windows: the engine runs under the app's name, beside the DLL of its Python; python.exe otherwise.
const venv = path.join(dir, "engine", ".venv");
const home = path.join(dir, "python", "cpython-3.12");
fs.mkdirSync(path.join(venv, "Scripts"), { recursive: true });
fs.mkdirSync(home, { recursive: true });
const python = path.join(venv, "Scripts", "python.exe");
const source = path.join(dir, NAMED_PYTHON);
const usual = { cmd: python, env: {} };
assert.deepEqual(namedWindowsPython({ fs, python, source }), usual, "not shipped");
fs.writeFileSync(source, "launcher 1");
assert.deepEqual(namedWindowsPython({ fs, python, source }), usual, "no environment yet");
fs.writeFileSync(path.join(venv, "pyvenv.cfg"), `home = ${home}\r\nversion_info = 3.12.13\r\n`);
assert.deepEqual(namedWindowsPython({ fs, python, source }), usual, "another Python");
fs.writeFileSync(path.join(home, "python312.dll"), "");
const named = { cmd: path.join(home, NAMED_PYTHON), env: { __PYVENV_LAUNCHER__: python } };
assert.deepEqual(namedWindowsPython({ fs, python, source }), named);
assert.equal(fs.readFileSync(named.cmd, "utf8"), "launcher 1");
fs.writeFileSync(source, "launcher 2");
assert.deepEqual(namedWindowsPython({ fs, python, source }), named);
assert.equal(fs.readFileSync(named.cmd, "utf8"), "launcher 2", "a new version replaces it");
const build = fs.readFileSync(path.join(here, "../../../installer/build_win_release.ps1"), "utf8");
assert.ok(build.includes(`"${NAMED_PYTHON}"`) && build.includes('"FileDescription" "Kaolu Voice Engine"'), "the build ships it");
const ducker = fs.readFileSync(path.join(here, "../../../engine/audio/audio_ducker.py"), "utf8");
assert.ok(ducker.includes(`"${NAMED_PYTHON.toLowerCase()}"`), "the engine does not lower its own sound");

fs.rmSync(dir, { recursive: true, force: true });
console.log("check-engine-launch: log closed after each launch, relaunches spaced out, clean stop, named engine");
