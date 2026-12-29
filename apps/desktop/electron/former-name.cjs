// macOS: an update from the former app arrives under the former bundle name, because that version can
// only restart a program found at its own path. At its first start the app takes its current name in the
// same folder, then opens again. If it cannot, it goes on under the former name.
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const WAIT_THEN_OPEN =
  'n=0; while /bin/kill -0 "$1" 2>/dev/null && [ $n -lt 100 ]; do /bin/sleep 0.1; n=$((n+1)); done; shift; exec /usr/bin/open -n "$@"';

/** Renames the running bundle; returns true when the app must stop, its new bundle opening right after. */
function takeCurrentName({ formerName, currentName, proc = process, fsx = fs, run = spawn, log = () => {} }) {
  if (proc.platform !== "darwin" || proc.defaultApp || !proc.execPath.startsWith("/Applications/")) return false;
  const bundle = path.posix.resolve(path.posix.dirname(proc.execPath), "..", "..");
  if (path.posix.basename(bundle) !== `${formerName}.app`) return false;
  const dest = path.posix.join(path.posix.dirname(bundle), `${currentName}.app`);
  try {
    if (fsx.existsSync(dest)) return false;
    fsx.renameSync(bundle, dest);
  } catch (e) {
    log(`name kept: ${e && e.code ? e.code : e}`);
    return false;
  }
  const child = run("/bin/sh", ["-c", WAIT_THEN_OPEN, "sh", String(proc.pid), dest, "--args", ...proc.argv.slice(1)], { detached: true, stdio: "ignore", cwd: "/" });
  child.unref();
  return true;
}

module.exports = { takeCurrentName };
