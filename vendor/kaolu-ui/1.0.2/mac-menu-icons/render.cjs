// Draws the menu bar icons of macOS: one SVG per app, then <app>Template.png (18 px) and
// <app>Template@2x.png (36 px), black on transparent, for nativeImage.setTemplateImage(true).
//   npx electron vendor/kaolu-ui/1.0.2/mac-menu-icons/render.cjs [--out <dir>] [--app ring]
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow } = require("electron");

const solid = 'fill="currentColor" stroke="none"';
/** Ring: n slices around a centre. */
function slices(r, width, n, gap) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i * 2 * Math.PI) / n - Math.PI / 2 + gap;
    const b = ((i + 1) * 2 * Math.PI) / n - Math.PI / 2 - gap;
    const p = (t) => `${(9 + r * Math.cos(t)).toFixed(2)} ${(9 + r * Math.sin(t)).toFixed(2)}`;
    return `<path stroke-width="${width}" stroke-linecap="butt" d="M${p(a)}A${r} ${r} 0 0 1 ${p(b)}"/>`;
  }).join("");
}
const DRAWINGS = {
  ring: `${slices(6, 3.2, 6, 0.16)}<circle cx="9" cy="9" r="1.7" ${solid}/>`,
  capture: `<path d="M2.5 6V4A1.5 1.5 0 0 1 4 2.5h2M12 2.5h2A1.5 1.5 0 0 1 15.5 4v2M15.5 12v2a1.5 1.5 0 0 1-1.5 1.5h-2M6 15.5H4A1.5 1.5 0 0 1 2.5 14v-2"/><circle cx="9" cy="9" r="2.4" ${solid}/>`,
  voice: '<path stroke-width="1.7" d="M2.5 7.8v2.4M5.75 5v8M9 2.5v13M12.25 5v8M15.5 7.8v2.4"/>',
  player: `<path d="M5.2 3.3v11.4a.9.9 0 0 0 1.37.77l9.1-5.7a.9.9 0 0 0 0-1.54l-9.1-5.7a.9.9 0 0 0-1.37.77z" ${solid}/>`,
  files: `<path d="M6.2 5V3.5A1.25 1.25 0 0 1 7.45 2.25h6.3A1.25 1.25 0 0 1 15 3.5v7.8a1.25 1.25 0 0 1-1.25 1.25H12.6"/><rect x="3" y="5.6" width="8.8" height="10.6" rx="1.7" ${solid}/>`,
  lab: `<path d="M3.5 2.5v13M9 2.5v13M14.5 2.5v13"/><circle cx="3.5" cy="11" r="2.1" ${solid}/><circle cx="9" cy="5.6" r="2.1" ${solid}/><circle cx="14.5" cy="11.6" r="2.1" ${solid}/>`,
  cam: `<rect x="1.75" y="4.5" width="10" height="9" rx="2.1" ${solid}/><path d="M13.1 8l2.3-1.6a.5.5 0 0 1 .8.4v4.4a.5.5 0 0 1-.8.4L13.1 10z" ${solid}/>`,
};
const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>\n`;

const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const out = path.resolve(option("--out") || __dirname);
  const only = option("--app");
  fs.mkdirSync(out, { recursive: true });
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL("data:text/html,<meta charset=utf-8>");
  for (const [name, body] of Object.entries(DRAWINGS)) {
    if (only && name !== only) continue;
    if (!only) fs.writeFileSync(path.join(out, `${name}.svg`), svg(body));
    for (const [size, suffix] of [[18, ""], [36, "@2x"]]) {
      const src = `data:image/svg+xml;utf8,${encodeURIComponent(svg(body).replaceAll("currentColor", "#000"))}`;
      const png = await win.webContents.executeJavaScript(`(async () => {
        const i = new Image(); i.src = ${JSON.stringify(src)}; await i.decode();
        const c = document.createElement("canvas"); c.width = c.height = ${size};
        c.getContext("2d").drawImage(i, 0, 0, ${size}, ${size});
        return c.toDataURL("image/png").split(",")[1];
      })()`);
      const file = only ? `trayTemplate${suffix}.png` : `${name}Template${suffix}.png`;
      fs.writeFileSync(path.join(out, file), Buffer.from(png, "base64"));
    }
  }
  app.quit();
});
