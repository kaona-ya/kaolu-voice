// Kaolu Clipboard: the items kept on this computer (images, videos, texts, files) and, while sharing is
// on, the phone's QR drop page and the item links (/s/, /raw/), on the local network only. Items between
// computers go through kaona-lan/1 (flow-lan.cjs). Nothing here goes to the Internet.

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const BRAND = require("./brand.json");
const { generateQrSvg } = require("./qr-svg.cjs");
const { createPhoneDrop } = require("./phone-drop.cjs");
const { createHubListeners } = require("./hub-listeners.cjs");
const lanInterfaces = require("./lan/interfaces.cjs");

const LAN_PORTS = Array.from({ length: 10 }, (_, i) => 18770 + i);
const lanHub = createHubListeners();
// The phone's page: whoever scanned the QR code shown on this screen may ask to send an item.
const phoneDrop = createPhoneDrop();
let onExternalItemReceivedCb = null;
let cachedDeps = null;

function resolveKaonaSharedRoot(appDataFallbackDir, platformOverride = process.platform, envOverride = process.env, homeOverride = null) {
  if (appDataFallbackDir) return appDataFallbackDir;
  const home = homeOverride || os.homedir();
  if (platformOverride === "win32") {
    return envOverride.APPDATA || path.join(home, "AppData", "Roaming");
  }
  if (platformOverride === "darwin") {
    return path.join(home, "Library", "Application Support");
  }
  if (platformOverride === "linux") {
    return envOverride.XDG_DATA_HOME || path.join(home, ".local", "share");
  }
  return os.tmpdir();
}

function getSharedClipboardDir(appDataFallbackDir) {
  const root = resolveKaonaSharedRoot(appDataFallbackDir);
  const dir = path.join(root, "Kaona Shared", "clipboard");
  fs.mkdirSync(path.join(dir, "blobs"), { recursive: true });
  return dir;
}

function getIndexPath(appDataFallbackDir) {
  return path.join(getSharedClipboardDir(appDataFallbackDir), "items.json");
}

function loadItems(appDataFallbackDir) {
  try {
    const p = getIndexPath(appDataFallbackDir);
    if (!fs.existsSync(p)) return [];
    const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const MAX_ITEMS = 300;

/** Deletes the copy of an item that left the history: only a file of the clipboard's own folder. */
function dropBlob(item, appDataFallbackDir) {
  if (!item || !item.filePath) return;
  const inside = path.relative(path.join(getSharedClipboardDir(appDataFallbackDir), "blobs"), String(item.filePath));
  if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) return;
  try {
    fs.unlinkSync(item.filePath);
  } catch {}
}

function saveItems(items, appDataFallbackDir) {
  const p = getIndexPath(appDataFallbackDir);
  const all = Array.isArray(items) ? items : [];
  // The oldest ones leave, never a pinned item.
  let room = MAX_ITEMS - all.filter((x) => x && x.pinned).length;
  const trimmed = all.filter((x) => x && (x.pinned || room-- > 0));
  fs.writeFileSync(p, JSON.stringify(trimmed, null, 2), "utf8");
  const kept = new Set(trimmed.map((x) => x.filePath));
  for (const x of all) if (x && !trimmed.includes(x) && !kept.has(x.filePath)) dropBlob(x, appDataFallbackDir);
  return trimmed;
}

function guessMimeType(ext = "") {
  const low = ext.toLowerCase();
  const map = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".pdf": "application/pdf",
    ".zip": "application/zip",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".json": "application/json; charset=utf-8",
  };
  return map[low] || "application/octet-stream";
}

// LAN links (`/s/<slug>`, `/raw/<slug>`) are guessable unless the slug is long: older items
// (8 or 10 characters) are not served at all.
const LAN_SERVABLE_SLUG_RE = /^[A-Za-z0-9-]{16,64}$/;
const EXPIRY_MS = { "24h": 24 * 3600e3, "7d": 7 * 24 * 3600e3, "30d": 30 * 24 * 3600e3 };

function isItemExpired(item, now = Date.now()) {
  if (!item) return false;
  if (item.expiresIn === "forever") return false;
  const created = Date.parse(item.createdAt || "");
  if (!Number.isFinite(created)) return true;
  return now > created + (EXPIRY_MS[item.expiresIn] || EXPIRY_MS["7d"]);
}

function findLanServableItem(items, slug) {
  if (!LAN_SERVABLE_SLUG_RE.test(String(slug || ""))) return null;
  const item = (items || []).find((it) => String(it.id || "").endsWith(`_${slug}`));
  return item && !isItemExpired(item) ? item : null;
}

/** The link of an item on the local network; "" while sharing is off, or when nothing would open. */
function lanLinkOf(item) {
  const slug = String((item && item.id) || "").split("_").pop();
  const at = lanHub.address();
  if (!at || !findLanServableItem([item], slug)) return "";
  if (!item.textPreview && !(item.filePath && fs.existsSync(item.filePath))) return "";
  return `http://${at.ip}:${at.port}/s/${slug}`;
}

// ─── Input hardening: ids, slugs, extensions and blob paths never trust the caller ───
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const SAFE_SLUG_RE = /^[A-Za-z0-9_-]{4,48}$/;
const SAFE_MIME_RE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*(;\s*charset=[a-z0-9-]+)?$/i;
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".heic"]);
const INLINE_SAFE_MIME_RE =
  /^(image\/(png|jpeg|webp|gif|bmp)|video\/(mp4|webm|quicktime)|text\/plain)(;|$)/i;

function safeExtension(name, fallback, allowedSet = null) {
  const ext = path.extname(String(name || "")).toLowerCase();
  if (!/^\.[a-z0-9]{1,8}$/.test(ext)) return fallback;
  if (allowedSet && !allowedSet.has(ext)) return fallback;
  return ext;
}

/** Resolves a blob file name inside blobsDir, refusing anything that escapes it. */
function resolveBlobPath(blobsDir, fileName) {
  const base = path.resolve(blobsDir);
  const full = path.resolve(base, String(fileName));
  if (!full.startsWith(base + path.sep)) {
    throw new Error("Invalid clipboard blob path");
  }
  return full;
}

function escapeHtml(raw) {
  return String(raw == null ? "" : raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Reduces a payload received over the network (LAN hub, local HTTP bridge) to the fields a
 * remote sender may set. Local paths, ids, slugs and internal flags are dropped:
 * only the app itself (IPC) may reference files on this computer.
 */
function sanitizeNetworkPayload(body) {
  const src = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : undefined);
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : undefined);
  const out = {
    kind: ["image", "video", "file", "text"].includes(src.kind) ? src.kind : undefined,
    title: str(src.title, 160),
    text: typeof src.text === "string" ? src.text : undefined,
    fileName: str(src.fileName, 160),
    mimeType: str(src.mimeType, 120),
    dataBase64: typeof src.dataBase64 === "string" ? src.dataBase64 : undefined,
    dataUrl: typeof src.dataUrl === "string" ? src.dataUrl : undefined,
    deviceName: str(src.deviceName, 64),
    expiresIn: ["24h", "7d", "30d", "forever"].includes(src.expiresIn) ? src.expiresIn : undefined,
    width: num(src.width),
    height: num(src.height),
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

async function addClipboardItem(payload, deps) {
  const effectiveDeps = deps || cachedDeps || {};
  const { appDataDir, nativeImage } = effectiveDeps;
  const sharedDir = getSharedClipboardDir(appDataDir);
  const blobsDir = path.join(sharedDir, "blobs");

  payload = payload && typeof payload === "object" ? payload : {};
  const slug = SAFE_SLUG_RE.test(String(payload.slug || ""))
    ? String(payload.slug)
    : crypto.randomBytes(16).toString("hex");
  const id = SAFE_ID_RE.test(String(payload.id || ""))
    ? String(payload.id)
    : `kc_${Date.now().toString(36)}_${slug}`;
  const expiresIn = payload.expiresIn || "7d";
  const deviceName = payload.deviceName || os.hostname();

  let kind = payload.kind;
  if (!kind) {
    if (payload.text && !payload.dataUrl && !payload.filePath && !payload.dataBase64) {
      kind = "text";
    } else if (payload.filePath) {
      const ext = path.extname(payload.filePath).toLowerCase();
      if ([".png", ".jpg", ".jpeg", ".webp", ".bmp"].includes(ext)) kind = "image";
      else if ([".mp4", ".webm", ".mov", ".mkv", ".gif"].includes(ext)) kind = "video";
      else kind = "file";
    } else if (payload.mimeType && String(payload.mimeType).startsWith("image/")) {
      kind = "image";
    } else if (payload.mimeType && String(payload.mimeType).startsWith("video/")) {
      kind = "video";
    } else if (payload.dataBase64) {
      kind = "file";
    } else {
      kind = "image";
    }
  }

  let savedFilePath = "";
  let fileName = payload.fileName || "";
  let thumbnailDataUrl = "";
  let width = payload.width || undefined;
  let height = payload.height || undefined;
  let sizeBytes = 0;
  let blobBuf = null;
  if (payload.mimeType && !SAFE_MIME_RE.test(String(payload.mimeType))) {
    payload = { ...payload, mimeType: undefined };
  }
  let mimeType = payload.mimeType || "text/plain";
  let textPreview = payload.text ? String(payload.text).slice(0, 12000) : undefined;

  if (kind === "image") {
    mimeType = payload.mimeType || "image/png";
    if (payload.dataUrl && String(payload.dataUrl).startsWith("data:image/")) {
      const comma = String(payload.dataUrl).indexOf(",");
      blobBuf = Buffer.from(String(payload.dataUrl).slice(comma + 1), "base64");
      fileName = fileName || `${slug}.png`;
      savedFilePath = resolveBlobPath(blobsDir, `${id}.png`);
      fs.writeFileSync(savedFilePath, blobBuf);
      sizeBytes = blobBuf.length;
      if (nativeImage) {
        try {
          const img = nativeImage.createFromBuffer(blobBuf);
          const sz = img.getSize();
          width = width || sz.width;
          height = height || sz.height;
          const thumbW = Math.min(360, sz.width || 360);
          thumbnailDataUrl = img.resize({ width: thumbW }).toDataURL();
        } catch {
          thumbnailDataUrl = payload.dataUrl;
        }
      } else {
        thumbnailDataUrl = payload.dataUrl;
      }
    } else if (payload.dataBase64) {
      blobBuf = Buffer.from(String(payload.dataBase64), "base64");
      const ext = safeExtension(fileName, ".png", IMAGE_EXTS);
      fileName = fileName || `${slug}${ext}`;
      savedFilePath = resolveBlobPath(blobsDir, `${id}${ext}`);
      fs.writeFileSync(savedFilePath, blobBuf);
      sizeBytes = blobBuf.length;
      if (nativeImage) {
        try {
          const img = nativeImage.createFromBuffer(blobBuf);
          const sz = img.getSize();
          width = width || sz.width;
          height = height || sz.height;
          thumbnailDataUrl = img.resize({ width: Math.min(360, sz.width || 360) }).toDataURL();
        } catch {}
      }
    } else if (payload.filePath && fs.existsSync(payload.filePath)) {
      const ext = safeExtension(payload.filePath, ".png");
      fileName = fileName || path.basename(payload.filePath);
      savedFilePath = resolveBlobPath(blobsDir, `${id}${ext}`);
      fs.copyFileSync(payload.filePath, savedFilePath);
      sizeBytes = fs.statSync(savedFilePath).size;
      mimeType = guessMimeType(ext);
      if (nativeImage) {
        try {
          const img = nativeImage.createFromPath(savedFilePath);
          const sz = img.getSize();
          width = width || sz.width;
          height = height || sz.height;
          thumbnailDataUrl = img.resize({ width: Math.min(360, sz.width || 360) }).toDataURL();
        } catch {}
      }
    }
  } else if (kind === "video") {
    if (payload.filePath && fs.existsSync(payload.filePath)) {
      const ext = path.extname(payload.filePath) || ".mp4";
      fileName = fileName || path.basename(payload.filePath);
      mimeType = guessMimeType(ext);
      savedFilePath = payload.filePath;
      try {
        sizeBytes = fs.statSync(savedFilePath).size;
      } catch {}
    } else if (payload.dataBase64) {
      const ext = safeExtension(fileName, ".mp4");
      fileName = fileName || `${slug}${ext}`;
      mimeType = guessMimeType(ext);
      blobBuf = Buffer.from(String(payload.dataBase64), "base64");
      savedFilePath = resolveBlobPath(blobsDir, `${id}${ext}`);
      fs.writeFileSync(savedFilePath, blobBuf);
      sizeBytes = blobBuf.length;
    }
  } else if (kind === "file") {
    if (payload.filePath && fs.existsSync(payload.filePath)) {
      const ext = path.extname(payload.filePath) || ".bin";
      fileName = fileName || path.basename(payload.filePath);
      mimeType = guessMimeType(ext);
      savedFilePath = resolveBlobPath(blobsDir, `${id}_${fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`);
      fs.copyFileSync(payload.filePath, savedFilePath);
      sizeBytes = fs.statSync(savedFilePath).size;
    } else if (payload.dataBase64) {
      const safeName = (fileName || `${slug}.bin`).replace(/[^a-zA-Z0-9._-]/g, "_");
      fileName = safeName;
      mimeType = payload.mimeType || guessMimeType(path.extname(safeName));
      blobBuf = Buffer.from(String(payload.dataBase64), "base64");
      savedFilePath = resolveBlobPath(blobsDir, `${id}_${safeName}`);
      fs.writeFileSync(savedFilePath, blobBuf);
      sizeBytes = blobBuf.length;
    }
  } else {
    kind = "text";
    mimeType = "text/plain; charset=utf-8";
    const fullText = String(payload.text || "");
    blobBuf = Buffer.from(fullText, "utf8");
    fileName = fileName || `${slug}.txt`;
    savedFilePath = resolveBlobPath(blobsDir, `${id}.txt`);
    fs.writeFileSync(savedFilePath, blobBuf);
    sizeBytes = blobBuf.length;
    textPreview = fullText.slice(0, 12000);
  }

  // No `localBridgeUrl`: 127.0.0.1:18769 is Kaolu Capture's bridge (token-protected), not a
  // port of Kaolu Voice. No link is stored either: lanLinkOf gives the one that works now.
  const defaultTitle =
    payload.title ||
    (kind === "text"
      ? (textPreview || "Note").trim().split(/\r?\n/)[0].slice(0, 64)
      : fileName || `Capture ${width || ""}×${height || ""}`.trim());

  const newItem = {
    id,
    kind,
    title: defaultTitle || "Kaolu Clipboard",
    textPreview,
    filePath: savedFilePath || undefined,
    fileName: fileName || undefined,
    mimeType,
    thumbnailDataUrl: thumbnailDataUrl || undefined,
    expiresIn,
    deviceName,
    width,
    height,
    sizeBytes,
    pinned: Boolean(payload.pinned),
    fromPhone: payload.fromPhone === true || undefined,
    createdAt: payload.createdAt || new Date().toISOString(),
  };

  const items = loadItems(appDataDir);
  const filtered = items.filter((x) => x.id !== newItem.id);
  filtered.unshift(newItem);
  saveItems(filtered, appDataDir);

  return { ok: true, item: newItem };
}

async function dumpCurrentOsClipboard(deps) {
  const effectiveDeps = deps || cachedDeps || {};
  const { clipboard } = effectiveDeps;
  if (!clipboard) return { ok: false };

  // `clipboard` is main's clipboard-compat wrapper: reads are asynchronous.
  const img = await clipboard.readImage();
  if (img && !img.isEmpty()) {
    const sz = img.getSize();
    return addClipboardItem(
      {
        kind: "image",
        dataUrl: img.toDataURL(),
        width: sz.width,
        height: sz.height,
        title: `Clipboard Image (${sz.width}×${sz.height})`,
      },
      effectiveDeps
    );
  }

  const txt = String((await clipboard.readText()) || "").trim();
  if (txt) {
    return addClipboardItem(
      {
        kind: "text",
        text: txt,
      },
      effectiveDeps
    );
  }

  return { ok: false, empty: true };
}

function deleteClipboardItem(id, appDataDir) {
  const items = loadItems(appDataDir);
  const target = items.find((x) => x.id === id);
  if (target?.filePath && target.filePath.includes("clipboard") && fs.existsSync(target.filePath)) {
    try {
      fs.unlinkSync(target.filePath);
    } catch {}
  }
  const next = items.filter((x) => x.id !== id);
  saveItems(next, appDataDir);
  return { ok: true, items: next };
}

function togglePinClipboardItem(id, appDataDir) {
  const items = loadItems(appDataDir);
  for (const it of items) {
    if (it.id === id) {
      it.pinned = !it.pinned;
      break;
    }
  }
  items.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  saveItems(items, appDataDir);
  return { ok: true, items };
}

// Text of the phone drop page, in the window's language (15 languages, English fallback).
const DROP_PAGE_I18N = {
  en: { connected: 'Connected directly to {pc} (local network)', choose: 'Choose a photo, video or file to send to the computer', placeholder: 'Paste text, a link or a note to send to {pc}…', send: 'Send now', sending: 'Sending…', received: 'Received on {pc}', failed: 'Could not send', accept: 'Accept it on {pc}.', refused: 'Declined or not answered on {pc}.', full: 'No room left for phone items on {pc}. Delete a few there, then try again.' },
  fr: { connected: 'Connecté en direct à {pc} (réseau local)', choose: 'Choisir une photo, vidéo ou fichier à envoyer au PC', placeholder: 'Coller un texte, lien ou note à envoyer vers {pc}…', send: 'Envoyer instantanément', sending: 'Envoi en cours…', received: 'Reçu sur {pc} !', failed: 'Erreur lors de l’envoi', accept: 'Acceptez sur {pc}.', refused: 'Refusé ou resté sans réponse sur {pc}.', full: 'Plus de place pour les envois du téléphone sur {pc}. Supprimez-en quelques-uns, puis réessayez.' },
  es: { connected: 'Conectado directamente a {pc} (red local)', choose: 'Elegir una foto, un vídeo o un archivo para enviar al ordenador', placeholder: 'Pega un texto, enlace o nota para enviar a {pc}…', send: 'Enviar al instante', sending: 'Enviando…', received: 'Recibido en {pc}', failed: 'No se pudo enviar', accept: 'Acéptalo en {pc}.', refused: 'Rechazado o sin respuesta en {pc}.', full: 'No queda espacio en {pc} para los envíos del teléfono. Borra algunos y vuelve a intentarlo.' },
  de: { connected: 'Direkt verbunden mit {pc} (lokales Netzwerk)', choose: 'Foto, Video oder Datei zum Senden an den Computer wählen', placeholder: 'Text, Link oder Notiz einfügen, um sie an {pc} zu senden…', send: 'Sofort senden', sending: 'Wird gesendet…', received: 'Auf {pc} empfangen', failed: 'Senden fehlgeschlagen', accept: 'Auf {pc} annehmen.', refused: 'Auf {pc} abgelehnt oder nicht beantwortet.', full: 'Auf {pc} ist kein Platz mehr für Sendungen vom Telefon. Dort einige löschen und erneut versuchen.' },
  it: { connected: 'Connesso direttamente a {pc} (rete locale)', choose: 'Scegli una foto, un video o un file da inviare al computer', placeholder: 'Incolla un testo, un link o una nota da inviare a {pc}…', send: 'Invia subito', sending: 'Invio in corso…', received: 'Ricevuto su {pc}', failed: 'Invio non riuscito', accept: 'Accetta su {pc}.', refused: 'Rifiutato o senza risposta su {pc}.', full: 'Non c’è più spazio su {pc} per gli invii dal telefono. Eliminane alcuni e riprova.' },
  pt: { connected: 'Ligado diretamente a {pc} (rede local)', choose: 'Escolher uma foto, um vídeo ou um ficheiro para enviar ao computador', placeholder: 'Cole um texto, ligação ou nota para enviar para {pc}…', send: 'Enviar já', sending: 'A enviar…', received: 'Recebido em {pc}', failed: 'Não foi possível enviar', accept: 'Aceite em {pc}.', refused: 'Recusado ou sem resposta em {pc}.', full: 'Já não há espaço em {pc} para os envios do telemóvel. Elimine alguns e tente novamente.' },
  nl: { connected: 'Rechtstreeks verbonden met {pc} (lokaal netwerk)', choose: 'Kies een foto, video of bestand om naar de computer te sturen', placeholder: 'Plak een tekst, link of notitie om naar {pc} te sturen…', send: 'Direct versturen', sending: 'Versturen…', received: 'Ontvangen op {pc}', failed: 'Versturen mislukt', accept: 'Accepteer het op {pc}.', refused: 'Geweigerd of niet beantwoord op {pc}.', full: 'Op {pc} is geen ruimte meer voor items van de telefoon. Verwijder er een paar en probeer het opnieuw.' },
  pl: { connected: 'Bezpośrednie połączenie z {pc} (sieć lokalna)', choose: 'Wybierz zdjęcie, film lub plik do wysłania na komputer', placeholder: 'Wklej tekst, łącze lub notatkę do wysłania na {pc}…', send: 'Wyślij od razu', sending: 'Wysyłanie…', received: 'Odebrano na {pc}', failed: 'Nie udało się wysłać', accept: 'Zaakceptuj na {pc}.', refused: 'Odrzucono lub brak odpowiedzi na {pc}.', full: 'Na {pc} nie ma już miejsca na elementy z telefonu. Usuń kilka i spróbuj ponownie.' },
  tr: { connected: '{pc} ile doğrudan bağlantı (yerel ağ)', choose: 'Bilgisayara gönderilecek fotoğraf, video veya dosya seçin', placeholder: '{pc} cihazına gönderilecek metni, bağlantıyı veya notu yapıştırın…', send: 'Hemen gönder', sending: 'Gönderiliyor…', received: '{pc} cihazına ulaştı', failed: 'Gönderilemedi', accept: '{pc} üzerinde kabul edin.', refused: '{pc} üzerinde reddedildi veya yanıtlanmadı.', full: '{pc} üzerinde telefondan gelen öğeler için yer kalmadı. Birkaçını silip yeniden deneyin.' },
  ru: { connected: 'Прямое подключение к {pc} (локальная сеть)', choose: 'Выберите фото, видео или файл для отправки на компьютер', placeholder: 'Вставьте текст, ссылку или заметку для отправки на {pc}…', send: 'Отправить сразу', sending: 'Отправка…', received: 'Получено на {pc}', failed: 'Не удалось отправить', accept: 'Примите на {pc}.', refused: 'На {pc} отклонено или нет ответа.', full: 'На {pc} больше нет места для отправлений с телефона. Удалите несколько и повторите попытку.' },
  ar: { connected: 'متصل مباشرة بـ {pc} (الشبكة المحلية)', choose: 'اختر صورة أو فيديو أو ملفًا لإرساله إلى الحاسوب', placeholder: 'الصق نصًا أو رابطًا أو ملاحظة لإرسالها إلى {pc}…', send: 'إرسال فوري', sending: 'جارٍ الإرسال…', received: 'تم الاستلام على {pc}', failed: 'تعذّر الإرسال', accept: 'اقبله على {pc}.', refused: 'رُفض أو لم يُردّ عليه على {pc}.', full: 'لم تعد هناك مساحة على {pc} لما يُرسل من الهاتف. احذف بعضه ثم أعد المحاولة.' },
  sv: { connected: 'Direktansluten till {pc} (lokalt nätverk)', choose: 'Välj ett foto, en video eller en fil att skicka till datorn', placeholder: 'Klistra in text, en länk eller en anteckning att skicka till {pc}…', send: 'Skicka direkt', sending: 'Skickar…', received: 'Mottaget på {pc}', failed: 'Det gick inte att skicka', accept: 'Godkänn på {pc}.', refused: 'Avböjt eller obesvarat på {pc}.', full: 'Det finns inte plats för fler objekt från telefonen på {pc}. Ta bort några och försök igen.' },
  ja: { connected: '{pc} に直接接続中（ローカルネットワーク）', choose: 'パソコンに送る写真・動画・ファイルを選ぶ', placeholder: '{pc} に送るテキスト、リンク、メモを貼り付け…', send: 'すぐに送信', sending: '送信中…', received: '{pc} で受信しました', failed: '送信できませんでした', accept: '{pc} で承認してください。', refused: '{pc} で拒否されたか、応答がありませんでした。', full: '{pc} にスマートフォンからの項目を保存する空きがありません。いくつか削除してから、もう一度お試しください。' },
  ko: { connected: '{pc}에 직접 연결됨(로컬 네트워크)', choose: '컴퓨터로 보낼 사진, 동영상 또는 파일 선택', placeholder: '{pc}(으)로 보낼 텍스트, 링크 또는 메모 붙여넣기…', send: '바로 보내기', sending: '보내는 중…', received: '{pc}에서 받았습니다', failed: '보낼 수 없습니다', accept: '{pc}에서 수락하세요.', refused: '{pc}에서 거절했거나 응답이 없습니다.', full: '{pc}에 휴대폰에서 보낸 항목을 저장할 공간이 없습니다. 몇 개를 삭제한 뒤 다시 시도하세요.' },
  zh: { connected: '已直接连接到 {pc}（局域网）', choose: '选择要发送到电脑的照片、视频或文件', placeholder: '粘贴要发送到 {pc} 的文本、链接或备注…', send: '立即发送', sending: '正在发送…', received: '{pc} 已收到', failed: '发送失败', accept: '请在 {pc} 上接受。', refused: '{pc} 上已拒绝或未响应。', full: '{pc} 上没有空间存放手机发送的内容。请删除一些后重试。' },
};

function renderMobileHubHtml(lanUrl, pcName, uiLanguage) {
  const code = String(uiLanguage || "").toLowerCase().slice(0, 2);
  const lang = Object.hasOwn(DROP_PAGE_I18N, code) ? code : "en";
  // Texte du HTML, puis chaîne du script de la page (JSON, sans « < »). pcName arrive échappé.
  const h = (key, pc = pcName) => escapeHtml(DROP_PAGE_I18N[lang][key]).replace("{pc}", () => pc);
  const js = (...keys) => JSON.stringify(keys.map((key) => DROP_PAGE_I18N[lang][key].replace("{pc}", () => pcName)).join(" ")).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"/>
  <title>${BRAND.app}</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;background:#070b0d;color:#ecfeff;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;padding:20px;min-height:100vh}
    .card{max-width:480px;margin:0 auto;background:rgba(13,25,28,0.92);border:1px solid rgba(20,241,198,0.28);border-radius:22px;padding:22px;box-shadow:0 24px 60px rgba(0,0,0,0.6)}
    .orb{width:54px;height:54px;border-radius:50%;margin:0 auto 12px;background:radial-gradient(circle at 30% 28%,#a7f3d0 0%,#14f1c6 35%,#0891b2 72%,#042f2e 100%);box-shadow:0 0 30px rgba(20,241,198,0.45),inset 0 2px 6px rgba(255,255,255,0.65)}
    h1{margin:0;text-align:center;font-size:20px;font-weight:800}
    .sub{text-align:center;font-size:12px;color:#99f6e4;opacity:0.8;margin:4px 0 18px}
    label.drop{display:block;border:2px dashed rgba(20,241,198,0.45);border-radius:16px;padding:22px 14px;text-align:center;background:rgba(20,241,198,0.06);cursor:pointer;font-weight:700;font-size:14px;margin-bottom:14px}
    input[type=file]{display:none}
    button,textarea{font-family:inherit}
    textarea{width:100%;min-height:84px;border-radius:12px;border:1px solid rgba(255,255,255,0.14);background:#040709;color:#f0fdfa;padding:10px;font-size:16px;resize:vertical;margin-bottom:10px}
    button{width:100%;padding:12px;border-radius:12px;border:none;background:linear-gradient(135deg,#14f1c6,#06b6d4);color:#042f2e;font-weight:800;font-size:14px;cursor:pointer}
    .status{margin-top:12px;text-align:center;font-size:13px;color:#5eead4;min-height:20px}
  </style>
</head>
<body>
  <div class="card">
    <div class="orb"></div>
    <h1>${BRAND.app}</h1>
    <div class="sub">${h("connected", `<b>${pcName}</b>`)}</div>
    <label class="drop">
      ${h("choose")}
      <input id="fileIn" type="file" multiple />
    </label>
    <textarea id="txtIn" placeholder="${h("placeholder")}"></textarea>
    <button id="sendBtn" type="button">${h("send")}</button>
    <div class="status" id="st"></div>
  </div>
  <script>
    const st = document.getElementById('st');
    async function postPayload(body){
      st.textContent = ${js("sending", "accept")};
      let status = 0, ok = false;
      try {
        const r = await fetch('${lanUrl}', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
        status = r.status;
        ok = r.ok && (await r.json()).ok;
      } catch {}
      st.textContent = ok ? ${js("received")} : status === 403 ? ${js("refused")} : status === 507 ? ${js("full")} : ${js("failed")};
      return ok;
    }
    document.getElementById('fileIn').addEventListener('change', async (e) => {
      for (const f of e.target.files) {
        const buf = await f.arrayBuffer();
        let bin = '';
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < bytes.length; i += 8192) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
        }
        const ok = await postPayload({ fileName: f.name, mimeType: f.type || 'application/octet-stream', dataBase64: btoa(bin), deviceName: navigator.platform || 'Mobile' });
        if (!ok) break;
      }
    });
    document.getElementById('sendBtn').addEventListener('click', async () => {
      const t = document.getElementById('txtIn').value.trim();
      if (!t) return;
      if (await postPayload({ kind:'text', text: t, deviceName: navigator.platform || 'Mobile' })) document.getElementById('txtIn').value = '';
    });
  </script>
</body>
</html>`;
}

function renderDownloadPageHtml(item, rawUrl) {
  const safeTitle = escapeHtml(item.title || "Kaolu Share");
  const safeDevice = escapeHtml(item.deviceName || "PC");
  const safeDownloadName = escapeHtml(item.fileName || item.title || "kaona-share");
  const isImg = item.kind === "image";
  const isTxt = item.kind === "text";
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>${BRAND.app}</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;background:#070b0d;color:#f0fdfa;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;padding:24px;display:flex;align-items:center;justify-content:center;min-height:100vh}
    .box{width:100%;max-width:540px;background:rgba(13,25,28,0.95);border:1px solid rgba(20,241,198,0.3);border-radius:22px;padding:24px;text-align:center}
    .orb{width:44px;height:44px;border-radius:50%;margin:0 auto 10px;background:radial-gradient(circle at 30% 28%,#a7f3d0 0%,#14f1c6 38%,#0891b2 75%,#042f2e 100%)}
    h1{font-size:18px;margin:0 0 6px}
    .meta{font-size:12px;color:#99f6e4;opacity:0.75;margin-bottom:16px}
    img{max-width:100%;max-height:360px;border-radius:12px;border:1px solid rgba(255,255,255,0.12);margin-bottom:16px}
    pre{text-align:left;white-space:pre-wrap;word-break:break-word;background:#040709;padding:14px;border-radius:12px;border:1px solid rgba(255,255,255,0.1);max-height:320px;overflow:auto;margin-bottom:16px}
    a.dl{display:inline-block;padding:12px 22px;border-radius:12px;background:linear-gradient(135deg,#14f1c6,#06b6d4);color:#042f2e;font-weight:800;text-decoration:none;font-size:14px}
  </style>
</head>
<body>
  <div class="box">
    <div class="orb"></div>
    <h1>${safeTitle}</h1>
    <div class="meta">Partagé via ${BRAND.app} • ${safeDevice}</div>
    ${isImg ? `<img src="${rawUrl}" alt="${safeTitle}"/>` : ""}
    ${isTxt ? `<pre>${escapeHtml(item.textPreview || "")}</pre>` : ""}
    <div><a class="dl" href="${rawUrl}" download="${safeDownloadName}">Télécharger</a></div>
  </div>
</body>
</html>`;
}

/** Room taken by the items kept from phones, and left on the disk of the history. */
function phoneRoom(appDataDir) {
  const kept = loadItems(appDataDir).reduce((sum, x) => sum + ((x && x.fromPhone && Number(x.sizeBytes)) || 0), 0);
  let free = Infinity;
  try {
    const disk = fs.statfsSync(getSharedClipboardDir(appDataDir));
    free = disk.bavail * disk.bsize;
  } catch {
    // unknown: the write itself fails when the disk is full
  }
  return { kept, free };
}

/**
 * Starts the LAN HTTP server (phone drop page, item links), on the addresses of the local network.
 * `deps.confirmIncoming` asks the person about each item of a phone; without it none is kept.
 */
function startLanHub(deps, onExternalItem) {
  cachedDeps = deps;
  if (typeof onExternalItem === "function") {
    onExternalItemReceivedCb = onExternalItem;
  }
  if (lanHub.isOn()) return getLanHubInfo(deps);
  const { confirmIncoming, onListening } = deps;
  phoneDrop.newLink({ keepOld: false });

  const onRequest = (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    const deny = (code, msg) => {
      res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(msg);
    };

    // Anti DNS-rebinding: this hub is only ever addressed by IP literal (or localhost).
    const hostHeader = String(req.headers.host || "").toLowerCase();
    if (!/^((\d{1,3}\.){3}\d{1,3}|localhost)(:\d{1,5})?$/.test(hostHeader)) {
      return deny(403, "Forbidden host");
    }
    // No cross-origin browser access: the mobile drop page is same-origin.
    if (req.method !== "GET" && req.method !== "HEAD") {
      const origin = req.headers.origin;
      const fetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
      if (
        (origin !== undefined && String(origin).toLowerCase() !== `http://${hostHeader}`) ||
        (fetchSite && fetchSite !== "same-origin")
      ) {
        return deny(403, "Forbidden origin");
      }
      if (req.method !== "POST") return deny(405, "Method not allowed");
    }

    const pathname = String(req.url || "/").split("?")[0];

    // Mobile drop page and its POST endpoint, behind the secret of the QR code.
    if (pathname.startsWith("/drop/") && phoneDrop.accepts(pathname.slice(6))) {
      if (req.method === "GET") {
        // Relative URL: the page always posts back same-origin, whatever IP it was reached on.
        const postUrl = pathname;
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderMobileHubHtml(postUrl, escapeHtml(os.hostname()), (cachedDeps || deps)?.getUiLanguage?.()));
        return;
      }
      if (req.method === "POST") {
        const { appDataDir } = cachedDeps || deps;
        const received = phoneDrop.receive(req, res, {
          sanitize: sanitizeNetworkPayload,
          confirm: confirmIncoming,
          room: () => phoneRoom(appDataDir),
          keep: async (clean) => {
            const added = await addClipboardItem({ ...clean, fromPhone: true }, cachedDeps || deps);
            if (onExternalItemReceivedCb) onExternalItemReceivedCb(added.item);
            return added;
          },
        });
        received.catch(() => res.destroy());
        return;
      }
    }

    // Share landing page `/s/<slug>` and raw download `/raw/<slug>`
    if (pathname.startsWith("/s/") || pathname.startsWith("/raw/")) {
      let slug = "";
      try {
        slug = decodeURIComponent(pathname.split("/").pop() || "");
      } catch {}
      const items = loadItems((cachedDeps || deps)?.appDataDir);
      const item = findLanServableItem(items, slug);
      if (!item) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Shared item not found or expired.");
        return;
      }
      if (pathname.startsWith("/s/")) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderDownloadPageHtml(item, `/raw/${slug}`));
        return;
      }
      if (item.filePath && fs.existsSync(item.filePath)) {
        const ext = path.extname(item.filePath);
        const servedMime = SAFE_MIME_RE.test(String(item.mimeType || ""))
          ? String(item.mimeType)
          : guessMimeType(ext);
        // Only passive media may render in the browser; everything else (HTML, SVG…) downloads.
        const inlineOk = INLINE_SAFE_MIME_RE.test(servedMime);
        res.writeHead(200, {
          "Content-Type": inlineOk ? servedMime : "application/octet-stream",
          "Content-Disposition": `${inlineOk ? "inline" : "attachment"}; filename="${encodeURIComponent(item.fileName || path.basename(item.filePath))}"`,
          "Content-Security-Policy": "sandbox; default-src 'none'",
        });
        fs.createReadStream(item.filePath).pipe(res);
        return;
      }
      if (item.textPreview) {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(item.textPreview);
        return;
      }
    }

    res.writeHead(404, { "Content-Length": 0 });
    res.end();
  };

  void lanHub.start({
    listAddresses: deps.listAddresses || (() => lanInterfaces.listListenAddresses()),
    ports: deps.ports || LAN_PORTS,
    onRequest,
    onChange: () => {
      if (typeof onListening === "function") onListening();
    },
  });

  return getLanHubInfo(deps);
}

/** `newLink`: the QR code is being opened, so it gets a new address. */
function getLanHubInfo(deps, { newLink = false } = {}) {
  if (deps) cachedDeps = deps;
  if (newLink && lanHub.isOn()) phoneDrop.newLink();
  void lanHub.refresh();
  const at = lanHub.address();
  const dropUrl = at ? `http://${at.ip}:${at.port}/drop/${phoneDrop.token()}` : "";
  const qrSvg = (dropUrl && generateQrSvg(dropUrl, { fg: "#000000", bg: "#ffffff" })) || "";
  return {
    ok: true,
    deviceName: os.hostname(),
    lanIp: at ? at.ip : "",
    lanPort: at ? at.port : 0,
    dropUrl,
    qrSvg,
  };
}

function getQrForUrl(url) {
  return {
    ok: true,
    svg: generateQrSvg(String(url || ""), { fg: "#000000", bg: "#ffffff" }) || "",
  };
}

function stopLanHub() {
  phoneDrop.stop();
  lanHub.stop();
}

module.exports = {
  resolveKaonaSharedRoot,
  getSharedClipboardDir,
  loadItems,
  saveItems,
  addClipboardItem,
  sanitizeNetworkPayload,
  isItemExpired,
  findLanServableItem,
  lanLinkOf,
  dumpCurrentOsClipboard,
  deleteClipboardItem,
  togglePinClipboardItem,
  startLanHub,
  DROP_PAGE_I18N,
  renderMobileHubHtml,
  getLanHubInfo,
  getQrForUrl,
  stopLanHub,
  /** Resolves once the server listens, or found no address to listen on. */
  lanHubReady: () => lanHub.refresh(),
};
