// node --test installer/publish-endpoint.test.mjs: the address Flow's publication scripts choose.
// Same cases as kaona-capture/scripts/publish-endpoint.test.mjs, plus a dry run of the three scripts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseAdminUrl,
  resolvePublishTarget,
  resolveUpdatesToken,
  resolveSshUpload,
  appTokenNames,
  sharedTokenWarning,
  missingTokenMessage,
  isDryRun,
  describeTarget,
  missingServices,
  openPublication,
  SERVICE_NAMES,
  uploadFileOverSsh,
  repositoryVersions,
  assertReleaseVersion,
  assertPublishedArtifact,
} from "./publish-endpoint.mjs";
import { assertShippedAddresses, refusedInstallers } from "./shipped-addresses.mjs";
import { readKeyMaterial } from "../apps/desktop/scripts/sign-update.mjs";

const ADMIN = "https://admin.example.net";
const PUBLIC_API = "https://api.example.com";
const here = path.dirname(fileURLToPath(import.meta.url));
// No file of the machine running the tests may decide a result.
const noFile = () => "";
const files = (map) => (file) => map[path.basename(file)] || "";
const target = (env, options) => resolvePublishTarget(env, { readFile: noFile, ...options });

test("without KAONA_API_ADMIN_URL: public address, as before", () => {
  const pub = { KAONA_API_URL: PUBLIC_API };
  assert.deepEqual(target(pub), { base: PUBLIC_API, via: "public", readBase: PUBLIC_API });
  assert.equal(target({ ...pub, KAONA_API_ADMIN_URL: "" }).via, "public", "empty = unset");
  assert.equal(target({ ...pub, KAONA_API_ADMIN_URL: "   " }).via, "public", "blank = unset");
  assert.throws(() => target({}), /KAONA_API_URL doit être défini/, "no address, no default");
});

test("the old public-address variables still apply", () => {
  assert.equal(target({ KAONA_API_URL: "https://x.example/" }).base, "https://x.example");
  assert.equal(target({ KAONA_API: "https://y.example" }, { legacyVar: "KAONA_API" }).base, "https://y.example");
  assert.throws(() => target({ KAONA_API: "https://y.example" }), /KAONA_API_URL/, "each script its own variable");
});

test("KAONA_API_ADMIN_URL set: every PUT goes to the admin address, reads stay public", () => {
  const t = target({ KAONA_API_ADMIN_URL: ADMIN, KAONA_API_URL: "https://x.example" });
  assert.deepEqual(t, { base: ADMIN, via: "admin", readBase: "https://x.example" });
  assert.equal(target({ KAONA_API_URL: PUBLIC_API, KAONA_API_ADMIN_URL: `${ADMIN}/` }).base, ADMIN, "trailing slash removed");
  assert.equal(target({ KAONA_API_URL: PUBLIC_API, KAONA_API_ADMIN_URL: ` ${ADMIN} ` }).base, ADMIN, "spaces trimmed");
  assert.equal(parseAdminUrl("http://127.0.0.1:8443"), "http://127.0.0.1:8443", "http allowed on loopback only");
  assert.equal(parseAdminUrl("http://localhost:8443/"), "http://localhost:8443");
});

test("an unusable admin address is refused, never replaced by the public address", () => {
  for (const bad of [
    "http://admin.example.net", // token in clear text on the network
    "https://user:pass@admin.example.net",
    "https://admin.example.net/v1/updates",
    "https://admin.example.net/?x=1",
    "ftp://admin.example.net",
    "admin-host:8443",
    "pas une adresse",
  ]) {
    assert.throws(() => target({ KAONA_API_URL: PUBLIC_API, KAONA_API_ADMIN_URL: bad }), /KAONA_API_ADMIN_URL/, bad);
  }
});

test("admin address: the variable first, then the file named by KAONA_API_ADMIN_URL_FILE", () => {
  const readFile = files({ "admin-url.txt": `﻿${ADMIN}\r\n` });
  const fileEnv = { KAONA_API_URL: PUBLIC_API, KAONA_API_ADMIN_URL_FILE: "/secrets/admin-url.txt" };
  assert.deepEqual(resolvePublishTarget(fileEnv, { readFile }), { base: ADMIN, via: "admin", readBase: PUBLIC_API });
  assert.equal(resolvePublishTarget({ ...fileEnv, KAONA_API_ADMIN_URL: "http://127.0.0.1:8443" }, { readFile }).base, "http://127.0.0.1:8443");
  assert.throws(() => resolvePublishTarget(fileEnv, { readFile: files({ "admin-url.txt": "admin-host:8443" }) }), /KAONA_API_ADMIN_URL/);
  let read = 0;
  assert.equal(resolvePublishTarget({ KAONA_API_URL: PUBLIC_API }, { readFile: () => (read++, ADMIN) }).via, "public", "no file by default");
  assert.equal(read, 0, "nothing read without KAONA_API_ADMIN_URL_FILE");
});

const FILE_ENV = { KAONA_UPDATES_TOKEN_FLOW_FILE: "/secrets/own.txt", KAONA_UPDATES_TOKEN_FILE: "/secrets/common.txt" };

test("token: the app's own one (variable, then file) before any shared name", () => {
  const env = { ...FILE_ENV, KAONA_UPDATES_TOKEN_FLOW: "own-env", KAONA_UPDATES_TOKEN: "common", UPDATES_TOKEN: "global" };
  const readFile = files({ "own.txt": " own-file \n", "common.txt": "common-file" });
  const pick = (e, options) => resolveUpdatesToken(e, { readFile, ...options });
  assert.equal(appTokenNames("flow").fileVar, "KAONA_UPDATES_TOKEN_FLOW_FILE");
  assert.deepEqual(pick(env), { token: "own-env", source: "KAONA_UPDATES_TOKEN_FLOW", shared: false });
  assert.deepEqual(pick({ ...env, KAONA_UPDATES_TOKEN_FLOW: "  " }), { token: "own-file", source: "/secrets/own.txt", shared: false });
  assert.equal(pick(env, { app: "wheel" }).token, "common", "never another app's token");
});

test("token: shared names as a fallback, flagged", () => {
  const readFile = files({ "common.txt": " common-file \n", "own.txt": "own-file" });
  const pick = (env) => resolveUpdatesToken({ KAONA_UPDATES_TOKEN_FILE: FILE_ENV.KAONA_UPDATES_TOKEN_FILE, ...env }, { readFile });
  assert.deepEqual(pick({ KAONA_UPDATES_TOKEN: "common", UPDATES_TOKEN: "global" }), { token: "common", source: "KAONA_UPDATES_TOKEN", shared: true });
  assert.deepEqual(pick({ UPDATES_TOKEN: "global" }), { token: "global", source: "UPDATES_TOKEN", shared: true });
  assert.equal(pick({}).token, "common-file");
  assert.equal(pick({}).shared, true);
  assert.deepEqual(resolveUpdatesToken({}, { readFile: noFile }), { token: "", source: "", shared: false });
  let read = 0;
  assert.equal(resolveUpdatesToken({}, { readFile: () => (read++, "x") }).token, "", "no file by default");
  assert.equal(read, 0, "nothing read without a *_FILE variable");
});

test("SSH route: both variables required, no default, values checked", () => {
  assert.throws(() => resolveSshUpload({}), /KAONA_UPLOAD_SSH_HOST et KAONA_UPLOAD_SSH_API/);
  assert.throws(() => resolveSshUpload({ KAONA_UPLOAD_SSH_HOST: "build-host" }), /KAONA_UPLOAD_SSH_API/);
  assert.deepEqual(resolveSshUpload({ KAONA_UPLOAD_SSH_HOST: " build-host ", KAONA_UPLOAD_SSH_API: "http://127.0.0.1:8080/" }), {
    host: "build-host",
    api: "http://127.0.0.1:8080",
  });
  for (const host of ["-oProxyCommand=x", "a b", "h;rm"]) {
    assert.throws(() => resolveSshUpload({ KAONA_UPLOAD_SSH_HOST: host, KAONA_UPLOAD_SSH_API: "http://127.0.0.1:8080" }), /KAONA_UPLOAD_SSH_HOST/, host);
  }
  for (const api of ["ftp://x", "http://x/path", "http://u:p@x", "pas une adresse", "http://x/?q=1"]) {
    assert.throws(() => resolveSshUpload({ KAONA_UPLOAD_SSH_HOST: "h", KAONA_UPLOAD_SSH_API: api }), /KAONA_UPLOAD_SSH_API/, api);
  }
});

test("shared token warning: names what to set, never the token", () => {
  const secret = "s".repeat(40);
  const info = resolveUpdatesToken({ UPDATES_TOKEN: secret }, { readFile: noFile });
  const warning = sharedTokenWarning("flow", info);
  assert.match(warning, /UPDATES_TOKEN\).*KAONA_UPDATES_TOKEN_FLOW/);
  assert.ok(!warning.includes(secret));
  assert.equal(sharedTokenWarning("flow", resolveUpdatesToken({ KAONA_UPDATES_TOKEN_FLOW: secret }, { readFile: noFile })), "");
  assert.match(missingTokenMessage("flow"), /KAONA_UPDATES_TOKEN_FLOW.*KAONA_UPDATES_TOKEN_FLOW_FILE/);
});

test("dry run: flag or variable, and the token never appears in the output", () => {
  assert.equal(isDryRun(["--dry-run"], {}), true);
  assert.equal(isDryRun([], { KAONA_DRY_RUN: "1" }), true);
  assert.equal(isDryRun(["speech"], {}), false);
  const secret = "s".repeat(40);
  const out = describeTarget("speech", target({ KAONA_API_URL: PUBLIC_API, KAONA_API_ADMIN_URL: ADMIN }), { token: secret, source: "KAONA_UPDATES_TOKEN_FLOW", shared: false }).join("\n");
  assert.match(out, /admin\.example\.net\/v1\/updates\/speech\//);
  assert.ok(!out.includes(secret));
});

// The real scripts, in dry run: they print their choice and touch nothing (no network, no binary).
// Fake tokens, no *_FILE variable and an empty home folder: nothing of this machine is read, and should
// the dry-run guard fail, the server would answer 401 instead of publishing.
const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), "kaona-publish-test-"));
process.on("exit", () => fs.rmSync(emptyHome, { recursive: true, force: true }));
const FAKE = "jeton-factice-de-test";
// Only what the system needs to start a program: a failure shows what the script wrote.
const SYSTEM = Object.fromEntries(["PATH", "SystemRoot", "TEMP"].map((name) => [name, process.env[name]]).filter(([, value]) => value));

const repo = path.resolve(here, "..");
for (const script of ["installer/publish_win_update.mjs", "installer/publish_linux_update.mjs", "apps/macos/publish-update.mjs"]) {
  const run = (env) =>
    spawnSync(process.execPath, [path.join(repo, script), "--dry-run"], {
      env: {
        ...SYSTEM,
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        KAONA_API_ADMIN_URL: "",
        KAONA_API_URL: "",
        KAONA_API: "https://api.example.com",
        KAONA_API_ADMIN_URL_FILE: "",
        KAONA_UPDATES_TOKEN_FLOW_FILE: "",
        KAONA_UPDATES_TOKEN_FILE: "",
        KAONA_UPLOAD_SSH_HOST: "",
        KAONA_UPLOAD_SSH_API: "",
        KAONA_UPDATES_TOKEN_FLOW: FAKE,
        KAONA_UPDATES_TOKEN: FAKE,
        UPDATES_TOKEN: FAKE,
        ...env,
      },
      encoding: "utf8",
      timeout: 20000,
    });

  test(`${script} --dry-run: admin address if configured, public otherwise`, () => {
    const admin = run({ KAONA_API_ADMIN_URL: ADMIN });
    assert.equal(admin.status, 0, admin.stderr);
    assert.match(admin.stdout, /PUT\) : https:\/\/admin\.example\.net\/v1\/updates\/speech\/… \(KAONA_API_ADMIN_URL/);
    assert.match(admin.stdout, /GET \/check\) : https:\/\/api\.example\.com\//);
    assert.ok(!admin.stdout.includes(FAKE));
    assert.doesNotMatch(admin.stdout + admin.stderr, /signature Ed25519/, "nothing signed in a dry run");
    assert.match(admin.stdout, /KAONA_UPLOAD_SSH_HOST et KAONA_UPLOAD_SSH_API doivent être définis/, "no SSH host by default");
    const ssh = run({ KAONA_UPLOAD_SSH_HOST: "build-host", KAONA_UPLOAD_SSH_API: "http://127.0.0.1:8080" });
    assert.match(ssh.stdout, /par SSH, build-host \(KAONA_UPLOAD_SSH_HOST\)/);

    const pub = run({});
    assert.equal(pub.status, 0, pub.stderr);
    assert.match(pub.stdout, /PUT\) : https:\/\/api\.example\.com\/v1\/updates\/speech\/… \(adresse publique/);

    const bad = run({ KAONA_API_ADMIN_URL: "http://admin.example.net" });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /https/);
  });

  test(`${script} --dry-run: Flow's own token, a warning with the shared one`, () => {
    const own = run({});
    assert.match(own.stdout, /jeton : présent \(KAONA_UPDATES_TOKEN_FLOW\)/);
    assert.doesNotMatch(own.stdout, /AVERTISSEMENT/);

    const common = run({ KAONA_UPDATES_TOKEN_FLOW: "" });
    assert.equal(common.status, 0, common.stderr);
    assert.match(common.stdout, /jeton : présent \(KAONA_UPDATES_TOKEN\)/);
    assert.match(common.stdout, /AVERTISSEMENT/);
    assert.ok(!common.stdout.includes(FAKE));
  });
}

test("the publication and signing files describe usage only, no infrastructure or personal path", () => {
  const files = [
    "installer/publish-endpoint.mjs",
    "installer/publish_win_update.mjs",
    "installer/publish_linux_update.mjs",
    "installer/update-sig.mjs",
    "apps/macos/publish-update.mjs",
    "apps/desktop/scripts/sign-update.mjs",
    "apps/desktop/electron/update-signature.cjs",
  ];
  const banned = /tailnet|tailscale|cloudflare|\bnas\b|\.tauri|\.kaona-secrets|127\.0\.0\.1:\d|HANDOFFS/i;
  for (const file of files) {
    const text = fs.readFileSync(path.join(repo, file), "utf8");
    assert.doesNotMatch(text, banned, file);
    // Key and token files come from variables only.
    assert.doesNotMatch(text, /homedir/, file);
  }
});

test("no publication while a service address is missing; the message gives names only", (t) => {
  const full = Object.fromEntries(SERVICE_NAMES.map((n) => [n, "https://service.example.com"]));
  assert.deepEqual(missingServices(JSON.stringify(full)), []);
  assert.deepEqual(missingServices(""), [...SERVICE_NAMES]);
  assert.deepEqual(missingServices("{}"), [...SERVICE_NAMES]);
  assert.deepEqual(missingServices(JSON.stringify({ ...full, relay: "" })), ["relay"]);
  const said = [];
  t.mock.method(console, "error", (m) => said.push(m));
  t.mock.method(process, "exit", (code) => { throw new Error(`exit ${code}`); });
  const env = { KAONA_API: PUBLIC_API, KAONA_FLOW_UPDATES_TOKEN: "x" };
  assert.throws(() => openPublication(["speech"], env, { readServices: () => JSON.stringify({ api: PUBLIC_API }) }), /exit 1/);
  assert.match(said[0], /files, relay, site/);
  assert.doesNotMatch(said[0], /example\.com/);
});

test("a release that would refuse the published files is stopped before it is signed", async () => {
  const FILES = "https://files.example.com";
  const both = { api: PUBLIC_API, files: FILES };
  const url = `${FILES}/v1/updates/speech/files/a.exe`;
  const manifest = { files: [{ kind: "installer", url }, { kind: "other", url: "https://elsewhere.example/a.zip" }] };
  assert.deepEqual(refusedInstallers(manifest, both), []);
  assert.deepEqual(refusedInstallers(manifest, { api: PUBLIC_API }), [url]);
  assert.deepEqual(refusedInstallers(manifest, {}), [url]);
  const asked = [];
  const answer = (status) => async (address, options) => (asked.push([address, options.redirect]), { ok: status === 200, status, json: async () => manifest });
  await assertShippedAddresses(PUBLIC_API, "speech", both, answer(200));
  await assertShippedAddresses(PUBLIC_API, "speech", {}, answer(404));
  await assert.rejects(assertShippedAddresses(PUBLIC_API, "speech", { api: PUBLIC_API }, answer(200)), /KAONA_UPDATE_FILES_URL.*Rien n'a été publié/);
  await assert.rejects(assertShippedAddresses(PUBLIC_API, "speech", both, answer(500)), /HTTP 500/);
  assert.deepEqual(asked[0], [`${PUBLIC_API}/v1/updates/speech/latest.json`, "error"]);
  for (const script of ["installer/publish_win_update.mjs", "installer/publish_linux_update.mjs", "apps/macos/publish-update.mjs"]) {
    const src = fs.readFileSync(path.join(repo, script), "utf8");
    const at = src.indexOf("await assertShippedAddresses(");
    assert.ok(at > 0 && at < src.indexOf("signAndUploadSignature({"), script);
  }
});

test("public address: an https origin only, and the message never repeats the value", () => {
  for (const bad of [
    "http://api.example.com",
    "http://127.0.0.1:8080",
    "https://user:pass@api.example.com",
    "https://api.example.com/v1",
    "https://api.example.com/?x=1",
    "https://api.example.com/#a",
    "api.example.com",
  ]) {
    assert.throws(() => target({ KAONA_API: bad }, { legacyVar: "KAONA_API" }), (err) => /KAONA_API : une origine https/.test(err.message) && !err.message.includes("pass@"), bad);
  }
});

test("SSH route: http only towards the host itself", () => {
  const api = (value) => resolveSshUpload({ KAONA_UPLOAD_SSH_HOST: "build-host", KAONA_UPLOAD_SSH_API: value }).api;
  assert.equal(api("https://api.example.com"), "https://api.example.com");
  assert.equal(api("http://localhost:8080"), "http://localhost:8080");
  assert.equal(api("http://[::1]:8080"), "http://[::1]:8080");
  for (const bad of ["http://api.example.com", "http://192.0.2.10:8080", "https://a'b.example.com"]) {
    assert.throws(() => api(bad), /KAONA_UPLOAD_SSH_API/, bad);
  }
});

test("upload: the server must answer with the SHA-256 of the file sent", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaona-upload-test-"));
  try {
    const localPath = path.join(dir, "file.bin");
    fs.writeFileSync(localPath, "installer");
    const sha256 = crypto.createHash("sha256").update("installer").digest("hex");
    const send = (stdout, extra = {}) =>
      uploadFileOverSsh({
        localPath,
        remoteName: "file.bin",
        appKey: "speech",
        token: "t",
        ssh: { host: "build-host", api: "https://api.example.com" },
        spawn: (cmd) => (cmd === "scp" ? { status: 0 } : { status: 0, stdout, stderr: "" }),
        ...extra,
      });
    send(JSON.stringify({ ok: true, sha256 }));
    for (const answer of ["", "<html>moved</html>", "{}", JSON.stringify({ ok: true, sha256: "0".repeat(64) })]) {
      assert.throws(() => send(answer), /empreinte/, answer);
    }
    assert.throws(() => send(JSON.stringify({ sha256 }), { sha256: "1".repeat(64) }), /empreinte/, "the digest announced by the caller");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("release: the file name carries the version, which is the repository's", () => {
  const same = { a: "2.8.0", b: "2.8.0" };
  for (const name of ["Kaolu-Voice-Setup-2.8.0.exe", "Kaolu-Voice-2.8.0-linux-x86_64.deb", "dist/Kaolu-Voice-2.8.0-darwin-aarch64.zip"]) {
    assertReleaseVersion(name, "2.8.0", same);
  }
  for (const name of ["Kaolu-Voice-Setup-2.7.0.exe", "Kaolu-Voice-Setup-12.8.0.exe", "Kaolu-Voice-Setup-2.8.01.exe", "Kaolu-Voice-2.8.0.1.exe", "2.8.0/Setup.exe"]) {
    assert.throws(() => assertReleaseVersion(name, "2.8.0", same), /ne porte pas la version/, name);
  }
  assert.throws(() => assertReleaseVersion("Setup-2.8.0.exe", "2.8.0", { a: "2.8.0", b: "2.7.0" }), /b indique 2\.7\.0/);
  assert.throws(() => assertReleaseVersion("Setup-9.9.9.exe", "9.9.9"), /indique/);
  const versions = Object.values(repositoryVersions());
  assert.equal(versions.length, 2);
  for (const v of versions) assert.match(v, /^\d+\.\d+\.\d+$/);
});

test("after publishing: the announced version and digest are those of the file sent", () => {
  const sha256 = "a".repeat(64);
  const sent = { version: "2.8.0", sha256 };
  assertPublishedArtifact({ latestVersion: "2.8.0", signature: `sha256:${sha256}` }, sent);
  assert.throws(() => assertPublishedArtifact({ latestVersion: "2.7.0", signature: `sha256:${sha256}` }, sent), /version/);
  assert.throws(() => assertPublishedArtifact({ latestVersion: "2.8.0", signature: `sha256:${"b".repeat(64)}` }, sent), /empreinte/);
  assert.throws(() => assertPublishedArtifact({ latestVersion: "2.8.0", signature: null }, sent), /empreinte/);
});

test("the three scripts check the version before signing and refuse redirections", () => {
  for (const script of ["installer/publish_win_update.mjs", "installer/publish_linux_update.mjs", "apps/macos/publish-update.mjs"]) {
    const src = fs.readFileSync(path.join(repo, script), "utf8");
    const at = src.indexOf("assertReleaseVersion(", src.indexOf("openPublication(process"));
    assert.ok(at > 0 && at < src.indexOf("signAndUploadSignature({"), `${script}: version checked before signing`);
    assert.match(src, /method: "PUT",\s+redirect: "error",/, script);
    assert.match(src, /sha256: sha \}\);/, script);
    assert.match(src, /assertPublishedArtifact\(check, \{ version, sha256: sha \}\)/, script);
  }
});

test("signing key: read from a file only", () => {
  const names = ["KAONA_UPDATE_SIGNING_KEY", "KAONA_FLOW_UPDATE_PRIVATE_KEY"];
  const before = names.map((n) => process.env[n]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kaona-key-test-"));
  try {
    delete process.env.KAONA_UPDATE_SIGNING_KEY;
    process.env.KAONA_FLOW_UPDATE_PRIVATE_KEY = "0".repeat(64);
    assert.throws(() => readKeyMaterial(null), /KAONA_UPDATE_SIGNING_KEY/);
    const file = path.join(dir, "key");
    fs.writeFileSync(file, "from-file");
    assert.equal(readKeyMaterial(file), "from-file");
    process.env.KAONA_UPDATE_SIGNING_KEY = file;
    assert.equal(readKeyMaterial(null), "from-file");
  } finally {
    names.forEach((n, i) => (before[i] === undefined ? delete process.env[n] : (process.env[n] = before[i])));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
