// Tests for Kaolu Clipboard in Kaolu Voice (npm test).
// Sections 1-5 are ported from Kaolu Capture's scripts/check.mts (same module, same hardening);
// the others cover what Kaolu Voice adds around it (electron/clipboard-hub.cjs): the phone drop
// page, and items between computers over kaona-lan/1 (electron/flow-lan.cjs).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const req = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Addresses of the tests: example.com only, never those of a build.
req("../electron/services.cjs").configure({ api: "https://api.example.com", relay: "https://relay.example.com" });
const kc = req("../electron/kaona-clipboard.cjs");
const hubCjs = req("../electron/clipboard-hub.cjs");
const { createClipboardCompat } = req("../electron/clipboard-compat.cjs");
const { generateQrSvg } = req("../electron/qr-svg.cjs");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("=== Kaolu Clipboard (Kaolu Voice) ===\n");

// 1. LAN links need a long, unexpired slug (Capture test 19.7).
await test("LAN links: long slug required, expired items refused", () => {
  const nowIso = new Date().toISOString();
  const longSlug = "a1".repeat(16);
  const items = [
    { id: "kc_old_abcd1234", createdAt: nowIso, expiresIn: "7d" },
    { id: `kc_new_${longSlug}`, createdAt: nowIso, expiresIn: "7d" },
    { id: `kc_exp_${"b".repeat(32)}`, createdAt: new Date(Date.now() - 2 * 86400e3).toISOString(), expiresIn: "24h" },
  ];
  assert.equal(kc.findLanServableItem(items, "abcd1234"), null, "short slug refused");
  assert.equal(kc.findLanServableItem(items, longSlug)?.id, `kc_new_${longSlug}`);
  assert.equal(kc.findLanServableItem(items, "b".repeat(32)), null, "expired item refused");
  assert.equal(kc.isItemExpired({ createdAt: "2000-01-01T00:00:00Z", expiresIn: "forever" }), false);
  assert.equal(kc.isItemExpired({ expiresIn: "7d" }), true, "invalid date = expired");
});

// 1b. A phone reads the code only if it finds the format bits, written twice, where ISO/IEC 18004 puts them.
await test("QR code: format and version bits in both places, quiet zone of four modules", () => {
  // The 18 version bits of the standard (table D.1); smaller codes have none.
  const versionBits = { 7: 0x07c94, 8: 0x085bc, 9: 0x09a99, 10: 0x0a4d3, 11: 0x0bbf6, 12: 0x0c762, 13: 0x0d847 };
  const seen = new Set();
  for (const text of ["HELLO", `http://192.0.2.10:18770/drop/${"a1".repeat(16)}`, ...[150, 190, 225, 270, 315, 360, 425].map((n) => "x".repeat(n))]) {
    const svg = generateQrSvg(text);
    const size = Number(/viewBox="0 0 (\d+)/.exec(svg)[1]) - 8;
    const dark = new Set([...svg.matchAll(/M(\d+),(\d+)h1/g)].map(([, x, y]) => `${x - 4},${y - 4}`));
    assert.ok([...dark].every((k) => k.split(",").every((v) => v >= 0 && v < size)), "nothing drawn in the quiet zone");
    // (x, y) of each bit, bit 0 first.
    const first = [...[0, 1, 2, 3, 4, 5, 7, 8].map((y) => [8, y]), ...[7, 5, 4, 3, 2, 1, 0].map((x) => [x, 8])];
    const second = [...Array.from({ length: 8 }, (_, i) => [size - 1 - i, 8]), ...Array.from({ length: 7 }, (_, i) => [8, size - 7 + i])];
    for (const copy of [first, second]) {
      const bits = copy.reduce((sum, [x, y], i) => sum | (dark.has(`${x},${y}`) ? 1 << i : 0), 0);
      assert.equal(bits, 0x77c4, "level L, mask 0");
    }
    const version = (size - 17) / 4;
    if (version < 7) continue;
    seen.add(version);
    const cells = Array.from({ length: 18 }, (_, i) => [size - 11 + (i % 3), Math.floor(i / 3)]);
    for (const copy of [cells, cells.map(([x, y]) => [y, x])]) {
      const bits = copy.reduce((sum, [x, y], i) => sum | (dark.has(`${x},${y}`) ? 1 << i : 0), 0);
      assert.equal(bits, versionBits[version], `version ${version}`);
    }
  }
  assert.deepEqual([...seen], [7, 8, 9, 10, 11, 12, 13]);
});

await test("QR code: a pairing link with every address it may carry is drawn, a longer text is not", () => {
  const addresses = Array.from({ length: 8 }, (_, i) => ({ host: `192.0.2.${101 + i}`, port: 40123 + i }));
  const uri = req("../electron/lan/pairing.cjs").buildPairUri({ id: Buffer.alloc(32, 7), addresses, secret: Buffer.alloc(16, 9), expiresAt: 1800000000000 });
  assert.ok(uri.length > 192);
  assert.ok(kc.getQrForUrl(uri).svg.startsWith("<svg "));
  assert.equal(generateQrSvg("x".repeat(426)), null);
});

// 2. Computers reach each other through kaona-lan only: no UDP presence, no unauthenticated push.
await test("No UDP presence and no unauthenticated push between computers", () => {
  for (const f of ["electron/kaona-clipboard.cjs", "electron/clipboard-hub.cjs", "electron/flow-lan.cjs"]) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    assert.doesNotMatch(src, /require\(["']dgram["']\)/, `${f} opens no UDP socket`);
    assert.doesNotMatch(src, /\/api\/lan\/(receive|prove)/, `${f} serves no push route`);
    assert.doesNotMatch(src, /kaona-localsend/, f);
  }
  for (const gone of ["sendItemToLanPeer", "verifyLanPeer", "buildUdpPresencePacket", "parseUdpPresencePacket", "computeLanProof"]) {
    assert.equal(kc[gone], undefined, `${gone} removed`);
  }
});

// 3. Network payloads cannot name local files or internal fields.
await test("Network payloads: local paths, ids and share URLs dropped", () => {
  const clean = kc.sanitizeNetworkPayload({
    kind: "file",
    filePath: "C:/Windows/win.ini",
    id: "../../x",
    slug: "evil",
    shareUrl: "https://evil.example",
    fileName: "a".repeat(500),
    text: "hello",
    expiresIn: "forever",
  });
  assert.equal(clean.filePath, undefined);
  assert.equal(clean.id, undefined);
  assert.equal(clean.slug, undefined);
  assert.equal(clean.shareUrl, undefined);
  assert.equal(clean.fileName.length, 160);
  assert.equal(clean.text, "hello");
});

// 5. Clipboard wrapper works on Electron 45's asynchronous API (Capture test 24).
await test("Clipboard wrapper: Electron 45 asynchronous API", async () => {
  let stored = [];
  class FakeItem {
    constructor(entries) {
      this.entries = entries;
      this.types = Object.keys(entries);
    }
    async getType(t) {
      return this.entries[t];
    }
  }
  const modern = {
    write: async (items) => {
      stored = items;
    },
    read: async () => stored,
    writeText: async (t) => {
      stored = [new FakeItem({ "text/plain": t })];
    },
    readText: async () => stored[0]?.entries["text/plain"] || "",
  };
  const fakeImage = (buf) => ({ isEmpty: () => !buf, toPNG: () => buf, getSize: () => ({ width: 1, height: 1 }) });
  const cb = createClipboardCompat({
    clipboard: modern,
    nativeImage: { createFromBuffer: (b) => fakeImage(b.length ? b : null), createEmpty: () => fakeImage(null) },
    ClipboardItem: FakeItem,
  });
  assert.equal(cb.legacy, false);
  assert.equal(await cb.writeText("bonjour"), true);
  assert.equal(await cb.readText(), "bonjour");
  assert.ok(generateQrSvg("http://192.0.2.10:18770/drop/0123456789abcdef0123456789abcdef").startsWith("<svg"));
});

// 6. Kaolu Voice glue: confirm dialog (15 languages), renderer views.
await test("Flow glue: 60 s confirm dialog in 15 languages, safe renderer views", () => {
  const langs = ["en", "fr", "es", "de", "it", "pt", "nl", "pl", "tr", "ru", "ar", "sv", "ja", "ko", "zh"];
  assert.deepEqual(Object.keys(hubCjs.CONFIRM_I18N).sort(), [...langs].sort());
  for (const l of langs) {
    const o = hubCjs.buildConfirmDialogOptions({ deviceName: "Phone", remoteAddress: "192.0.2.9", kind: "text", approxBytes: 2048 }, l);
    assert.equal(o.buttons.length, 2);
    assert.equal(o.defaultId, 0, "default answer is Decline");
    assert.equal(o.cancelId, 0, "closing the dialog declines");
    assert.ok(o.detail.includes("192.0.2.9"));
  }
  assert.equal(hubCjs.buildConfirmDialogOptions({}, "xx").buttons[1], "Accept", "unknown language falls back to English");
  const view = hubCjs.toRendererItem({
    id: "kc_x_" + "a".repeat(32),
    kind: "file",
    filePath: "C:/Users/user/secret/path.txt",
    localBridgeUrl: "http://127.0.0.1:18769/x",
    thumbnailDataUrl: "javascript:alert(1)",
    createdAt: new Date().toISOString(),
    expiresIn: "7d",
  });
  assert.equal(view.filePath, undefined, "no local path sent to the renderer");
  assert.equal(view.localBridgeUrl, undefined);
  assert.equal(view.thumbnailDataUrl, undefined, "only data:image thumbnails");
});

// Fake Electron for the hub tests.
function makeFakeElectron({ confirmAnswer = 0, pickedFiles = [], lanPeerAt = () => [] } = {}) {
  const handlers = new Map();
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "kaona-flow-clip-"));
  const dialogCalls = [];
  const writes = [];
  const deps = {
    app: { getPath: () => userData, isReady: () => true },
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    dialog: {
      showMessageBox: async (...args) => {
        dialogCalls.push(args[args.length - 1]);
        return { response: confirmAnswer };
      },
      showOpenDialog: async () => (pickedFiles.length ? { canceled: false, filePaths: pickedFiles } : { canceled: true, filePaths: [] }),
    },
    clipboard: { writeText: (t) => writes.push(t), readText: () => "", writeImage: () => {}, readImage: () => ({ isEmpty: () => true }) },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }), createEmpty: () => ({ isEmpty: () => true }) },
    ClipboardItem: undefined,
    safeStorage: undefined,
    getParentWindow: () => undefined,
    getUiLanguage: () => "fr",
    broadcast: () => {},
    // kaona-lan on the loopback, no mDNS: the other computer's address comes from the test
    lanOptions: { listAddresses: () => [{ ip: "127.0.0.1" }], advertise: false, browse: async () => lanPeerAt() },
    hubOptions: { listAddresses: () => [{ ip: "127.0.0.1" }], ports: [0] },
  };
  const invoke = (ch, ...args) => handlers.get(ch)({}, ...args);
  return { deps, handlers, invoke, userData, dialogCalls, writes, setAnswer: (n) => (confirmAnswer = n) };
}

await test("Flow drop page: 15 languages, no text written in the page", () => {
  const langs = Object.keys(hubCjs.CONFIRM_I18N);
  assert.deepEqual(Object.keys(kc.DROP_PAGE_I18N).sort(), [...langs].sort());
  const slots = (t) => (t.match(/\{pc\}/g) || []).length;
  for (const l of langs) {
    for (const [key, en] of Object.entries(kc.DROP_PAGE_I18N.en)) {
      assert.ok(kc.DROP_PAGE_I18N[l][key]?.trim(), `${l}.${key}`);
      assert.equal(slots(kc.DROP_PAGE_I18N[l][key]), slots(en), `${l}.${key}`);
    }
    const html = kc.renderMobileHubHtml("/drop/x", "Desk-$&", l);
    assert.ok(html.includes(`<html lang="${l}" dir="${l === "ar" ? "rtl" : "ltr"}">`), l);
    assert.ok(html.includes("Desk-$&"), "the machine name passes as it is");
    assert.doesNotThrow(() => new Function(html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"))), l);
  }
  assert.ok(kc.renderMobileHubHtml("/drop/x", "Desk", "xx").includes('<html lang="en"'), "unknown language falls back to English");

  const source = String(kc.renderMobileHubHtml).replace(/\r\n/g, "\n");
  const markup = source.slice(source.indexOf("<body>"), source.indexOf("<script>")).replace(/\$\{[^}]*\}\)?\}?/g, "");
  const between = [...markup.matchAll(/>([^<>]+)</g)].map((m) => m[1].trim()).filter((t) => /\p{L}{3}/u.test(t) && t !== "Kaolu Voice");
  assert.deepEqual(between, []);
  assert.deepEqual([...markup.matchAll(/(?:placeholder|aria-label|title|alt)="([^"$]+)"/g)].map((m) => m[1]), []);
  assert.equal(source.replace(/\$\{[^}]*\}/g, "").match(/textContent = [^;]*['"`]/g), null);
});

// 7. Defaults; the renderer cannot name a peer address.
await test("Flow hub: off by default, peers by id only", async () => {
  const fx = makeFakeElectron();
  try {
    await hubCjs.createClipboardHub(fx.deps).init();
    const st = await fx.invoke("kaona-flow:clipboard-state");
    assert.equal(st.lanHubEnabled, false, "LAN hub off by default");
    assert.equal(st.hubRunning, false);
    assert.equal(st.devices.listening, false, "kaona-lan not listening by default");
    assert.deepEqual(st.devices.peers, []);
    await fx.invoke("kaona-flow:clipboard-set-expiry", "24h");
    const settingsFile = JSON.parse(fs.readFileSync(path.join(fx.userData, "kaona-clipboard.json"), "utf8"));
    assert.deepEqual(settingsFile, { lanHubEnabled: false, defaultExpiry: "24h" });

    // Sharing off: sending to a computer is refused, an address from the renderer is ignored.
    await fx.invoke("kaona-flow:clipboard-add-text", "hello");
    const items = (await fx.invoke("kaona-flow:clipboard-state")).items;
    assert.equal(items.length, 1);
    assert.equal(items[0].filePath, undefined);
    const sent = await fx.invoke("kaona-flow:clipboard-send-peer", { itemId: items[0].id, peerId: "node_x", ip: "192.0.2.1", port: 80 });
    assert.equal(sent.ok, false);
    assert.equal(await fx.invoke("kaona-flow:clipboard-delete", "../../etc").then((r) => r.ok), false, "bad id refused");
  } finally {
    fs.rmSync(fx.userData, { recursive: true, force: true });
  }
});

// 8. Real HTTP hub: the phone drop page works, nothing else may push an item.
await test("LAN hub: the QR drop page adds items, the old push routes are gone", async () => {
  const realFetch = globalThis.fetch;
  const fx = makeFakeElectron({ confirmAnswer: 0 });
  const hub = hubCjs.createClipboardHub(fx.deps);
  await hub.init();
  try {
    const on = await fx.invoke("kaona-flow:clipboard-set-hub", true);
    assert.equal(on.hubRunning, true);
    const st = await fx.invoke("kaona-flow:clipboard-state");
    const port = st.hub.lanPort;
    const page = await (await realFetch(`http://127.0.0.1:${port}/drop/${st.hub.dropUrl.split("/drop/")[1]}`)).text();
    assert.ok(page.includes('<html lang="fr"'), "the page follows the window's language");
    assert.equal(st.devices.listening, true, "kaona-lan listens while sharing is on");
    const unknown = await realFetch(`http://127.0.0.1:${port}/`);
    assert.deepEqual([unknown.status, await unknown.text()], [404, ""], "an unknown address says nothing");
    assert.ok(/\/drop\/[0-9a-f]{32}$/.test(st.hub.dropUrl), "128-bit drop token");
    const post = (where, body, extra = {}) =>
      realFetch(`http://127.0.0.1:${port}${where}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...extra },
        body: JSON.stringify(body),
      });
    // The old push and proof routes store nothing and ask nothing.
    await post("/api/lan/receive", { kind: "text", text: "from a peer", deviceName: "Peer" });
    assert.equal((await realFetch(`http://127.0.0.1:${port}/api/lan/prove?c=${"0".repeat(32)}`)).status, 404);
    assert.equal(fx.dialogCalls.length, 0, "nobody asked");
    assert.equal((await fx.invoke("kaona-flow:clipboard-state")).items.length, 0, "nothing stored");
    // Cross-origin browser request refused.
    const dropPath = "/drop/" + st.hub.dropUrl.split("/drop/")[1];
    const xo = await post(dropPath, { kind: "text", text: "x" }, { Origin: "http://evil.example" });
    assert.equal(xo.status, 403);
    // DNS-rebinding host refused (fetch cannot override Host: use node:http).
    const rebindStatus = await new Promise((resolve) => {
      const r = http.request({ host: "127.0.0.1", port, path: "/", headers: { Host: "evil.example" } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      r.on("error", () => resolve(0));
      r.end();
    });
    assert.equal(rebindStatus, 403, "foreign Host header refused");
    // The phone that scanned the QR code sends an item: the person is asked, a no keeps nothing.
    const refused = await post(dropPath, { kind: "text", text: "no thanks", deviceName: "Phone" });
    assert.equal(refused.status, 403);
    assert.equal(fx.dialogCalls.length, 1);
    assert.equal(fx.dialogCalls[0].buttons[1], "Accepter", "the same question as for a computer, in the UI language");
    assert.match(fx.dialogCalls[0].detail, /Phone \(127\.0\.0\.1\)/);
    assert.ok(fx.dialogCalls[0].signal, "the question ends by itself after 60 s");
    assert.equal((await fx.invoke("kaona-flow:clipboard-state")).items.length, 0, "nothing stored after a no");
    // Opening the panel renews the QR code's address, reading the state does not.
    assert.equal((await fx.invoke("kaona-flow:clipboard-state")).hub.dropUrl, st.hub.dropUrl);
    assert.notEqual((await fx.invoke("kaona-flow:clipboard-state", true)).hub.dropUrl, st.hub.dropUrl);
    // After a yes it is kept; a remote file path is ignored.
    fx.setAnswer(1);
    const ok = await post(dropPath, { kind: "text", text: "from the phone", filePath: "C:/Windows/win.ini" });
    assert.equal(ok.status, 200);
    const items = (await fx.invoke("kaona-flow:clipboard-state")).items;
    assert.equal(items.length, 1);
    assert.equal(items[0].textPreview, "from the phone");
    assert.equal(items[0].kind, "text", "a remote filePath is ignored");
  } finally {
    await fx.invoke("kaona-flow:clipboard-set-hub", false);
    assert.equal((await fx.invoke("kaona-flow:clipboard-state")).devices.listening, false, "off: kaona-lan stops listening");
    await hub.shutdown();
    fs.rmSync(fx.userData, { recursive: true, force: true });
  }
});

// 10. A picked video is copied: deleting the item never deletes the user's original file.
await test("Add files: originals are copied, deleting an item keeps the user's file", async () => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "my-clipboard-videos-"));
  const video = path.join(userDir, "clipboard-demo.mp4");
  fs.writeFileSync(video, Buffer.alloc(2048, 7));
  const fx = makeFakeElectron({ pickedFiles: [video] });
  const hub = hubCjs.createClipboardHub(fx.deps);
  try {
    await hub.init();
    const res = await fx.invoke("kaona-flow:clipboard-add-files");
    assert.equal(res.ok, true);
    assert.equal(res.copied, false, "no live link (hub off): nothing copied");
    assert.equal(fx.writes.length, 0, "the OS clipboard was not overwritten");
    const stored = kc.loadItems(fx.userData);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].kind, "file", "videos picked by the user are stored as files");
    assert.notEqual(path.resolve(stored[0].filePath), path.resolve(video), "a copy, not the original path");
    assert.ok(fs.existsSync(stored[0].filePath));
    await fx.invoke("kaona-flow:clipboard-delete", stored[0].id);
    assert.ok(fs.existsSync(video), "the user's original video is still there");
    assert.equal(fs.existsSync(stored[0].filePath), false, "the stored copy is gone");
  } finally {
    fs.rmSync(userDir, { recursive: true, force: true });
    fs.rmSync(fx.userData, { recursive: true, force: true });
  }
});

// 12. UI strings: every clipboard key exists in the 15 languages.
await test("15 languages: every Kaolu Clipboard string is translated", () => {
  const src = fs.readFileSync(path.join(root, "src/i18n/translations.ts"), "utf8");
  const keys = [...src.slice(0, src.indexOf("} as const;")).matchAll(/"((?:nav\.clipboard|clip\.[a-zA-Z0-9.]+))":/g)].map((m) => m[1]);
  assert.ok(keys.length >= 40);
  for (const lang of ["FR", "ES", "DE", "IT", "PT", "NL", "PL", "TR", "RU", "AR", "SV", "JA", "ZH", "KO"]) {
    const start = src.indexOf(`const ${lang}_STRINGS`);
    const end = src.indexOf("\n};", start);
    const block = src.slice(start, end);
    for (const k of keys) assert.ok(block.includes(`"${k}":`), `${lang} misses ${k}`);
  }
});

// 13. No item points at 127.0.0.1:18769 any more: that port is Kaolu Capture's bridge.
await test("new items carry no link: neither Kaolu Capture's port 18769 nor another address", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kf-clip-"));
  try {
    const res = await kc.addClipboardItem(
      { text: "bonjour" },
      { appDataDir: tmp, clipboard: { writeText() {}, writeImage() {} }, nativeImage: null }
    );
    assert.equal(res.ok, true);
    assert.equal(res.item.localBridgeUrl, undefined);
    assert.match(res.item.id, /^kc_[a-z0-9]+_[a-f0-9]{32}$/, "an id long enough for a LAN link");
    const raw = fs.readFileSync(path.join(tmp, "Kaona Shared", "clipboard", "items.json"), "utf8");
    assert.equal(/https?:/.test(raw), false, "nothing stored points at an address");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const src = fs.readFileSync(path.join(root, "electron/kaona-clipboard.cjs"), "utf8");
  assert.equal(/bridgePort|localBridgeUrl\s*[,:=]/.test(src), false, "no bridge port left in the module");
});

// 14. Window and IPC lock-down (window-security.cjs 1.2.0; ported from Kaolu Ring 4i).
await test("window-security.cjs 1.2.0: pages, navigation, IPC senders, webPreferences, wiring", async () => {
  const sec = req("../electron/window-security.cjs");
  assert.equal(sec.WINDOW_SECURITY_VERSION, "1.2.0");
  const { pathToFileURL } = await import("node:url");
  const indexHtml = path.join(root, "dist", "index.html");
  const match = sec.createAppPageMatcher({ isDev: false, devOrigin: "http://127.0.0.1:5179", indexHtmlPath: indexHtml });
  const appUrl = pathToFileURL(indexHtml).href + "?window=pill";
  assert.equal(match(appUrl), true);
  for (const bad of ["https://evil.example/", "file:///C:/Windows/win.ini", pathToFileURL(path.join(root, "dist", "other.html")).href, "http://127.0.0.1:5179/", "", "javascript:alert(1)"]) {
    assert.equal(match(bad), false, "refused: " + bad);
  }
  const dev = sec.createAppPageMatcher({ isDev: true, devOrigin: "http://127.0.0.1:5179", indexHtmlPath: indexHtml });
  assert.equal(dev("http://127.0.0.1:5179/?window=dashboard"), true);
  assert.equal(dev("http://127.0.0.1:5180/"), false);

  const appHandlers = {};
  sec.installNavigationGuards({ on: (ev, fn) => (appHandlers[ev] = fn) }, match);
  const wc = {};
  let openHandler = null;
  appHandlers["web-contents-created"]({}, { on: (ev, fn) => (wc[ev] = fn), setWindowOpenHandler: (fn) => (openHandler = fn) });
  const nav = (ev, url) => { let p = false; wc[ev]({ preventDefault: () => (p = true) }, url); return p; };
  assert.equal(nav("will-navigate", "https://evil.example/"), true);
  assert.equal(nav("will-navigate", appUrl), false);
  assert.equal(nav("will-redirect", "https://evil.example/"), true);
  assert.equal(nav("will-attach-webview"), true);
  assert.deepEqual(openHandler(), { action: "deny" });

  const reg = {};
  const fakeIpc = { handle: (c, fn) => (reg["h:" + c] = fn), on: (c, fn) => (reg["o:" + c] = fn) };
  sec.installIpcSenderGuard(fakeIpc, match);
  let calls = 0;
  fakeIpc.handle("x", () => ++calls);
  fakeIpc.on("y", () => ++calls);
  assert.equal(reg["h:x"]({ senderFrame: { url: appUrl } }), 1);
  assert.throws(() => reg["h:x"]({ senderFrame: { url: "https://evil.example/" } }), /Untrusted IPC sender/);
  reg["o:y"]({ senderFrame: { url: "https://evil.example/" } });
  assert.equal(calls, 1, "foreign message ignored");
  const before = fakeIpc.handle;
  sec.installIpcSenderGuard(fakeIpc, match);
  assert.equal(fakeIpc.handle, before, "guard installed once");
  assert.deepEqual(
    { ...sec.secureWebPreferences("/p.cjs", { sandbox: false, nodeIntegration: true, backgroundThrottling: false }) },
    { backgroundThrottling: false, preload: "/p.cjs", contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false }
  );

  // Wiring in main.cjs: same file as Kaolu Ring's, guards before any IPC handler and window.
  const wheel = path.resolve(root, "../../../kaona-wheel/electron/window-security.cjs");
  if (fs.existsSync(wheel)) {
    // Line endings differ between checkouts (core.autocrlf gives CRLF here), not the content.
    const text = (file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    assert.equal(text(path.join(root, "electron/window-security.cjs")), text(wheel), "copied unchanged");
  }
  const main = fs.readFileSync(path.join(root, "electron/main.cjs"), "utf8");
  const guard = main.indexOf("windowSecurity.installIpcSenderGuard(ipcMain");
  const nav0 = main.indexOf("windowSecurity.installNavigationGuards(app");
  assert.ok(guard > 0 && nav0 > 0);
  assert.ok(guard < main.indexOf("ipcMain.on(") && guard < main.indexOf("ipcMain.handle("), "IPC guard first");
  assert.ok(nav0 < main.indexOf("new BrowserWindow("), "navigation guard before the first window");
  assert.equal(/webPreferences:\s*\{/.test(main), false, "every window uses secureWebPreferences");
});

// 15. Two computers: paired by code on both screens, an item sent arrives after one OK.
await test("kaona-lan: paired computers exchange an item after one OK", async () => {
  const toAddr = (a) => ({ host: a.split(":")[0], port: Number(a.split(":")[1]) });
  let bAddrs = [];
  let aAddrs = [];
  const A = makeFakeElectron({ confirmAnswer: 1, lanPeerAt: () => bAddrs });
  const B = makeFakeElectron({ confirmAnswer: 1, lanPeerAt: () => aAddrs });
  const hubA = hubCjs.createClipboardHub(A.deps);
  const hubB = hubCjs.createClipboardHub(B.deps);
  await hubA.init();
  await hubB.init();
  try {
    // Sharing off: no pairing.
    assert.equal((await B.invoke("kaona-flow:clipboard-pair-start", "code")).ok, false);
    await A.invoke("kaona-flow:clipboard-set-hub", true);
    await B.invoke("kaona-flow:clipboard-set-hub", true);
    assert.deepEqual(await B.invoke("kaona-flow:clipboard-pair-start", "code"), { ok: true });
    const stB = await B.invoke("kaona-flow:clipboard-state");
    assert.equal(stB.devices.pairing.mode, "code");
    bAddrs = stB.devices.addresses.map(toAddr);
    aAddrs = (await A.invoke("kaona-flow:clipboard-state")).devices.addresses.map(toAddr);
    const paired = await A.invoke("kaona-flow:clipboard-pair-code", stB.devices.addresses[0]);
    assert.equal(paired.ok, true, JSON.stringify(paired));
    for (let i = 0; i < 100 && (await B.invoke("kaona-flow:clipboard-state")).devices.peers.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    const peerB = (await A.invoke("kaona-flow:clipboard-state")).devices.peers[0];
    assert.ok(peerB, "A knows B");
    assert.equal(A.dialogCalls.length, 1, "one pairing question on A");
    assert.equal(B.dialogCalls.length, 1, "one pairing question on B");

    const longText = "bonjour B\n" + "x".repeat(20000);
    await A.invoke("kaona-flow:clipboard-add-text", longText);
    const itemId = (await A.invoke("kaona-flow:clipboard-state")).items[0].id;
    // An id that is not a paired computer gets nothing.
    assert.equal((await A.invoke("kaona-flow:clipboard-send-peer", { itemId, peerId: "ab".repeat(32) })).ok, false);
    const sent = await A.invoke("kaona-flow:clipboard-send-peer", { itemId, peerId: peerB.id });
    assert.deepEqual(sent, { ok: true });
    let itemsB = [];
    for (let i = 0; i < 100 && itemsB.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
      itemsB = (await B.invoke("kaona-flow:clipboard-state")).items;
    }
    assert.equal(itemsB.length, 1);
    assert.equal(itemsB[0].kind, "text");
    assert.equal(itemsB[0].textPreview, longText.slice(0, 600), "the renderer sees the preview");
    const storedB = JSON.parse(fs.readFileSync(path.join(B.userData, "Kaona Shared", "clipboard", "items.json"), "utf8"));
    assert.equal(fs.readFileSync(storedB[0].filePath, "utf8"), longText, "the whole text arrives, not its preview");
    assert.equal(B.dialogCalls.length, 2, "B was asked once about the item");
    assert.ok(B.dialogCalls[1].signal, "the question ends by itself after 60 s");
    assert.equal(B.dialogCalls[1].buttons[1], "Accepter", "in the UI language");

    // Removed on B: A can no longer send.
    const peerA = (await B.invoke("kaona-flow:clipboard-state")).devices.peers[0];
    assert.equal((await B.invoke("kaona-flow:clipboard-remove-device", peerA.id)).ok, true);
    assert.equal((await A.invoke("kaona-flow:clipboard-send-peer", { itemId, peerId: peerB.id })).ok, false);
    assert.equal(B.dialogCalls.length, 3, "only the removal was asked, never the item");
  } finally {
    await hubA.shutdown();
    await hubB.shutdown();
    fs.rmSync(A.userData, { recursive: true, force: true });
    fs.rmSync(B.userData, { recursive: true, force: true });
  }
});

console.log(`\n${passed} passed.`);
process.exit(0);
