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

fs.rmSync(dir, { recursive: true, force: true });
console.log("check-engine-launch: log closed after each launch, relaunches spaced out");
