// Kaolu Clipboard stays on the local network (npm test): with every online address configured,
// adding, pinning, copying a link, sharing and deleting ask no server anything; an item's link is
// the one the running hub serves, never one read from the store. Every request of the process is
// watched (fetch, http, https, sockets, DNS), not only fetch.
import assert from "node:assert/strict";
import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const req = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Addresses of the tests: example.com only, never those of a build.
req("../electron/services.cjs").configure({ api: "https://api.example.com", relay: "https://relay.example.com", site: "https://www.example.com" });
const kc = req("../electron/kaona-clipboard.cjs");
const hubCjs = req("../electron/clipboard-hub.cjs");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("=== Kaolu Clipboard: local network only ===\n");

// Everything that leaves the process towards something else than this computer.
const outside = [];
const isLocal = (host) => !host || /^(localhost|127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/i.test(String(host));
const own = () => Object.values(os.networkInterfaces()).flat().map((i) => i.address);
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const { hostname } = new URL(String(url));
  if (isLocal(hostname) || own().includes(hostname)) return realFetch(url, init);
  outside.push(`fetch ${hostname}`);
  return { ok: false, status: 503, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
};
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = o && typeof o === "object" ? o.host : typeof args[1] === "string" ? args[1] : "";
  if (!isLocal(host) && !own().includes(host)) {
    outside.push(`socket ${host}`);
    process.nextTick(() => this.destroy(new Error("blocked by the test")));
    return this;
  }
  return realConnect.apply(this, args);
};
const realLookup = dns.lookup;
dns.lookup = function (host, ...rest) {
  if (!isLocal(host) && host !== os.hostname() && !net.isIP(host)) outside.push(`dns ${host}`);
  return realLookup.call(this, host, ...rest);
};

function makeFakeElectron({ stored = null, settings = null } = {}) {
  const handlers = new Map();
  const writes = [];
  const sent = [];
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "kaona-flow-local-"));
  if (settings) fs.writeFileSync(path.join(userData, "kaona-clipboard.json"), JSON.stringify(settings));
  if (stored) {
    const dir = path.join(userData, "Kaona Shared", "clipboard");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "items.json"), JSON.stringify(stored));
  }
  const deps = {
    app: { getPath: () => userData, isReady: () => true },
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    dialog: { showMessageBox: async () => ({ response: 1 }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    clipboard: { writeText: (t) => writes.push(t), readText: () => "from the system", writeImage: () => {}, readImage: () => ({ isEmpty: () => true }) },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }), createEmpty: () => ({ isEmpty: () => true }) },
    ClipboardItem: undefined,
    safeStorage: undefined,
    getParentWindow: () => undefined,
    getUiLanguage: () => "fr",
    broadcast: (channel, payload) => sent.push({ channel, payload }),
    lanOptions: { listAddresses: () => [{ ip: "127.0.0.1" }], advertise: false, browse: async () => [] },
    hubOptions: { listAddresses: () => [{ ip: "127.0.0.1" }], ports: [0] },
  };
  const invoke = (ch, ...args) => handlers.get(`kaona-flow:clipboard-${ch}`)({}, ...args);
  return { deps, handlers, invoke, userData, writes, sent };
}

/** Sharing on; the phone's page answers on loopback, on a port given by the system. */
async function turnOn(fx) {
  const { hub } = await fx.invoke("set-hub", true);
  const { origin, pathname } = new URL(hub.dropUrl);
  assert.equal((await realFetch(hub.dropUrl)).status, 200);
  return { base: origin, drop: pathname };
}

await test("the watch sees a request that leaves (check of the test itself)", async () => {
  await fetch("https://relay.example.com/x").catch(() => {});
  await new Promise((r) => req("node:https").get("https://relay.example.com/x").on("error", r));
  assert.ok(outside.some((x) => x.startsWith("fetch ")) && outside.some((x) => !x.startsWith("fetch ")), outside.join(", "));
  outside.length = 0;
});

await test("add, pin, paste, share from the phone, copy a link, delete: nothing leaves the computer", async () => {
  // The app's own long timers, if any, are run at once: a delayed request would show too.
  const ofTheApp = () => /[\\/]electron[\\/][\w-]+\.cjs/.test(new Error().stack);
  const realTimeout = globalThis.setTimeout;
  const realInterval = globalThis.setInterval;
  const late = [];
  const fx = makeFakeElectron();
  const hub = hubCjs.createClipboardHub(fx.deps);
  try {
    globalThis.setTimeout = (fn, ms, ...a) => (ms >= 1000 && ofTheApp() ? (late.push(fn), realTimeout(() => {}, 0)) : realTimeout(fn, ms, ...a));
    globalThis.setInterval = (fn, ms, ...a) => (ms >= 1000 && ofTheApp() ? (late.push(fn), realInterval(() => {}, 1e9).unref()) : realInterval(fn, ms, ...a));
    await hub.init();
    assert.equal((await fx.invoke("add-text", "sharing off")).copied, false, "no link to copy while sharing is off");
    assert.deepEqual(fx.writes, []);
    const { base, drop } = await turnOn(fx);
    const added = await fx.invoke("add-text", "sharing on");
    assert.equal(added.copied, true);
    await fx.invoke("dump-os");
    const dropped = await realFetch(base + drop, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "text", text: "from the phone" }) });
    assert.equal(dropped.status, 200);
    const { items } = await fx.invoke("state");
    assert.equal(items.length, 4);
    assert.ok(items.every((i) => i.hasLink), "the running hub serves the four items");
    await fx.invoke("toggle-pin", items[0].id);
    assert.equal((await fx.invoke("copy-link", items[0].id)).ok, true);
    for (const fn of late) await fn();
    for (const i of items) assert.equal((await fx.invoke("delete", i.id)).ok, true);
    await new Promise((r) => realTimeout(r, 200));
    assert.deepEqual(outside, [], "no request, no address looked up");
  } finally {
    globalThis.setTimeout = realTimeout;
    globalThis.setInterval = realInterval;
    await hub.shutdown();
    fs.rmSync(fx.userData, { recursive: true, force: true });
  }
});

await test("the copied link opens the item on the hub, and stops with it", async () => {
  const fx = makeFakeElectron();
  const hub = hubCjs.createClipboardHub(fx.deps);
  try {
    await hub.init();
    const { base } = await turnOn(fx);
    await fx.invoke("add-text", "à ouvrir");
    const link = new URL(fx.writes.at(-1));
    assert.match(link.pathname, /^\/s\/[0-9a-f]{32}$/);
    assert.equal(link.protocol, "http:");
    assert.equal(link.port, new URL(base).port);
    const raw = await realFetch(base + link.pathname.replace("/s/", "/raw/"));
    assert.equal(await raw.text(), "à ouvrir");
    assert.equal((await realFetch(base + link.pathname)).status, 200);
    const { items } = await fx.invoke("set-hub", false);
    assert.equal(items[0].hasLink, false);
    const before = fx.writes.length;
    assert.equal((await fx.invoke("copy-link", items[0].id)).ok, false);
    assert.equal(fx.writes.length, before, "the system clipboard is left alone");
  } finally {
    await hub.shutdown();
    fs.rmSync(fx.userData, { recursive: true, force: true });
  }
});

await test("items kept by an earlier version: their stored address is never shown nor copied", async () => {
  const now = new Date().toISOString();
  const old = "https://relay.example.com/s/";
  const long = "ab".repeat(16);
  const base = { kind: "text", cloudSynced: true, expiresIn: "7d", expiresAt: "2099-01-01T00:00:00.000Z", createdAt: now, deviceName: "PC", sizeBytes: 4, pinned: false };
  const stored = [
    { ...base, id: "kc_a_0123456789", title: "short id", textPreview: "un", shareUrl: old + "0123456789" },
    { ...base, id: `kc_b_${long}`, title: "long id", textPreview: "deux", shareUrl: old + long, lanShareUrl: "http://192.0.2.1:18770/s/x" },
    { ...base, id: `kc_c_${"cd".repeat(16)}`, title: "file gone", kind: "file", shareUrl: old + "c", filePath: path.join(os.tmpdir(), "kaona-clipboard-gone.bin") },
    { ...base, id: `kc_d_${"ef".repeat(16)}`, title: "too old", textPreview: "quatre", createdAt: "2020-01-01T00:00:00.000Z", shareUrl: old + "d" },
  ];
  const fx = makeFakeElectron({ stored });
  const hub = hubCjs.createClipboardHub(fx.deps);
  try {
    await hub.init();
    let { items } = await fx.invoke("state");
    assert.equal(items.length, 4, "the items stay in the list");
    assert.ok(items.every((i) => !i.hasLink), "sharing off: no link");
    assert.equal(/relay\.example|https?:/.test(JSON.stringify(items)), false);
    await turnOn(fx);
    ({ items } = await fx.invoke("state"));
    assert.deepEqual(items.map((i) => i.hasLink), [false, true, false, false]);
    for (const i of items) await fx.invoke("copy-link", i.id);
    assert.equal(fx.writes.length, 1);
    assert.ok(fx.writes[0].endsWith(`/s/${long}`) && fx.writes[0].startsWith("http://"));
    assert.equal(/relay\.example/.test(JSON.stringify(fx.sent) + fx.writes.join()), false);
    assert.deepEqual(outside, []);
  } finally {
    await hub.shutdown();
    fs.rmSync(fx.userData, { recursive: true, force: true });
  }
});

await test("settings of an earlier version: the choices stay, the unused key leaves the file", async () => {
  const KEY = "0123456789abcdef0123456789abcdef";
  const fx = makeFakeElectron({ settings: { lanHubEnabled: false, defaultExpiry: "30d", syncKey: KEY } });
  try {
    await hubCjs.createClipboardHub(fx.deps).init();
    assert.equal((await fx.invoke("state")).defaultExpiry, "30d");
    for (const name of fs.readdirSync(fx.userData)) {
      const file = path.join(fx.userData, name);
      if (fs.statSync(file).isFile()) assert.equal(fs.readFileSync(file, "utf8").includes(KEY), false, name);
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(fx.userData, "kaona-clipboard.json"), "utf8")), { lanHubEnabled: false, defaultExpiry: "30d" });
  } finally {
    fs.rmSync(fx.userData, { recursive: true, force: true });
  }
});

await test("sources: the clipboard modules name no online address and make no request", () => {
  for (const f of ["kaona-clipboard.cjs", "clipboard-hub.cjs", "flow-lan.cjs"]) {
    const src = fs.readFileSync(path.join(root, "electron", f), "utf8");
    assert.doesNotMatch(src, /services\.cjs|\bfetch\((?!'\$\{lanUrl\}')|require\(["']https["']\)|kaona-clipboard\/|X-Kaona-/, f);
  }
  const preload = fs.readFileSync(path.join(root, "electron/preload.cjs"), "utf8");
  const used = [...preload.matchAll(/"kaona-flow:clipboard-([a-z-]+)"/g)].map((m) => m[1]).filter((c) => !["updated", "received"].includes(c));
  const fx = makeFakeElectron();
  hubCjs.createClipboardHub(fx.deps).init();
  assert.deepEqual([...new Set(used)].sort(), [...fx.handlers.keys()].map((k) => k.replace("kaona-flow:clipboard-", "")).sort(), "preload and hub offer the same channels");
  fs.rmSync(fx.userData, { recursive: true, force: true });
  assert.equal(typeof kc.lanLinkOf, "function");
});

console.log(`\n${passed}/6 passed.`);
process.exit(passed === 6 ? 0 : 1);
