// Kaolu Clipboard inside Kaolu Voice: items between devices on the local network.
//
// The clipboard store and the phone drop page come from Kaolu Capture's module
// (kaona-clipboard.cjs, qr-svg.cjs, clipboard-compat.cjs). Items between
// computers go through kaona-lan/1 (flow-lan.cjs, electron/lan/ shared with Kaolu Files).
// This file adapts them to Kaolu Voice:
// - settings in <userData>/kaona-clipboard.json;
// - local network sharing (the phone drop page, item links, kaona-lan) is OFF until the user
//   turns it on;
// - only paired computers and the phone that scanned the QR code may send an item, and each one
//   waits for the user's OK (refused after 60 s);
// - the renderer never passes a file path or an address: files are picked in this process, and
//   an item can only be sent to a paired computer, named by its id.

const fs = require("fs");
const path = require("path");

const kaonaClipboard = require("./kaona-clipboard.cjs");
const { createFlowLan } = require("./flow-lan.cjs");
const { writeFileAtomic } = require("./write-file-atomic.cjs");
const { createClipboardCompat } = require("./clipboard-compat.cjs");

const EXPIRIES = ["24h", "7d", "30d", "forever"];
const SAFE_ITEM_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_TEXT_CHARS = 200000;
// Picked files are always copied into the clipboard store: only these extensions take the
// module's "image" branch (thumbnail); everything else, videos included, is a plain "file".
// (The module's "video" branch keeps the original path, and deleting the item would then
// delete the user's own file: it is reserved for Kaolu Capture's own recordings.)
const PICKED_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp"]);

// Dialog shown when another device pushes an item (15 languages, English fallback).
const CONFIRM_I18N = {
  en: { message: "A device on your local network wants to send you an item.", device: "Device", kind: "Kind", name: "Name", size: "Size", decline: "Decline", accept: "Accept" },
  fr: { message: "Un appareil du réseau local veut vous envoyer un élément.", device: "Appareil", kind: "Type", name: "Nom", size: "Taille", decline: "Refuser", accept: "Accepter" },
  es: { message: "Un dispositivo de tu red local quiere enviarte un elemento.", device: "Dispositivo", kind: "Tipo", name: "Nombre", size: "Tamaño", decline: "Rechazar", accept: "Aceptar" },
  de: { message: "Ein Gerät in deinem lokalen Netzwerk möchte dir ein Element senden.", device: "Gerät", kind: "Art", name: "Name", size: "Größe", decline: "Ablehnen", accept: "Annehmen" },
  it: { message: "Un dispositivo della tua rete locale vuole inviarti un elemento.", device: "Dispositivo", kind: "Tipo", name: "Nome", size: "Dimensione", decline: "Rifiuta", accept: "Accetta" },
  pt: { message: "Um dispositivo da sua rede local quer enviar um item para você.", device: "Dispositivo", kind: "Tipo", name: "Nome", size: "Tamanho", decline: "Recusar", accept: "Aceitar" },
  nl: { message: "Een apparaat in je lokale netwerk wil je een item sturen.", device: "Apparaat", kind: "Soort", name: "Naam", size: "Grootte", decline: "Weigeren", accept: "Accepteren" },
  pl: { message: "Urządzenie w Twojej sieci lokalnej chce wysłać Ci element.", device: "Urządzenie", kind: "Typ", name: "Nazwa", size: "Rozmiar", decline: "Odrzuć", accept: "Akceptuj" },
  tr: { message: "Yerel ağınızdaki bir cihaz size bir öğe göndermek istiyor.", device: "Cihaz", kind: "Tür", name: "Ad", size: "Boyut", decline: "Reddet", accept: "Kabul et" },
  ru: { message: "Устройство в вашей локальной сети хочет отправить вам элемент.", device: "Устройство", kind: "Тип", name: "Имя", size: "Размер", decline: "Отклонить", accept: "Принять" },
  ar: { message: "يريد جهاز على شبكتك المحلية أن يرسل إليك عنصرًا.", device: "الجهاز", kind: "النوع", name: "الاسم", size: "الحجم", decline: "رفض", accept: "قبول" },
  sv: { message: "En enhet i ditt lokala nätverk vill skicka ett objekt till dig.", device: "Enhet", kind: "Typ", name: "Namn", size: "Storlek", decline: "Avböj", accept: "Acceptera" },
  ja: { message: "ローカルネットワーク上のデバイスがアイテムを送信しようとしています。", device: "デバイス", kind: "種類", name: "名前", size: "サイズ", decline: "拒否", accept: "受け入れる" },
  ko: { message: "로컬 네트워크의 기기가 항목을 보내려고 합니다.", device: "기기", kind: "종류", name: "이름", size: "크기", decline: "거절", accept: "수락" },
  zh: { message: "本地网络中的一台设备想向你发送一个项目。", device: "设备", kind: "类型", name: "名称", size: "大小", decline: "拒绝", accept: "接受" },
};

function confirmStrings(lang) {
  const code = String(lang || "").toLowerCase().slice(0, 2);
  return CONFIRM_I18N[code] || CONFIRM_I18N.en;
}

/** Builds the dialog options for an incoming LAN item (exported for the tests). */
function buildConfirmDialogOptions(info = {}, lang = "en", signal = undefined) {
  const s = confirmStrings(lang);
  const sizeKb = Math.max(1, Math.round((Number(info.approxBytes) || 0) / 1024));
  const from = [info.deviceName, info.remoteAddress && `(${info.remoteAddress})`]
    .filter(Boolean)
    .join(" ");
  const detail = [
    `${s.device} : ${from || "?"}`,
    `${s.kind} : ${info.kind || "?"}`,
    info.title ? `${s.name} : ${info.title}` : "",
    `${s.size} : ~${sizeKb} KB`,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    type: "question",
    title: "Kaolu Clipboard",
    message: s.message,
    detail,
    buttons: [s.decline, s.accept],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    signal,
  };
}

/** What the renderer may see of an item: no local paths, no internal URLs. */
function toRendererItem(item) {
  if (!item || typeof item !== "object") return null;
  return {
    id: String(item.id || ""),
    kind: item.kind,
    title: item.title,
    textPreview: typeof item.textPreview === "string" ? item.textPreview.slice(0, 600) : undefined,
    fileName: item.fileName,
    mimeType: item.mimeType,
    thumbnailDataUrl:
      typeof item.thumbnailDataUrl === "string" && item.thumbnailDataUrl.startsWith("data:image/")
        ? item.thumbnailDataUrl
        : undefined,
    hasLink: kaonaClipboard.lanLinkOf(item) !== "",
    expiresIn: item.expiresIn,
    deviceName: item.deviceName,
    sizeBytes: Number(item.sizeBytes) || 0,
    pinned: Boolean(item.pinned),
    createdAt: item.createdAt,
    expired: kaonaClipboard.isItemExpired(item),
  };
}

function createClipboardHub({
  app,
  ipcMain,
  dialog,
  clipboard,
  nativeImage,
  ClipboardItem,
  safeStorage,
  getParentWindow,
  getUiLanguage,
  broadcast,
  // kaona-lan glue (flow-lan.cjs); the tests pass their own addresses
  createLan = createFlowLan,
  lanOptions = {},
  // listAddresses and ports of the phone's page; the tests pass their own
  hubOptions = {},
}) {
  const userDataDir = app.getPath("userData");
  const settingsPath = path.join(userDataDir, "kaona-clipboard.json");
  const clip = createClipboardCompat({ clipboard, nativeImage, ClipboardItem });

  // What kaona-clipboard.cjs works with.
  const deps = {
    appDataDir: userDataDir,
    clipboard: clip,
    nativeImage,
    getUiLanguage,
    confirmIncoming: confirmIncomingLanItem,
    ...hubOptions,
  };

  let settings = {
    lanHubEnabled: false,
    defaultExpiry: "7d",
  };
  let hubRunning = false;
  let readyPromise = null;

  function readSettingsFile() {
    try {
      const raw = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      return raw && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  }

  function saveSettings() {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      writeFileAtomic(settingsPath, JSON.stringify(settings, null, 2));
    } catch {}
  }

  function loadSettings() {
    const raw = readSettingsFile();
    settings = {
      lanHubEnabled: raw.lanHubEnabled === true,
      defaultExpiry: EXPIRIES.includes(raw.defaultExpiry) ? raw.defaultExpiry : "7d",
    };
    // A key kept by an earlier version, without use now, leaves the file.
    if ("syncKey" in raw) saveSettings();
  }

  /** An item from a paired computer or a phone: the person decides (refused after 60 s by the caller). */
  async function confirmIncomingLanItem(info = {}) {
    try {
      const parent = getParentWindow();
      const opts = buildConfirmDialogOptions(info, getUiLanguage(), info.signal);
      const { response } = parent ? await dialog.showMessageBox(parent, opts) : await dialog.showMessageBox(opts);
      return response === 1;
    } catch {
      return false;
    }
  }

  /** Accepted items enter the store like the ones made here. */
  async function addReceivedItems({ files, text, peer }) {
    const deviceName = String((peer && peer.nickname) || "").slice(0, 64) || undefined;
    const added = [];
    if (typeof text === "string") {
      const res = await kaonaClipboard.addClipboardItem({ kind: "text", text, expiresIn: settings.defaultExpiry, deviceName }, deps);
      if (res?.ok) added.push(res.item);
    }
    for (const filePath of files || []) {
      try {
        const kind = PICKED_IMAGE_EXTS.has(path.extname(filePath).toLowerCase()) ? "image" : "file";
        const res = await kaonaClipboard.addClipboardItem({ filePath, kind, expiresIn: settings.defaultExpiry, deviceName }, deps);
        if (res?.ok) added.push(res.item);
      } catch {}
    }
    if (!added.length) return;
    notifyUpdated();
    notifyReceived(added[0], added.length);
  }

  const lan = createLan({
    app,
    dialog,
    clipboard,
    safeStorage,
    getParentWindow,
    getUiLanguage,
    confirmIncoming: confirmIncomingLanItem,
    onReceived: addReceivedItems,
    ...lanOptions,
  });

  function listItems() {
    return kaonaClipboard.loadItems(userDataDir).map(toRendererItem).filter(Boolean);
  }

  function notifyUpdated() {
    try {
      broadcast("kaona-flow:clipboard-updated", listItems());
    } catch {}
  }

  /** A clip that came from another device: the dashboard's toast and counter. */
  function notifyReceived(item, count = 1) {
    try {
      broadcast("kaona-flow:clipboard-received", {
        count: Math.max(1, Number(count) || 1),
        deviceName: item && item.deviceName ? String(item.deviceName).slice(0, 64) : "",
      });
    } catch {}
  }

  async function startHub() {
    if (hubRunning) return;
    kaonaClipboard.startLanHub(deps, (item) => {
      notifyUpdated();
      notifyReceived(item);
    });
    hubRunning = true;
    await kaonaClipboard.lanHubReady();
    await lan.start().catch(() => {});
  }

  async function stopHub() {
    await lan.stop().catch(() => {});
    if (!hubRunning) return;
    kaonaClipboard.stopLanHub();
    hubRunning = false;
  }

  /** Copies an item's link on the local network, only when the running hub serves it. */
  async function copyLinkIfLive(item) {
    const link = kaonaClipboard.lanLinkOf(item);
    if (!link) return false;
    try {
      return (await clip.writeText(link)) !== false;
    } catch {
      return false;
    }
  }

  /** `opened`: the panel that shows the QR code is being opened, so the code gets a new address. */
  async function getState({ opened = false } = {}) {
    let hub = null;
    if (hubRunning) {
      const info = kaonaClipboard.getLanHubInfo(deps, { newLink: opened });
      // null while this computer has no address on a local network
      if (info.dropUrl) {
        hub = {
          lanIp: info.lanIp,
          lanPort: info.lanPort,
          dropUrl: info.dropUrl,
          qrSvg: info.qrSvg,
        };
      }
    }
    const devices = await lan.status();
    return {
      ok: true,
      lanHubEnabled: settings.lanHubEnabled,
      hubRunning,
      devices: {
        listening: devices.listening,
        addresses: devices.addresses,
        shortId: devices.shortId,
        persistent: devices.persistent,
        pairing: devices.pairing
          ? {
              mode: devices.pairing.mode,
              expiresAt: devices.pairing.expiresAt,
              qrSvg: devices.pairing.uri ? kaonaClipboard.getQrForUrl(devices.pairing.uri).svg : "",
            }
          : null,
        peers: devices.peers,
      },
      defaultExpiry: settings.defaultExpiry,
      hub,
      items: listItems(),
    };
  }

  const isId = (v) => typeof v === "string" && SAFE_ITEM_ID_RE.test(v);

  function register() {
    // Handlers exist from the start; each one waits until the settings are loaded.
    const handle = (channel, fn) =>
      ipcMain.handle(channel, async (...args) => {
        await readyPromise;
        return fn(...args);
      });
    handle("kaona-flow:clipboard-state", (_e, opened) => getState({ opened: opened === true }));

    handle("kaona-flow:clipboard-set-hub", async (_e, enabled) => {
      settings.lanHubEnabled = enabled === true;
      saveSettings();
      if (settings.lanHubEnabled) await startHub();
      else await stopHub();
      return getState();
    });

    handle("kaona-flow:clipboard-set-expiry", async (_e, expiry) => {
      if (EXPIRIES.includes(expiry)) {
        settings.defaultExpiry = expiry;
        saveSettings();
      }
      return getState();
    });

    handle("kaona-flow:clipboard-add-text", async (_e, text) => {
      const clean = typeof text === "string" ? text.trim().slice(0, MAX_TEXT_CHARS) : "";
      if (!clean) return { ok: false, error: "empty" };
      const res = await kaonaClipboard.addClipboardItem(
        { kind: "text", text: clean, expiresIn: settings.defaultExpiry },
        deps
      );
      const copied = await copyLinkIfLive(res?.item);
      notifyUpdated();
      return { ok: Boolean(res?.ok), copied, item: toRendererItem(res?.item) };
    });

    // Files are chosen here, in the main process: the renderer never names a path.
    handle("kaona-flow:clipboard-add-files", async () => {
      const parent = getParentWindow();
      const pick = parent
        ? await dialog.showOpenDialog(parent, { properties: ["openFile", "multiSelections"] })
        : await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"] });
      if (pick.canceled || !pick.filePaths?.length) return { ok: false, canceled: true };
      let added = 0;
      let copied = false;
      const files = pick.filePaths.slice(0, 20);
      for (const filePath of files) {
        try {
          const kind = PICKED_IMAGE_EXTS.has(path.extname(filePath).toLowerCase()) ? "image" : "file";
          const res = await kaonaClipboard.addClipboardItem(
            { filePath, kind, expiresIn: settings.defaultExpiry },
            deps
          );
          if (res?.ok) {
            added += 1;
            if (files.length === 1) copied = await copyLinkIfLive(res.item);
          }
        } catch {}
      }
      notifyUpdated();
      return { ok: added > 0, added, copied };
    });

    handle("kaona-flow:clipboard-dump-os", async () => {
      const res = await kaonaClipboard.dumpCurrentOsClipboard(deps);
      notifyUpdated();
      return { ok: Boolean(res?.ok), empty: Boolean(res?.empty) };
    });

    handle("kaona-flow:clipboard-delete", async (_e, id) => {
      if (!isId(id)) return { ok: false };
      kaonaClipboard.deleteClipboardItem(id, userDataDir);
      notifyUpdated();
      return { ok: true };
    });

    handle("kaona-flow:clipboard-toggle-pin", (_e, id) => {
      if (!isId(id)) return { ok: false };
      kaonaClipboard.togglePinClipboardItem(id, userDataDir);
      notifyUpdated();
      return { ok: true };
    });

    handle("kaona-flow:clipboard-copy-link", async (_e, id) => {
      if (!isId(id)) return { ok: false };
      const item = kaonaClipboard.loadItems(userDataDir).find((x) => x.id === id);
      return { ok: await copyLinkIfLive(item) };
    });

    // Only a paired computer, named by its id; the item is read here, never named by the renderer.
    handle("kaona-flow:clipboard-send-peer", async (_e, payload = {}) => {
      const itemId = payload && payload.itemId;
      if (!hubRunning || !isId(itemId)) return { ok: false, error: "hub-off" };
      const item = kaonaClipboard.loadItems(userDataDir).find((x) => x.id === itemId);
      if (!item || kaonaClipboard.isItemExpired(item)) return { ok: false, error: "missing" };
      // a text item travels as text: its whole text is in its file of the store
      let what = null;
      if (item.kind === "text") {
        let text = typeof item.textPreview === "string" ? item.textPreview : "";
        try {
          if (item.filePath && fs.statSync(item.filePath).size <= MAX_TEXT_CHARS * 4) text = fs.readFileSync(item.filePath, "utf8").slice(0, MAX_TEXT_CHARS);
        } catch {}
        if (text) what = { text };
      } else if (item.filePath && fs.existsSync(item.filePath)) {
        what = { filePath: item.filePath };
      }
      if (!what) return { ok: false, error: "missing" };
      return lan.sendItem(String(payload.peerId || ""), what);
    });

    const lanCall = (fn) => async (...args) => {
      try {
        return await fn(...args);
      } catch (err) {
        return { ok: false, error: String((err && (err.code || err.message)) || err).slice(0, 80) };
      }
    };
    handle("kaona-flow:clipboard-pair-start", lanCall((_e, mode) => lan.pairStart(mode === "code" ? "code" : "qr")));
    handle("kaona-flow:clipboard-pair-cancel", lanCall(() => lan.pairCancel()));
    handle("kaona-flow:clipboard-pair-copy", lanCall(() => lan.pairCopy()));
    handle("kaona-flow:clipboard-pair-link", lanCall((_e, uri) => lan.pairWithUri(String(uri || "").slice(0, 1024))));
    handle("kaona-flow:clipboard-pair-code", lanCall((_e, address) => lan.pairWithCode(String(address || "").slice(0, 64))));
    handle("kaona-flow:clipboard-remove-device", lanCall((_e, peerId) => lan.revoke(String(peerId || "").slice(0, 128))));

  }

  async function init() {
    readyPromise = (async () => loadSettings())().catch(() => {});
    register();
    await readyPromise;
    if (settings.lanHubEnabled) {
      try {
        await startHub();
      } catch {}
    }
  }

  async function shutdown() {
    await stopHub();
    await lan.shutdown().catch(() => {});
  }

  return { init, stop: stopHub, shutdown, getState, confirmIncomingLanItem };
}

module.exports = {
  createClipboardHub,
  buildConfirmDialogOptions,
  toRendererItem,
  CONFIRM_I18N,
};
