// The listeners of the clipboard's HTTP server: one per address of the local network, on the same
// port, never on every interface. They follow the addresses of this computer when it changes network.
// The same file is used by the apps that have this server.

const http = require("http");
const net = require("net");

// how often the addresses of this computer are compared with the ones listened on
const CHECK_MS = 30 * 1000;

const close = (list) => {
  for (const l of list) l.server.close();
};

/** True when a server of this computer answers on `port` on its loopback address. */
function portTaken(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    const done = (taken) => {
      s.destroy();
      resolve(taken);
    };
    s.setTimeout(300, () => done(false));
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });
}

function listenOn(ip, port, onRequest) {
  return new Promise((resolve) => {
    const server = http.createServer(onRequest);
    server.once("error", (err) => resolve({ error: err.code || "error" }));
    server.listen(port, ip, () => {
      server.on("error", () => {});
      resolve({ ip, port: server.address().port, server });
    });
  });
}

/** Listens on every address of `ips`, on one port; null when that port is not free everywhere. */
async function listenAll(ips, wantedPort, onRequest) {
  // a server that listens on all interfaces does not always prevent another one on a single address
  if (wantedPort && (await portTaken(wantedPort))) return null;
  const list = [];
  for (const ip of ips) {
    const l = await listenOn(ip, list[0]?.port || wantedPort, onRequest);
    if (l.server) list.push(l);
    else if (l.error !== "EADDRNOTAVAIL") {
      close(list);
      return null;
    }
  }
  return list.length ? list : null;
}

function createHubListeners({ checkMs = CHECK_MS } = {}) {
  let options = null; // while the server is on
  let open = []; // [{ ip, port, server }], best address first
  let lastPort = 0;
  let listenedFor = ""; // the addresses of the last successful attempt
  let work = Promise.resolve();
  let timer = null;

  const addresses = () => options.listAddresses().map((a) => a.ip);

  async function rebind() {
    const asked = options;
    if (!asked) return;
    const ips = addresses();
    if (ips.join() === listenedFor) return;
    const wasOpen = open.length > 0;
    close(open);
    open = [];
    listenedFor = "";
    const onRequest = (req, res) => {
      if (options === asked) return asked.onRequest(req, res);
      res.writeHead(404).end();
    };
    const ports = lastPort ? [lastPort, ...asked.ports.filter((p) => p !== lastPort)] : asked.ports;
    for (const port of ips.length ? ports : []) {
      const list = await listenAll(ips, port, onRequest);
      if (options !== asked) {
        if (list) close(list);
        return;
      }
      if (!list) continue;
      open = list;
      lastPort = list[0].port;
      listenedFor = ips.join();
      break;
    }
    if (wasOpen || open.length) asked.onChange();
  }

  /** Listens again when the addresses of this computer changed; resolves once done. */
  function refresh() {
    if (options && addresses().join() !== listenedFor) work = work.then(rebind).catch(() => {});
    return work;
  }

  return {
    /** opts: { listAddresses() => [{ ip }], ports: [number], onRequest(req, res), onChange() } */
    start(opts) {
      options = opts;
      clearInterval(timer);
      timer = setInterval(refresh, checkMs);
      timer.unref();
      return refresh();
    },
    refresh,
    /** { ip, port } to give to another device; null while nothing listens. */
    address: () => (open.length ? { ip: open[0].ip, port: open[0].port } : null),
    isOn: () => options !== null,
    stop() {
      options = null;
      clearInterval(timer);
      close(open);
      open = [];
      listenedFor = "";
      lastPort = 0;
    },
  };
}

module.exports = { createHubListeners };
