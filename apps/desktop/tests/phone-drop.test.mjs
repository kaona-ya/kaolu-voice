// The phone's page of the clipboard: each item waits for a yes on this screen, the QR code's address
// is renewed, sizes and rates are bounded, and the server listens on the given addresses only.
// Loopback, ports given by the system, a throwaway folder. The same file is used by the apps that
// have this page.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const clip = require("../electron/kaona-clipboard.cjs");
const { createPhoneDrop } = require("../electron/phone-drop.cjs");
const { createHubListeners } = require("../electron/hub-listeners.cjs");

const HOST = "127.0.0.1";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function ask(port, method, route, body, { host = HOST, headers = {} } = {}) {
  return new Promise((resolve) => {
    const r = http.request({ host, port, method, path: route, agent: false, headers: { "Content-Type": "application/json", ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8"), headers: res.headers }));
    });
    r.on("error", (e) => resolve({ status: 0, body: e.code }));
    r.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
  });
}

/** The real hub on loopback; `answers` decides each question (a value, or a function of the question). */
async function withHub(run, answer = () => true) {
  const appDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kaona-phone-drop-"));
  const questions = [];
  const deps = {
    appDataDir,
    listAddresses: () => [{ ip: HOST }],
    ports: [0],
    confirmIncoming: async (info) => (questions.push(info), answer(info)),
  };
  const blobs = path.join(appDataDir, "Kaona Shared", "clipboard", "blobs");
  const start = async () => {
    clip.startLanHub(deps);
    await clip.lanHubReady();
    return clip.getLanHubInfo(deps);
  };
  try {
    const info = await start();
    const url = (i) => new URL(i.dropUrl).pathname;
    await run({
      deps, info, url, questions, start,
      drop: url(info),
      post: (route, body, opts) => ask(info.lanPort, "POST", route, body, opts),
      get: (route) => ask(info.lanPort, "GET", route),
      items: () => clip.loadItems(appDataDir),
      files: () => (fs.existsSync(blobs) ? fs.readdirSync(blobs) : []),
    });
  } finally {
    clip.stopLanHub();
    fs.rmSync(appDataDir, { recursive: true, force: true });
  }
}

/** The page's gate alone, with its own limits and clock. */
async function withGate({ limits, room = () => ({ kept: 0, free: Infinity }), confirm }, run) {
  const clock = { t: 1_000_000 };
  const drop = createPhoneDrop({ limits, now: () => clock.t });
  drop.newLink();
  const kept = [];
  const server = http.createServer((req, res) =>
    drop.receive(req, res, { sanitize: clip.sanitizeNetworkPayload, confirm, room, keep: async (x) => (kept.push(x), { item: { id: "x" } }) })
  );
  await new Promise((r) => server.listen(0, HOST, r));
  const { port } = server.address();
  try {
    await run({ drop, kept, clock, port, post: (body, opts) => ask(port, "POST", "/", body, opts) });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("an item is kept only after a yes, and the question says what comes from where", async () => {
  let decide;
  await withHub(
    async ({ post, drop, questions, items, files }) => {
      const sending = post(drop, { fileName: "photo.jpg.lnk", title: "photo.jpg", dataBase64: Buffer.from("x".repeat(3000)).toString("base64"), deviceName: "Phone\nof\u202Esomeone" });
      while (!questions.length) await wait(5);
      assert.deepEqual([items().length, files().length], [0, 0], "nothing on the disk while the question is open");
      const { signal, ...asked } = questions[0];
      assert.deepEqual(asked, { deviceName: "Phone\uFFFDof\uFFFDsomeone", remoteAddress: HOST, kind: "file", title: "photo.jpg.lnk", approxBytes: 3000 });
      assert.equal(signal.aborted, false);
      decide(false);
      const no = await sending;
      assert.deepEqual([no.status, JSON.parse(no.body)], [403, { ok: false, error: "declined" }]);
      assert.deepEqual([items().length, files().length], [0, 0], "a no leaves nothing");

      const again = post(drop, { kind: "text", text: "bonjour", filePath: "C:/Windows/win.ini", fromPhone: false });
      while (questions.length < 2) await wait(5);
      decide(true);
      assert.equal((await again).status, 200);
      assert.deepEqual(items().map((x) => [x.textPreview, x.fromPhone]), [["bonjour", true]]);
    },
    () => new Promise((r) => (decide = r))
  );
});

test("without anyone to ask, nothing is kept", () =>
  withGate({ confirm: undefined }, async ({ post, kept }) => {
    assert.equal((await post({ text: "x" })).status, 403);
    assert.deepEqual(kept, []);
  }));

test("no answer in time, a phone that leaves, or sharing turned off: refused, and the question goes away", () => {
  const signals = [];
  return withGate({ limits: { askMs: 80 }, confirm: ({ signal }) => (signals.push(signal), new Promise(() => {})) }, async ({ post, kept, port, drop }) => {
    assert.equal((await post({ text: "late" })).status, 403);
    assert.equal(signals[0].aborted, true);
    const r = http.request({ host: HOST, port, method: "POST", agent: false });
    r.on("error", () => {});
    r.end(JSON.stringify({ text: "gone" }));
    while (signals.length < 2) await wait(5);
    r.destroy();
    await wait(40);
    assert.equal(signals[1].aborted, true);
    const third = post({ text: "off" });
    while (signals.length < 3) await wait(5);
    drop.stop();
    assert.equal(signals[2].aborted, true);
    assert.equal((await third).status, 403);
    assert.deepEqual(kept, []);
  });
});

test("one question at a time: another item is told to come back", async () => {
  let decide;
  await withHub(
    async ({ post, drop, questions, items }) => {
      const first = post(drop, { text: "un" });
      while (!questions.length) await wait(5);
      const second = await post(drop, { text: "deux" });
      assert.deepEqual([second.status, JSON.parse(second.body).error], [409, "busy"]);
      assert.equal(questions.length, 1);
      decide(true);
      assert.equal((await first).status, 200);
      assert.deepEqual(items().map((x) => x.textPreview), ["un"]);
    },
    () => new Promise((r) => (decide = r))
  );
});

test("the address of the QR code is new at each start and each opening; a page already open goes on for a while", async () => {
  await withHub(async ({ deps, url, drop, get, post, start, info }) => {
    assert.match(drop, /^\/drop\/[0-9a-f]{32}$/);
    assert.equal(url(clip.getLanHubInfo(deps)), drop, "reading the state changes nothing");
    const opened = url(clip.getLanHubInfo(deps, { newLink: true }));
    assert.notEqual(opened, drop);
    assert.equal(url(clip.getLanHubInfo(deps)), opened, "the code on screen is the current one");
    assert.equal((await get(opened)).status, 200);
    assert.ok((await get(drop)).body.includes(drop), "the page already open posts to its own address");
    assert.equal((await post(drop, { text: "x" })).status, 200);
    clip.stopLanHub();
    assert.equal(clip.getLanHubInfo(deps).dropUrl, "");
    const next = await start();
    assert.ok(![drop, opened].includes(url(next)));
    assert.deepEqual((await Promise.all([drop, opened].map((r) => ask(next.lanPort, "GET", r)))).map((r) => r.status), [404, 404]);
    assert.ok(info.dropUrl);
  });

  const clock = { t: 0 };
  const gate = createPhoneDrop({ now: () => clock.t });
  gate.newLink();
  const old = gate.token();
  gate.newLink();
  clock.t += 9 * 60_000;
  gate.newLink();
  assert.equal(gate.accepts(old), true);
  clock.t += 61_000;
  assert.equal(gate.accepts(old), false, "ten minutes after it was replaced, whatever happened since");
  assert.equal(gate.accepts(gate.token()), true);
  assert.equal(gate.accepts(""), false);
});

test("three refusals in a row: every address given so far stops working, the QR code has a new one", async () => {
  let yes = false;
  await withHub(
    async ({ deps, drop, post, url, questions }) => {
      const send = async () => (await post(drop, { text: "x" })).status;
      assert.deepEqual([await send(), await send()], [403, 403]);
      yes = true;
      assert.equal(await send(), 200, "a yes starts the count again");
      yes = false;
      assert.deepEqual([await send(), await send(), await send(), await send()], [403, 403, 403, 404]);
      assert.equal(questions.length, 6);
      const now = url(clip.getLanHubInfo(deps));
      assert.notEqual(now, drop);
      yes = true;
      assert.equal((await post(now, { text: "x" })).status, 200);
    },
    () => yes
  );
});

test("size, rate and room are bounded, before any question", async () => {
  let asked = 0;
  const confirm = async () => (asked += 1, true);
  await withGate({ limits: { postsPerMinute: 2, bodyBytes: 2000 }, confirm }, async ({ post, clock, kept, port }) => {
    assert.equal((await post({ text: "a".repeat(3000) })).status, 413);
    // announced small or not at all: counted as it arrives
    const chunked = await new Promise((resolve) => {
      const r = http.request({ host: HOST, port, method: "POST", agent: false }, (res) => (res.resume(), resolve(res.statusCode)));
      r.write("a".repeat(1500));
      r.end("a".repeat(1500));
    });
    assert.equal(chunked, 413);
    const third = await post({ text: "x" });
    assert.deepEqual([third.status, third.headers["retry-after"]], [429, "60"]);
    clock.t += 60_000;
    assert.equal((await post({ text: "x" })).status, 200);
    assert.equal((await post("{")).status, 400);
    clock.t += 60_000;
    assert.equal((await post({ fileName: "x" })).status, 400);
    assert.deepEqual([asked, kept.length], [1, 1]);
  });
  asked = 0;
  let room = { kept: 90, free: Infinity };
  await withGate({ limits: { keptBytes: 100, spareBytes: 50 }, room: () => room, confirm }, async ({ post, kept }) => {
    assert.equal((await post({ text: "a".repeat(11) })).status, 507);
    assert.equal((await post({ text: "a".repeat(10) })).status, 200);
    room = { kept: 0, free: 55 };
    assert.equal((await post({ text: "a".repeat(10) })).status, 507);
    assert.deepEqual([asked, kept.length], [1, 1]);
  });
});

test("a full history lets its oldest items go with their files, never a pinned one nor a file from elsewhere", async () => {
  await withHub(async ({ deps, drop, post, items, files }) => {
    const mine = path.join(deps.appDataDir, "mine.txt");
    fs.writeFileSync(mine, "x");
    await clip.addClipboardItem({ kind: "text", text: "pinned", pinned: true }, deps);
    await clip.addClipboardItem({ kind: "text", text: "oldest" }, deps);
    const oldest = items()[0].filePath;
    const filler = Array.from({ length: 298 }, (_, i) => ({ id: `kc_f_${i}`, kind: "file", title: "f", filePath: mine, createdAt: new Date().toISOString() }));
    clip.saveItems([...filler, ...items()], deps.appDataDir);
    assert.equal(items().length, 300);
    assert.equal((await post(drop, { text: "from the phone" })).status, 200);
    const now = items();
    assert.equal(now.length, 300);
    assert.equal(now[0].textPreview, "from the phone");
    assert.equal(now.filter((x) => x.pinned).length, 1);
    assert.equal(fs.existsSync(oldest), false);
    assert.equal(files().length, 2, "the pinned item and the new one");
    assert.equal((await post(drop, { text: "another" })).status, 200);
    assert.equal(fs.existsSync(mine), true);
  });
});

test("an unknown address gets an empty 404", () =>
  withHub(async ({ get, post }) => {
    for (const r of [await get("/"), await get("//"), await get("/api/anything"), await get(`/drop/${"0".repeat(32)}`), await post(`/drop/${"0".repeat(32)}`, { text: "x" })]) {
      assert.deepEqual([r.status, r.body, r.headers["content-type"]], [404, "", undefined]);
    }
  }));

test("the server listens on the given addresses only, all on one port, and follows them", async (t) => {
  if (process.platform === "darwin") return t.skip("only 127.0.0.1 exists on macOS");
  const hub = createHubListeners();
  let ips = [HOST, "127.0.0.2"];
  let changes = 0;
  const reach = async (host, port) => (await ask(port, "GET", "/", undefined, { host })).status;
  try {
    await hub.start({ listAddresses: () => ips.map((ip) => ({ ip })), ports: [0], onRequest: (_q, res) => res.end("ok"), onChange: () => (changes += 1) });
    const { ip, port } = hub.address();
    assert.equal(ip, HOST);
    assert.deepEqual([await reach(HOST, port), await reach("127.0.0.2", port), await reach("127.0.0.3", port)], [200, 200, 0]);
    await hub.refresh();
    assert.equal(changes, 1, "nothing moves while the addresses stay the same");
    ips = ["127.0.0.3"];
    await hub.refresh();
    const now = hub.address();
    assert.equal(now.ip, "127.0.0.3");
    assert.deepEqual([await reach("127.0.0.3", now.port), await reach("127.0.0.2", now.port)], [200, 0]);
    ips = [];
    await hub.refresh();
    assert.equal(hub.address(), null, "no local network: nothing listens");
    assert.equal(changes, 3);
    ips = [HOST];
    await hub.refresh();
    assert.ok(hub.address());
  } finally {
    hub.stop();
  }
  assert.equal(hub.address(), null);
});

test("a network that comes back is found without anything being opened on screen", async () => {
  const hub = createHubListeners({ checkMs: 20 });
  let ips = [];
  try {
    await hub.start({ listAddresses: () => ips.map((ip) => ({ ip })), ports: [0], onRequest: (_q, res) => res.end(), onChange() {} });
    assert.equal(hub.address(), null);
    ips = [HOST];
    for (let i = 0; i < 50 && !hub.address(); i++) await wait(20);
    assert.equal(hub.address()?.ip, HOST);
  } finally {
    hub.stop();
  }
});

test("a port where another program of this computer answers is left to it", async (t) => {
  if (process.platform === "darwin") return t.skip("only 127.0.0.1 exists on macOS");
  const other = http.createServer((_q, res) => res.end("other"));
  await new Promise((r) => other.listen(0, HOST, r));
  const hub = createHubListeners();
  try {
    await hub.start({ listAddresses: () => [{ ip: "127.0.0.2" }], ports: [other.address().port, 0], onRequest: (_q, res) => res.end(), onChange() {} });
    assert.ok(hub.address());
    assert.notEqual(hub.address().port, other.address().port);
  } finally {
    hub.stop();
    other.close();
  }
});

test("turned off while it was starting, the server does not stay open", async () => {
  const hub = createHubListeners();
  const ready = hub.start({ listAddresses: () => [{ ip: HOST }], ports: [0], onRequest: (_q, res) => res.end(), onChange() {} });
  hub.stop();
  await ready;
  assert.equal(hub.address(), null);
});
