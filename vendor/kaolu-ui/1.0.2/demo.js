(function () {
  "use strict";
  const UI = window.KaoluUI, $ = (id) => document.getElementById(id), root = document.documentElement;
  const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="4"/></svg>';
  $("nav").innerHTML = ["First page", "Second page", "Third page"].map((n, i) => `<button class="ku-row" type="button" data-rail-tip="${n}" ${i ? "" : 'aria-current="page"'}>${icon}<span class="ku-label">${n}</span></button>`).join("");
  $("nav").addEventListener("click", (e) => {
    const row = e.target.closest(".ku-row");
    if (!row) return;
    $("nav").querySelectorAll(".ku-row").forEach((r) => r.removeAttribute("aria-current"));
    row.setAttribute("aria-current", "page");
  });
  UI.tips();
  UI.slide($("nav"));
  UI.sidebar($("side"), {
    edge: $("edge"),
    width: 226,
    onChange: ({ rail }) => {
      document.querySelectorAll("[data-rail-tip]").forEach((e) => e.setAttribute("data-ku-tip", rail ? e.dataset.railTip : ""));
      document.querySelectorAll(".ku-foot__help, .ku-foot__quit").forEach((e) => e.setAttribute("data-ku-tip-side", rail ? "" : "top"));
    },
  });
  UI.foot($("foot"), { name: "Quit", ask: "Click again to quit", onQuit: () => { document.title = "Quit"; } });
  const help = document.querySelector(".ku-foot__help");
  const guide = () => UI.guide(help, { title: "Shortcuts", rows: [{ label: "Fold the sidebar", keys: ["Ctrl", "B"] }, { label: "This list", keys: ["?"] }, { label: "First page" }], none: "None", tutorial: { label: "Start the tutorial", onClick() {} }, edit: { label: "Edit", onClick() {} } });
  help.addEventListener("click", guide);
  UI.guideKey(guide);

  UI.wheel($("language"), { label: "Language", value: "auto", bounds: $("main"), items: [["auto", "Same as the system", "English"], ["en", "English"], ["fr", "Français", "", "French"], ["es", "Español", "", "Spanish"], ["de", "Deutsch", "", "German"], ["it", "Italiano", "", "Italian"], ["ja", "日本語", "", "Japanese"], ["ko", "한국어", "", "Korean"]].map(([id, name, note, alt]) => ({ id, name, note, alt })) });
  const THEMES = [["glass", "Glass", "#0b1517", "#2aa6a0"], ["amber", "Amber", "#14100c", "#f5b971"], ["violet", "Violet", "#110d1a", "#c4a8ff"], ["cobalt", "Cobalt", "#0a101d", "#60a5fa"], ["frost", "Light", "#dde2e6", "#0f766e"]];
  const theme = (id) => {
    const t = THEMES.find((x) => x[0] === id);
    root.dataset.theme = id;
    root.style.setProperty("--k-bg", t[2]);
    root.style.setProperty("--kg-tint", t[3]);
  };
  UI.wheel($("theme"), { label: "Theme", value: "glass", bounds: $("main"), onTick: theme, items: THEMES.map(([id, name, b, a]) => ({ id, name, art: UI.themeChip(b, a) })) });
  UI.windowStyle($("window-style"), { value: "sheet", label: "Window style", labels: { sheet: ["One Sheet", "Default"], full: ["Full Frame", "The content fills the window"], concentric: ["Concentric", "Three rounded panels"] }, onChange: (id) => UI.setWindowStyle(id) });
  UI.accents($("accent"), { value: "", label: "Accent colour", names: { auto: "Same as the theme", kaolu: "Kaolu", blue: "Blue", cyan: "Cyan", pink: "Pink", red: "Red", orange: "Orange", amber: "Amber", silver: "Silver", custom: "Your colour" }, onChange: (hex) => { if (hex) root.style.setProperty("--kg-tint", hex); else theme(root.dataset.theme || "glass"); } });

  const texts = { wait: "Verifying", ok: "Signed in", wrong: "That code is not right. Try again." };
  const code = UI.code($("code"), { length: 6, label: "Verification code", texts, verify: async (c) => c === "482913", onMessage: (t) => { if (t) $("code-say").textContent = t; } });
  $("paste").addEventListener("click", () => code.fill("482 913"));
  UI.code($("code8"), { length: 8, label: "Code of the other device", texts, verify: async (c) => c === "K7QMX4TR" });
})();
