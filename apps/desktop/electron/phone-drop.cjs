// What a phone sends from the page opened by the QR code: who may send (the secret part of the page's
// address), how much and how often, and the question asked on this screen. Nothing is kept before a
// yes. The same file is used by the apps that show this page.

const crypto = require("crypto");
const { displaySafe } = require("./lan/paths.cjs");
const { normalizeIp } = require("./lan/interfaces.cjs");

/** A file name for the question: a long one loses its middle, never its extension. */
const shownName = (name) => displaySafe(name.length > 100 ? `${name.slice(0, 60)}…${name.slice(-39)}` : name, 100);

const MB = 1024 * 1024;
const LIMITS = Object.freeze({
  bodyBytes: 60 * MB,
  // bodies read at the same time, one per address
  uploads: 3,
  postsPerMinute: 60,
  addresses: 64,
  // the question ends by itself: refused
  askMs: 60 * 1000,
  // refusals in a row before the page's address stops working
  refusals: 3,
  // a page already open on a phone keeps working this long after a new QR code is shown
  oldLinkMs: 10 * 60 * 1000,
  links: 8,
  // room taken by all the items kept from phones, and room always left on the disk
  keptBytes: 2048 * MB,
  spareBytes: 500 * MB,
});

function createPhoneDrop({ limits = {}, now = Date.now } = {}) {
  const L = { ...LIMITS, ...limits };
  let links = []; // [{ token, until }], the one of the QR code first
  let question = null; // AbortController of the question on screen
  let refusals = 0;
  const uploading = new Set(); // addresses
  const posts = new Map(); // address -> [timestamps]

  /** A new secret for the QR code; without `keepOld`, the pages already open stop working. */
  function newLink({ keepOld = true } = {}) {
    const t = now();
    const old = keepOld ? links.filter((l) => l.until > t) : [];
    links = [
      { token: crypto.randomBytes(16).toString("hex"), until: Infinity },
      ...old.map((l) => ({ token: l.token, until: Math.min(l.until, t + L.oldLinkMs) })),
    ].slice(0, L.links);
    refusals = 0;
  }

  const accepts = (token) => links.some((l) => l.token === token && l.until > now());

  function rateOk(ip) {
    const t = now();
    for (const [k, v] of posts) if (!v.some((x) => t - x < 60 * 1000)) posts.delete(k);
    if (!posts.has(ip) && posts.size >= L.addresses) return false;
    const list = (posts.get(ip) || []).filter((x) => t - x < 60 * 1000);
    if (list.length >= L.postsPerMinute) return false;
    posts.set(ip, [...list, t]);
    return true;
  }

  /** The whole body, or null when it is too large (it is then read to its end and thrown away). */
  function readBody(req) {
    return new Promise((resolve, reject) => {
      let chunks = [];
      let total = 0;
      req.on("data", (c) => {
        total += c.length;
        if (total <= L.bodyBytes) chunks.push(c);
        else chunks = [];
      });
      req.on("end", () => resolve(total <= L.bodyBytes ? Buffer.concat(chunks) : null));
      req.on("error", reject);
      req.on("close", () => reject(new Error("closed")));
    });
  }

  /** True only when the person says yes in time, with the phone still waiting. */
  async function ask(res, confirm, info) {
    const ac = new AbortController();
    question = ac;
    const stop = () => ac.abort();
    const ended = new Promise((resolve) => ac.signal.addEventListener("abort", () => resolve(false), { once: true }));
    const timer = setTimeout(stop, L.askMs);
    res.on("close", stop);
    try {
      const answer = await Promise.race([confirm({ ...info, signal: ac.signal }), ended]);
      return answer === true && !ac.signal.aborted;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      res.off("close", stop);
      question = null;
    }
  }

  /**
   * Answers one POST of the page, always in JSON.
   * opts: {
   *   sanitize(body) => the fields a phone may set,
   *   confirm({ deviceName, remoteAddress, kind, title, approxBytes, signal }) => Promise<boolean>,
   *   room() => { kept, free } bytes, keep(payload) => Promise<{ ok, item }>,
   * }
   */
  async function receive(req, res, { sanitize, confirm, room, keep }) {
    const answer = (code, body, headers = {}) => {
      if (res.headersSent || res.destroyed) return;
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", ...headers });
      res.end(JSON.stringify(body));
    };
    const no = (code, error, headers) => answer(code, { ok: false, error }, headers);
    const ip = normalizeIp(req.socket.remoteAddress);
    if (typeof confirm !== "function") return no(403, "declined");
    if (!rateOk(ip)) return no(429, "too-many", { "Retry-After": "60" });
    if (question || uploading.has(ip) || uploading.size >= L.uploads) return no(409, "busy", { "Retry-After": "5" });
    if (Number(req.headers["content-length"]) > L.bodyBytes) return no(413, "too-large");

    let clean;
    uploading.add(ip);
    try {
      const body = await readBody(req);
      if (!body) return no(413, "too-large");
      clean = sanitize(JSON.parse(body.toString("utf8") || "{}"));
    } catch {
      return no(400, "invalid");
    } finally {
      uploading.delete(ip);
    }
    const data = clean.dataBase64 || clean.dataUrl;
    if (!clean.text && !data) return no(400, "empty");
    // what is kept: the text alone, or the file under the name it will have
    const isText = clean.kind === "text" || !data;
    const approxBytes = isText ? Buffer.byteLength(clean.text || "") : Math.floor((data.length * 3) / 4);
    const { kept, free } = room();
    if (kept + approxBytes > L.keptBytes || free - approxBytes < L.spareBytes) return no(507, "full");
    // another upload may have ended first
    if (question) return no(409, "busy", { "Retry-After": "5" });

    const yes = await ask(res, confirm, {
      deviceName: displaySafe(clean.deviceName, 40),
      remoteAddress: ip,
      kind: isText ? "text" : clean.kind || "file",
      title: isText ? displaySafe((clean.text || "").trim().split(/\r?\n/)[0], 100) : shownName(clean.fileName || ""),
      approxBytes,
    });
    if (!yes) {
      refusals += 1;
      if (refusals >= L.refusals) newLink({ keepOld: false });
      return no(403, "declined");
    }
    refusals = 0;
    try {
      const added = await keep(clean);
      return answer(200, { ok: true, id: added.item?.id });
    } catch {
      return no(500, "failed");
    }
  }

  return {
    newLink,
    accepts,
    receive,
    /** The secret of the QR code shown now; "" when the page is off. */
    token: () => links[0]?.token || "",
    /** No address works any more, and a question on screen ends with a no. */
    stop() {
      links = [];
      if (question) question.abort();
    },
  };
}

module.exports = { createPhoneDrop, LIMITS };
