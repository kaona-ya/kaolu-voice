import React, { useLayoutEffect, useEffect, useRef, useState } from "react";
import { Pause, Pencil, Play } from "lucide-react";
import { ENGINE_HTTP, type ConferenceSegment } from "../api";
import { useEscapeLayer } from "../escapeLayer";
import { useI18n } from "../i18n/I18nContext";
import { speakerName } from "../i18n/speakerName";
import { clock, lineText, named } from "../meetings";

const COLOURS = 6;
/** Each person keeps one colour in the whole meeting (meetings.css). */
export const colourOf = (person: string, people: string[]) =>
  ({ "--c": `var(--vm-c${Math.max(0, people.indexOf(person)) % COLOURS})` }) as React.CSSProperties;

/** The words looked for, marked. */
function Marked({ text, find }: { text: string; find: string }) {
  const q = find.trim();
  if (!q) return <>{text}</>;
  return (
    <>
      {text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi")).map((x, i) =>
        i % 2 ? <mark key={i}>{x}</mark> : x
      )}
    </>
  );
}

interface TurnProps {
  line: ConferenceSegment;
  people: string[];
  lang: string;
  find?: string;
  playing: boolean;
  /** The person being renamed: their lines stand out. */
  mine: boolean;
  open: boolean;
  editing: boolean;
  onWho: (line: ConferenceSegment, at: HTMLElement) => void;
  /** Without a recording there is nothing to listen to. */
  onSeek?: (sec: number) => void;
  onEdited: (line: ConferenceSegment, text: string | null) => void;
}

export const Turn = React.memo(function Turn(p: TurnProps) {
  const { t } = useI18n();
  const { line, people } = p;
  const text = lineText(line, p.lang);
  const time = clock(line.start_sec);
  const open = (e: React.SyntheticEvent<HTMLElement>) => {
    // The end of a selection that crosses the name is not a click on it.
    if (window.getSelection()?.isCollapsed !== false) p.onWho(line, e.currentTarget);
  };
  return (
    <article className={`vm-turn${p.playing ? " is-playing" : ""}${p.mine ? " is-mine" : ""}`} data-line={line.id} style={colourOf(line.speaker, people)}>
      <header>
        <span
          className="vm-who"
          role="button"
          tabIndex={0}
          title={t("who.edit")}
          aria-haspopup="dialog"
          aria-expanded={p.open}
          onClick={open}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            p.onWho(line, e.currentTarget);
          }}
        >
          {speakerName(line.speaker, t)}
          <Pencil aria-hidden="true" />
        </span>
        {p.onSeek ? (
          <button type="button" className="vm-time" title={t("bk.listen")} onClick={() => p.onSeek?.(line.start_sec)}>
            {time}
          </button>
        ) : (
          <span className="vm-time">{time}</span>
        )}
      </header>
      {p.editing ? (
        <LineEditor text={text} onDone={(next) => p.onEdited(line, next)} />
      ) : (
        <p>
          <Marked text={text} find={p.find || ""} />
        </p>
      )}
    </article>
  );
});

function LineEditor({ text, onDone }: { text: string; onDone: (text: string | null) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(text);
  const field = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const finish = (next: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(next);
  };
  useEffect(() => field.current?.focus(), []);
  useEscapeLayer(true, () => finish(null));
  return (
    <textarea
      ref={field}
      className="vm-line-edit"
      aria-label={t("who.fix")}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          finish(draft);
        }
      }}
    />
  );
}

/** Text written by a model: titles, lists, bold, and times that open the line. */
export function Written({ text, onTime }: { text: string; onTime: (sec: number) => void }) {
  const { t } = useI18n();
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*|\[\d{1,3}:\d{2}[^\]]*\])/g).map((x, i) => {
      if (i % 2 === 0) return x;
      if (x.startsWith("**")) return <strong key={i}>{x.slice(2, -2)}</strong>;
      const [, m, sec] = /(\d+):(\d+)/.exec(x) || [];
      return (
        <button key={i} type="button" className="vm-time" onClick={() => onTime(Number(m) * 60 + Number(sec))}>
          {m.padStart(2, "0")}:{sec}
        </button>
      );
    });
  const blocks: React.ReactNode[] = [];
  let items: string[] = [];
  const flush = () => {
    if (items.length) blocks.push(<List key={blocks.length} items={items} render={inline} />);
    items = [];
  };
  for (const raw of named(text, t).split("\n")) {
    const line = raw.trim();
    const item = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      items.push(item[1]);
      continue;
    }
    flush();
    // The engine starts its titles with a pictogram: the page has none.
    const title = /^#{1,6}\s+(.*)$/.exec(line);
    if (title) blocks.push(<h3 key={blocks.length}>{inline(title[1].replace(/^[^\p{L}\p{N}«“"(*[]+/u, ""))}</h3>);
    else if (line) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="vm-written">{blocks}</div>;
}

export function List({ items, todo, render }: { items: string[]; todo?: boolean; render?: (text: string) => React.ReactNode }) {
  const bold = (s: string) => s.split(/\*\*([^*]+)\*\*/g).map((x, i) => (i % 2 ? <strong key={i}>{x}</strong> : x));
  return (
    <ul className={`vm-ul${todo ? " is-todo" : ""}`}>
      {items.map((x, i) => (
        <li key={i}>
          <span>{(render || bold)(x)}</span>
        </li>
      ))}
    </ul>
  );
}

interface PopoverProps {
  at: HTMLElement;
  label: string;
  menu?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

/** Opens under `at`, inside the sheet, or above it when there is no room. */
export function SheetPopover({ at, label, menu, onClose, children }: PopoverProps) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<React.CSSProperties>({ opacity: 0 });
  const close = useRef(onClose);
  close.current = onClose;
  useEscapeLayer(true, onClose);

  useLayoutEffect(() => {
    const el = box.current;
    const sheet = el?.closest<HTMLElement>(".vm-sheet");
    if (!el || !sheet) return;
    const s = sheet.getBoundingClientRect(), a = at.getBoundingClientRect();
    const start = document.documentElement.dir === "rtl" ? a.right - el.offsetWidth : a.left;
    let top = a.bottom - s.top + 6;
    if (top + el.offsetHeight > s.height - 10) top = Math.max(10, a.top - s.top - el.offsetHeight - 6);
    setPlace({ left: Math.max(10, Math.min(start - s.left, s.width - el.offsetWidth - 10)), top });
  }, [at]);

  useEffect(() => {
    const first = box.current?.querySelector<HTMLElement>("input, button");
    first?.focus({ preventScroll: true });
    if (first instanceof HTMLInputElement) first.select();
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!box.current?.contains(target) && !at.contains(target)) close.current();
    };
    const resized = () => close.current();
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", resized);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", resized);
    };
  }, [at]);

  return (
    <div ref={box} className={`vm-pop${menu ? " is-menu" : ""}`} role={menu ? "menu" : "dialog"} aria-label={label} style={place}>
      {children}
    </div>
  );
}

export interface PlayerApi {
  playFrom: (sec: number) => void;
}

interface PlayerProps {
  src: string;
  length: number;
  apiRef: React.RefObject<PlayerApi | null>;
  /** The second being heard, null while stopped. */
  onTime: (sec: number | null) => void;
}

export function Player({ src, length, apiRef, onTime }: PlayerProps) {
  const { t } = useI18n();
  const audio = useRef<HTMLAudioElement>(null);
  const [at, setAt] = useState(0);
  const [on, setOn] = useState(false);
  const [real, setReal] = useState(0);
  const end = real || length;

  useEffect(() => {
    apiRef.current = {
      playFrom: (sec) => {
        if (!audio.current) return;
        audio.current.currentTime = sec;
        void audio.current.play().catch(() => {});
      },
    };
    return () => {
      apiRef.current = null;
      onTime(null);
    };
  }, [apiRef, onTime]);

  const tick = () => {
    const a = audio.current;
    if (!a) return;
    setAt(a.currentTime);
    onTime(a.paused ? null : a.currentTime);
  };
  const label = t(on ? "meet.pause" : "meet.play");
  return (
    <div className="vm-play">
      <audio
        ref={audio}
        src={`${ENGINE_HTTP}/${src}`}
        preload="metadata"
        onTimeUpdate={tick}
        onPlay={() => setOn(true)}
        onPause={() => {
          setOn(false);
          tick();
        }}
        onLoadedMetadata={(e) => setReal(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
      />
      <button
        type="button"
        className="k-aura k-aura--icon k-aura--ghost"
        aria-label={label}
        title={label}
        onClick={() => (on ? audio.current?.pause() : void audio.current?.play().catch(() => {}))}
      >
        {on ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </button>
      <span>{clock(at)}</span>
      <input
        type="range"
        min={0}
        max={Math.max(1, end)}
        step={0.5}
        value={Math.min(at, end)}
        aria-label={t("meet.position")}
        aria-valuetext={clock(at)}
        onChange={(e) => {
          const sec = Number(e.target.value);
          if (audio.current) audio.current.currentTime = sec;
          setAt(sec);
        }}
      />
      <span>{clock(end)}</span>
    </div>
  );
}
