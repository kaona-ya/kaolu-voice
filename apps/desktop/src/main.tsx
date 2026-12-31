import React from "react";
import ReactDOM from "react-dom/client";
import { activateFlowSounds, initKaonaKitEnvironment, listenKaonaSounds } from "./kaonaKit";
import { App } from "./App";
import { openEngineSocket } from "./api";
import "./index.css";
import "../../../vendor/kaolu-ui/1.0.2/kaolu-ui.js";
import "../../../vendor/kaolu-ui/1.0.2/kaolu-ui.css";
import "./kaolu.css";
import "./meetings.css";
import "./aura-g.js";
import { initAccentColor } from "./accentColor";
import { initLocalUi } from "./localUi";
import { readWindowStyle } from "./windowStyle";
import { isCalmMode } from "./kaonaKit";
import { normalizeLangCode } from "./i18n/languages";
import { translateKey, type TranslationKey } from "./i18n/translations";

initKaonaKitEnvironment();
initAccentColor();
initLocalUi();
// The shared kit follows the "Reduce animations" setting of the app too.
const systemCalm = window.KaoluUI.reducedMotion;
window.KaoluUI.reducedMotion = () => isCalmMode() || systemCalm();
if ((new URLSearchParams(window.location.search).get("window") || "dashboard") === "dashboard") {
  window.KaoluUI.setWindowStyle(readWindowStyle());
  window.KaoluUI.tips();
}
activateFlowSounds();
listenKaonaSounds();

// Smart scrollbars (index.css): the scrolled element carries data-scrolling while it moves and for
// a short moment after, so its thumb shows only then. Capture phase: scroll events do not bubble.
(function setupSmartScrollbars() {
  const timers = new WeakMap<Element, number>();
  document.addEventListener(
    "scroll",
    (ev) => {
      const target = ev.target === document ? document.documentElement : ev.target;
      if (!(target instanceof Element)) return;
      if (!target.hasAttribute("data-scrolling")) target.setAttribute("data-scrolling", "");
      const prev = timers.get(target);
      if (prev) window.clearTimeout(prev);
      timers.set(
        target,
        window.setTimeout(() => {
          target.removeAttribute("data-scrolling");
          timers.delete(target);
        }, 900)
      );
    },
    { capture: true, passive: true }
  );
})();

// Persistent top-level reload listener outside React tree so `reload_window` works even if a component unmounts
(function setupTopLevelReloadSocket() {
  let ws: WebSocket | null = null;
  const connect = () => {
    try {
      ws = openEngineSocket();
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data && data.type === "reload_window") {
            window.location.reload();
          }
        } catch {}
      };
      ws.onclose = () => {
        window.setTimeout(connect, 2000);
      };
    } catch {
      window.setTimeout(connect, 2000);
    }
  };
  connect();
})();

/** Texts shown outside I18nProvider: the language it last wrote on the page. */
const shellText = (key: TranslationKey) => translateKey(normalizeLangCode(document.documentElement.lang) || "en", key);

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            width: "100vw",
            height: "100vh",
            background: "#0c0d10",
            color: "#faf9f7",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "12px",
            fontFamily: "system-ui, sans-serif",
            padding: "24px",
          }}
        >
          <div style={{ fontSize: "15px", fontWeight: 600, color: "#9fd9cf" }}>
            {shellText("err.reloading")}
          </div>
          <div style={{ fontSize: "12px", color: "#9d9c98", maxWidth: "520px", textAlign: "center" }}>
            {String(this.state.error?.message || this.state.error)}
          </div>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: "8px 18px",
              borderRadius: "999px",
              background: "rgba(159, 217, 207, 0.12)",
              color: "#9fd9cf",
              border: "1px solid rgba(159, 217, 207, 0.32)",
              fontWeight: 600,
              fontSize: "12px",
              cursor: "pointer",
            }}
          >
            {shellText("err.reload")}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </React.StrictMode>
);
