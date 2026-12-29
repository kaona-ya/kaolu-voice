// macOS: the app installed under its former bundle name takes the current one, then opens again.
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const { takeCurrentName } = createRequire(import.meta.url)("../electron/former-name.cjs");
const FROM = "/Applications/Kaona Speech.app";
const TO = "/Applications/Kaolu Voice.app";

function attempt({ bundle = FROM, platform = "darwin", defaultApp, exists = false, refuse } = {}) {
  const renamed = [];
  const started = [];
  const stopped = takeCurrentName({
    formerName: "Kaona Speech",
    currentName: "Kaolu Voice",
    proc: { platform, defaultApp, pid: 42, execPath: `${bundle}/Contents/MacOS/Kaolu Voice`, argv: ["app", "--silent"] },
    fsx: {
      existsSync: (p) => exists && p === TO,
      renameSync: (a, b) => {
        if (refuse) throw Object.assign(new Error(refuse), { code: refuse });
        renamed.push([a, b]);
      },
    },
    run: (cmd, args, opts) => {
      started.push({ cmd, args, opts });
      return { unref() {} };
    },
  });
  return { stopped, renamed, started };
}

test("renames the bundle, then opens it once this process is gone, with its arguments", () => {
  const { stopped, renamed, started } = attempt();
  assert.equal(stopped, true);
  assert.deepEqual(renamed, [[FROM, TO]]);
  assert.equal(started.length, 1);
  assert.equal(started[0].cmd, "/bin/sh");
  assert.deepEqual(started[0].args.slice(2), ["sh", "42", TO, "--args", "--silent"]);
  assert.equal(started[0].opts.detached, true);
});

test("goes on as it is when there is nothing to rename or it cannot", () => {
  for (const c of [
    { bundle: TO },
    { bundle: "/Volumes/Archive/Kaona Speech.app" },
    { platform: "win32" },
    { platform: "linux" },
    { defaultApp: true },
    { exists: true },
    { refuse: "EPERM" },
  ]) {
    const { stopped, renamed, started } = attempt(c);
    assert.deepEqual([stopped, renamed, started], [false, [], []], JSON.stringify(c));
  }
});
