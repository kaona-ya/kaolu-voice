import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AudioLines, Mic, Square } from "lucide-react";
import { useEscapeLayer } from "../escapeLayer";
import { useI18n, type TranslationKey } from "../i18n/I18nContext";
import { isCalmMode } from "../kaonaKit";
import { lookPreviews, voiceLight, type VoiceLight, type VoiceLook } from "../voiceLight";
import { ShortcutKeys } from "./ShortcutKeys";
import { WebDictationNotice } from "./WebDictationNotice";

const LOOK_KEY = "kaolu_home_look";
const LOOKS: { id: VoiceLook; label: TranslationKey; horizon: number }[] = [
  { id: "both", label: "look.both", horizon: 182 },
  { id: "dawn", label: "look.dawn", horizon: 108 },
  { id: "cursor", label: "look.cursor", horizon: 0 },
];
// The card shows three lines at most: older words are not drawn.
const WORDS_KEPT = 60;

function savedLook(): VoiceLook {
  const saved = localStorage.getItem(LOOK_KEY);
  return LOOKS.find((l) => l.id === saved)?.id ?? "both";
}

interface Props {
  listening: boolean;
  processing: boolean;
  /** What is heard, then the final text. */
  text: string;
  shortcut: string;
  /** The voice level goes straight to the light, without drawing the page again. */
  levelRef: React.RefObject<((level: number) => void) | null>;
  onToggle: () => void;
}

/** Home: the words as they are said, under the light of the voice. */
export const HomeDictationCard: React.FC<Props> = ({ listening, processing, text, shortcut, levelRef, onToggle }) => {
  const { t } = useI18n();
  const [look, setLook] = useState(savedLook);
  const [choosing, setChoosing] = useState(false);
  const [long, setLong] = useState(false);
  const zone = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const sky = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const light = useRef<VoiceLight | null>(null);
  const said = text.trim() ? text.trim().split(/\s+/) : [];
  const first = Math.max(0, said.length - WORDS_KEPT);
  useEscapeLayer(choosing, () => setChoosing(false));

  /** The caret stands after the last word. */
  const placeCaret = () => {
    const box = card.current?.getBoundingClientRect();
    if (!box) return;
    const rtl = document.documentElement.dir === "rtl";
    const rects = line.current?.querySelector("i:last-of-type")?.getClientRects();
    const end = rects?.[rects.length - 1];
    const x = end ? (rtl ? end.left - box.left - 7 : end.right - box.left + 7) : rtl ? box.width - 27 : 27;
    const y = end ? end.top - box.top + end.height / 2 : 38;
    light.current?.set({ caret: { x, y }, side: rtl ? -1 : 1 });
  };

  // The canvas belongs to the effect: a context given back cannot be used again.
  useEffect(() => {
    const host = sky.current;
    if (!host) return;
    const canvas = document.createElement("canvas");
    host.append(canvas);
    const made = voiceLight(canvas);
    light.current = made;
    levelRef.current = (level) => made?.set({ level });
    const resized = new ResizeObserver(() => {
      made?.redraw();
      placeCaret();
    });
    resized.observe(host);
    return () => {
      resized.disconnect();
      levelRef.current = null;
      light.current = null;
      made?.free();
      canvas.remove();
    };
  }, [levelRef]);

  useLayoutEffect(() => {
    const box = words.current;
    if (box && line.current) setLong(line.current.offsetHeight > box.clientHeight + 1);
    placeCaret();
  }, [text, look, long, listening]);

  useEffect(() => {
    const calm = isCalmMode() || document.documentElement.matches('.kaona-lite, [data-perf="low"]');
    const horizon = LOOKS.find((l) => l.id === look)?.horizon ?? 0;
    light.current?.set({ look, horizon, listening, processing, still: calm ? 0.4 : null, ...(listening ? {} : { level: 0 }) });
  }, [look, listening, processing]);

  useEffect(() => {
    if (!choosing) return;
    const outside = (e: PointerEvent) => {
      if (!zone.current?.contains(e.target as Node)) setChoosing(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [choosing]);

  const choose = (id: VoiceLook) => {
    setLook(id);
    localStorage.setItem(LOOK_KEY, id);
  };
  const [before, after] = t("home.press").split("{shortcut}");
  const previews = choosing ? lookPreviews() : null;
  const label = t(listening ? "home.cardStop" : "home.cardStart");

  return (
    <div className="vhw" ref={zone}>
      <section className="vh" data-look={look} ref={card}>
        <div className="vh-sky" ref={sky} aria-hidden="true" />
        <div className={`vh-words${long ? "" : " is-short"}`} ref={words}>
          <div ref={line} aria-live={listening ? undefined : "polite"}>
            {said.length
              ? said.slice(first).map((w, i) => <i key={first + i}>{w} </i>)
              : !listening && !processing && (
                  <span className="vh-rest">
                    {before}
                    <ShortcutKeys value={shortcut} />
                    {after}
                  </span>
                )}
          </div>
        </div>
      </section>
      <div className="vh-foot">
        <button type="button" className="k-liquid" onClick={onToggle} aria-pressed={listening}>
          {listening ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}
          <span className="k-lab">{label}</span>
        </button>
        <span className="vh-gap" />
        <button
          type="button"
          className="k-aura k-aura--icon k-aura--ghost"
          onClick={() => setChoosing((v) => !v)}
          aria-expanded={choosing}
          aria-label={t("look.title")}
          title={t("look.title")}
        >
          <AudioLines aria-hidden="true" />
        </button>
      </div>
      {choosing && (
        <div className="vh-looks" role="radiogroup" aria-label={t("look.title")}>
          {LOOKS.map((l) => (
            <button key={l.id} type="button" role="radio" aria-checked={l.id === look} onClick={() => choose(l.id)}>
              <span>{previews && <img src={previews[l.id]} alt="" />}</span>
              {t(l.label)}
            </button>
          ))}
        </div>
      )}
      <WebDictationNotice className="vh-notice" />
    </div>
  );
};
