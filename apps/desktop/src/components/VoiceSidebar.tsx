import React, { useEffect, useRef, useState } from "react";
import { Lock, Mic, MicOff, Search, SlidersHorizontal, Square } from "lucide-react";
import { BRAND } from "../brand";
import { useI18n } from "../i18n/I18nContext";
import { IS_MAC } from "../platform";
import { KaonaCounter } from "./KaonaMotionKit";
import { ShortcutKeys, shortcutParts } from "./ShortcutKeys";

export interface SidebarItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  /** Clips received from another device and not seen yet. */
  received?: number;
}

export interface GuideShortcut {
  label: string;
  keys: string;
}

interface Props {
  items: SidebarItem[];
  active: string;
  onTab: (id: string) => void;
  /** Dictation button: text, long name, shortcut to show, and what a click does. */
  dictation: { state: "listening" | "off" | "ready"; text: string; title: string; keys: string; onClick: () => void };
  onAskMemory: () => void;
  strictLocal: boolean;
  onStrictLocal: () => void;
  shortcuts: GuideShortcut[];
  onEditShortcuts: () => void;
  onTutorial: () => void;
  onQuit: () => void;
  updateReady: boolean;
  /** Folded, by choice or in a narrow window. */
  rail: boolean;
  /** Width chosen with the mouse; the kit keeps it between launches. */
  onLayout: (layout: { width: number; rail: boolean }) => void;
}

export const SIDEBAR_WIDTH = { usual: 272, min: 200, max: 340 };
const KEYS = { width: "kaona_side_width", rail: "kaona_side_collapsed" };

const HelpIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="8.8" />
    <path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4M12 16.6h.01" />
  </svg>
);
const QuitIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3.5v8M6.7 6.8a7.5 7.5 0 1 0 10.6 0" />
  </svg>
);

/** Sidebar of Kaolu Voice: dictate, ask the memory, the pages, then Settings, ? and Quit on one line. */
export function VoiceSidebar(props: Props) {
  const { t } = useI18n();
  const { rail, dictation } = props;
  const side = useRef<HTMLElement>(null);
  const edge = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const help = useRef<HTMLButtonElement>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const latest = useRef({ props, t });
  latest.current = { props, t };
  const footPart = useRef<ReturnType<typeof window.KaoluUI.foot> | null>(null);
  const guidePart = useRef<ReturnType<typeof window.KaoluUI.guide> | null>(null);
  const quitName = t("ku.quit");
  const quitAsk = t("ku.quitAsk");

  const openGuide = () => {
    if (guidePart.current || !help.current) return;
    const now = latest.current;
    setGuideOpen(true);
    guidePart.current = window.KaoluUI.guide(help.current, {
      title: now.t("ku.guide"),
      rows: [
        ...now.props.shortcuts.map((s) => ({ label: s.label, keys: shortcutParts(s.keys) })),
        { label: now.t("nav.askMemory"), keys: [IS_MAC ? "Cmd" : "Ctrl", "K"] },
        { label: now.t("ku.foldSide"), keys: [IS_MAC ? "Cmd" : "Ctrl", "B"] },
      ],
      none: now.t("settings.shortcuts.none"),
      tutorial: { label: now.t("ku.tutorial"), onClick: () => latest.current.props.onTutorial() },
      edit: { label: now.t("ku.edit"), onClick: () => latest.current.props.onEditShortcuts() },
      onClose: () => {
        guidePart.current = null;
        setGuideOpen(false);
      },
    });
  };
  const toggleGuide = () => (guidePart.current ? guidePart.current.close() : openGuide());

  useEffect(() => {
    if (!side.current || !edge.current || !nav.current || !foot.current) return;
    const kit = window.KaoluUI;
    const bar = kit.sidebar(side.current, {
      edge: edge.current,
      width: SIDEBAR_WIDTH.usual,
      min: SIDEBAR_WIDTH.min,
      max: SIDEBAR_WIDTH.max,
      apply: false,
      keys: KEYS,
      onChange: ({ width, rail: folded }) => latest.current.props.onLayout({ width, rail: folded }),
    });
    const slide = kit.slide(nav.current);
    const line = kit.foot(foot.current, { name: quitName, ask: quitAsk, onQuit: () => latest.current.props.onQuit() });
    footPart.current = line;
    const offKey = kit.guideKey(openGuide);
    return () => {
      offKey();
      guidePart.current?.destroy();
      guidePart.current = null;
      footPart.current = null;
      line.destroy();
      slide.destroy();
      bar.destroy();
    };
    // Created once; later props are read through `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => footPart.current?.texts({ name: quitName, ask: quitAsk }), [quitName, quitAsk]);

  const tip = (text: string) => (rail ? text : undefined);
  const listening = dictation.state === "listening";
  return (
    <aside ref={side} className={`ku-side kaona__side${rail ? " is-rail" : ""}`} aria-label={BRAND.app}>
      <div ref={edge} className="ku-edge" aria-label={t("side.resize")} />
      <div className="brand app-drag-region" data-no-i18n="true">
        <img src="./kaona-flow.png" alt="" className="brand__dot object-contain" />
        <span className="brand__name">
          {BRAND.brand} <span className="brand__light">{BRAND.app.slice(BRAND.brand.length + 1)}</span>
        </span>
      </div>

      <button
        type="button"
        className={`ku-btn ku-btn--accent ku-side__cta side__open-btn${listening ? " is-listening kf-rec-live" : ""}`}
        data-ku-tip={tip(dictation.text)}
        aria-label={dictation.title}
        onClick={dictation.onClick}
      >
        {listening ? <Square className="fill-current" /> : dictation.state === "off" ? <MicOff /> : <Mic />}
        <span className="ku-label">{dictation.text}</span>
        {dictation.keys && <ShortcutKeys value={dictation.keys} />}
      </button>

      <button
        type="button"
        className="ku-row side__ask"
        data-tour="ask-memory"
        aria-label={t("nav.askMemory")}
        data-ku-tip={tip(t("nav.askMemory"))}
        onClick={props.onAskMemory}
      >
        <Search />
        <span className="ku-label">{t("nav.askMemory")}</span>
        <ShortcutKeys value={IS_MAC ? "⌘K" : "Ctrl+K"} />
      </button>

      {props.strictLocal && (
        <button
          type="button"
          className="ku-row side__local"
          aria-label={t("nav.strictLocal")}
          data-ku-tip={tip(t("nav.strictLocal"))}
          onClick={props.onStrictLocal}
        >
          <Lock />
          <span className="ku-label">{t("nav.strictLocal")}</span>
        </button>
      )}

      <nav ref={nav} className="ku-side__nav">
        {props.items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              className="ku-row"
              data-kaona-action={`nav:${item.id}`}
              data-kaona-label={item.label}
              data-kaona-survol=""
              data-kaona-clip-target={item.id === "clipboard" ? "" : undefined}
              aria-current={props.active === item.id ? "page" : undefined}
              aria-label={tip(item.label)}
              data-ku-tip={tip(item.label)}
              onClick={() => props.onTab(item.id)}
            >
              <Icon />
              <span className="ku-label">{item.label}</span>
              {item.received !== undefined ? (
                <KaonaCounter value={item.received} hideZero className="nav__count" title={t("clip.badge.received")} />
              ) : (
                !!item.badge && <small>{item.badge}</small>
              )}
            </button>
          );
        })}
      </nav>

      <div ref={foot} className="ku-foot">
        <button
          type="button"
          className="ku-btn ku-foot__settings"
          data-kaona-action="nav:settings"
          data-kaona-label={t("nav.settings")}
          data-kaona-survol=""
          aria-current={props.active === "settings" ? "page" : undefined}
          aria-label={tip(t("nav.settings"))}
          data-ku-tip={tip(t("nav.settings"))}
          onClick={() => props.onTab("settings")}
        >
          <SlidersHorizontal />
          <span className="ku-label">{t("nav.settings")}</span>
          {props.updateReady && <i className="ku-dot" aria-hidden="true" />}
        </button>
        <button
          ref={help}
          type="button"
          className="ku-btn ku-foot__help"
          aria-label={t("ku.guide")}
          aria-haspopup="dialog"
          aria-expanded={guideOpen}
          data-ku-tip={t("ku.guide")}
          data-ku-tip-side={rail ? undefined : "top"}
          onClick={toggleGuide}
        >
          <HelpIcon />
        </button>
        <button type="button" className="ku-btn ku-foot__quit" data-no-app-shortcut="" data-ku-tip-side={rail ? undefined : "top"}>
          <QuitIcon />
          <span className="ku-label" />
        </button>
      </div>
    </aside>
  );
}
