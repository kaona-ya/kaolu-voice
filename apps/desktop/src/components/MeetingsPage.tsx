import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Ellipsis, FileText, Flag, Mic, Pencil, Play, RefreshCw, Search, SlidersHorizontal, Sparkles, Square, Trash2, Upload, UserRound,
  ArrowLeftRight, X,
} from "lucide-react";
import { apiFetch, type ConferenceItem, type ConferenceSegment, type SpeakerVoiceprint } from "../api";
import { useEscapeLayer } from "../escapeLayer";
import { useI18n, type SupportedLang, type TranslationKey } from "../i18n/I18nContext";
import { speakerName } from "../i18n/speakerName";
import {
  answerer, clock, fullText, isTranslated, lineText, MEETING_LANGS, ORIGINAL, peopleOf, rowsOf, spokenLang, summaryText,
} from "../meetings";
import { KaonaSelect } from "./KaonaSelect";
import { KuWheel } from "./KaoluUi";
import { LanguageFlag } from "./LanguageFlag";
import { Player, SheetPopover, Turn, type PlayerApi } from "./MeetingParts";
import { Ask, BackToLive, CopyButton, Notes, Summary, useFollow, type Answer } from "./MeetingViews";
import { Segmented } from "./Segmented";

type View = "summary" | "full" | "side" | "notes" | "ask";
const VIEWS: { id: View; label: TranslationKey }[] = [
  { id: "summary", label: "meet.viewSummary" },
  { id: "full", label: "meet.viewFull" },
  { id: "side", label: "meet.viewSplit" },
  { id: "notes", label: "meet.viewNotes" },
  { id: "ask", label: "meet.askSend" },
];
const COPY: Partial<Record<View, TranslationKey>> = { summary: "meet.copySummary", full: "meet.copyMeeting", side: "meet.copyBoth" };
const FORMATS: [string, TranslationKey][] = [
  ["md_complete", "exp.mdFull"], ["txt_full", "exp.txt"], ["html", "exp.html"], ["srt", "exp.srt"], ["csv", "exp.csv"], ["json", "exp.json"],
];
const SAID_FOR_MS = 6000;

// Kept while another page of the app is open.
const kept = { view: "summary" as View, langs: {} as Record<string, string>, answers: {} as Record<string, Answer> };

type Open =
  | { kind: "who"; at: HTMLElement; line: ConferenceSegment }
  | { kind: "again"; at: HTMLElement }
  | { kind: "more" | "export"; at: HTMLElement };

export interface MeetingSetup {
  title: string;
  /** The other people expected, separated by commas. */
  people: string;
}

interface Props {
  meetings: ConferenceItem[];
  active: ConferenceItem | null;
  /** The meeting being recorded, null otherwise. */
  live: ConferenceItem | null;
  onPick: (id: string) => void;
  onReplace: (m: ConferenceItem) => void;
  refresh: () => Promise<unknown>;
  setup: MeetingSetup;
  onSetup: (next: MeetingSetup) => void;
  peopleExpected: string[];
  onStart: () => Promise<unknown>;
  onStop: () => Promise<unknown>;
  settings: Record<string, any>;
  onSetting: (key: string, value: unknown) => void;
  keys: Record<string, { configured: boolean } | undefined>;
  ollama: boolean;
  voices: SpeakerVoiceprint[];
  onForgetVoice: (name: string) => void;
  onDelete: (m: ConferenceItem) => void;
  markShortcut: string;
  /** Lines translated so far, for the meeting being translated. */
  progress: { id: string; done: number; total: number } | null;
}

export function MeetingsPage(p: Props) {
  const { t, lang: ui } = useI18n();
  const { active: m, live } = p;
  const recording = Boolean(live && m && live.id === m.id);
  const [view, setViewState] = useState<View>(kept.view);
  const [langs, setLangs] = useState(kept.langs);
  const [answers, setAnswers] = useState(kept.answers);
  const [options, setOptions] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [only, setOnly] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState<{ id: string; what: "translate" | "write" } | null>(null);
  const [said, setSaid] = useState<{ id: string; text: string } | null>(null);
  const [ending, setEnding] = useState(false);
  const [heard, setHeard] = useState<string | null>(null);
  const player = useRef<PlayerApi>(null);
  const body = useRef<HTMLDivElement>(null);
  const jumpTo = useRef<number | null>(null);

  const lang = (!recording && m && langs[m.id]) || ORIGINAL;
  const people = useMemo(() => (m ? peopleOf(m) : []), [m]);
  const lines = useMemo(() => (m?.segments || []).filter((s) => s.text.trim()), [m]);
  const empty = Boolean(
    m && !recording && !lines.length && !m.full_transcript?.trim() && !m.human_notes?.trim() && !m.granola_summary?.trim()
  );
  const conversation = view === "summary" || view === "full" || view === "side";
  const waiting = m && busy?.id === m.id ? busy.what : null;
  const follow = useFollow(body, recording, lines.length);

  const setView = (next: View) => {
    kept.view = next;
    setViewState(next);
    setOpen(null);
    setEditing(null);
  };
  const say = (id: string, text: string) => setSaid({ id, text });
  useEffect(() => {
    if (!said) return;
    const timer = window.setTimeout(() => setSaid(null), SAID_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [said]);
  useEffect(() => {
    setOpen(null);
    setEditing(null);
    setOnly(null);
    setFind("");
    setHeard(null);
    body.current?.scrollTo({ top: 0 });
  }, [m?.id]);
  useEffect(() => {
    if (jumpTo.current == null) body.current?.scrollTo({ top: 0 });
  }, [view]);

  /** Runs a change on the engine, then shows what it saved. */
  const change = useCallback(
    async (id: string, path: string, method: string, data?: unknown) => {
      const saved = await apiFetch<ConferenceItem>(`/api/conferences/${id}${path}`, {
        method,
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      });
      if (saved?.id) p.onReplace(saved);
      return saved;
    },
    [p.onReplace]
  );
  const attempt = (id: string, run: Promise<unknown>) => run.catch((err: Error) => say(id, err?.message || t("meet.failed")));

  const translate = async (id: string, to: string) => {
    const before = langs[id] || ORIGINAL;
    const show = (next: string) => {
      kept.langs = { ...kept.langs, [id]: next };
      setLangs(kept.langs);
    };
    show(to);
    const target = p.meetings.find((x) => x.id === id);
    if (!target || isTranslated(target, to)) return;
    setBusy({ id, what: "translate" });
    try {
      await change(id, "/translate", "POST", { target_lang: to });
    } catch (err) {
      show(before);
      say(id, (err as Error)?.message || t("tr.failed"));
    } finally {
      setBusy(null);
    }
  };

  const writeAgain = async (id: string, path: "/enrich" | "/reconstruct") => {
    setOpen(null);
    setBusy({ id, what: "write" });
    if (path === "/enrich") await attempt(id, change(id, path, "POST"));
    else await change(id, path, "POST").catch(() => say(id, t("meet.failed")));
    setBusy(null);
  };

  const exportAs = async (format: string) => {
    if (!m) return;
    setOpen(null);
    try {
      // The file holds the original and the translation on screen.
      if (lang !== ORIGINAL) await change(m.id, "/translate", "POST", { target_lang: lang });
      const file = await apiFetch<{ filename: string; mime_type: string; content: string; saved_path?: string }>(
        `/api/conferences/${m.id}/export`,
        {
          method: "POST",
          body: JSON.stringify({
            export_format: format,
            include_timestamps: true,
            lang_mode: lang === ORIGINAL ? "original" : "bilingual",
            include_compacted: true,
            include_full: true,
          }),
        }
      );
      const url = URL.createObjectURL(new Blob([file.content], { type: file.mime_type || "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = file.filename;
      link.click();
      URL.revokeObjectURL(url);
      if (file.saved_path) say(m.id, t("exp.savedIn", { path: file.saved_path }));
    } catch (err) {
      say(m.id, (err as Error)?.message || t("meet.failed"));
    }
  };

  const rename = (name: string) => {
    if (open?.kind !== "who" || !m) return;
    const old = open.line.speaker;
    const clean = name.trim();
    setOpen(null);
    if (!clean || clean === old || clean === speakerName(old, t)) return;
    if (only === old) setOnly(clean);
    void attempt(m.id, change(m.id, "", "PUT", { rename_speaker: { old, new: clean } }));
  };
  /** Only what changes in the line is sent: another correction may still be on its way. */
  const saveLine = (line: { id: string } & Partial<ConferenceSegment>) => {
    if (!m) return;
    const { id } = m;
    p.onReplace({ ...m, segments: m.segments.map((s) => (s.id === line.id ? { ...s, ...line } : s)) });
    void change(id, "", "PUT", { line }).catch(async (err: Error) => {
      say(id, err?.message || t("meet.failed"));
      await change(id, "", "GET").catch(() => {});
    });
  };

  const onWho = useCallback((line: ConferenceSegment, at: HTMLElement) => {
    setOpen((o) => (o?.kind === "who" && o.line.id === line.id ? null : { kind: "who", at, line }));
  }, []);
  const onSeek = useCallback((sec: number) => player.current?.playFrom(sec), []);
  const saveRef = useRef(saveLine);
  saveRef.current = saveLine;
  const langRef = useRef(lang);
  langRef.current = lang;
  const onEdited = useCallback((line: ConferenceSegment, text: string | null) => {
    setEditing(null);
    const clean = text?.trim();
    const shown = langRef.current;
    if (!clean || clean === lineText(line, shown)) return;
    saveRef.current(shown === ORIGINAL ? { id: line.id, text: clean } : { id: line.id, translated_text: clean, translated_lang: shown });
  }, []);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const onTime = useCallback((sec: number | null) => {
    let id: string | null = null;
    if (sec != null) for (const l of linesRef.current) if (l.start_sec <= sec + 0.05) id = l.id;
    setHeard(id);
  }, []);

  /** Opens the full text on the line being said at that second. */
  const jump = (sec: number) => {
    jumpTo.current = sec;
    setFind("");
    setOnly(null);
    setView("full");
  };
  useEffect(() => {
    const sec = jumpTo.current;
    if (sec == null || view !== "full") return;
    jumpTo.current = null;
    const line = [...lines].reverse().find((l) => l.start_sec <= sec + 0.05) || lines[0];
    if (!line) return;
    body.current?.querySelector(`[data-line="${CSS.escape(line.id)}"]`)?.scrollIntoView({ block: "center" });
    setHeard(line.id);
  });

  const who = open?.kind === "who" ? open.line : null;
  const turn = (line: ConferenceSegment) => (
    <Turn
      key={line.id}
      line={line}
      people={people}
      lang={lang}
      find={view === "full" ? find : ""}
      playing={heard === line.id}
      mine={who?.speaker === line.speaker}
      open={who?.id === line.id}
      editing={editing === line.id}
      onWho={onWho}
      onSeek={m?.audio_path && !recording ? onSeek : undefined}
      onEdited={onEdited}
    />
  );

  const languageName = (code: string) => {
    const name = new Intl.DisplayNames([ui], { type: "language" }).of(code) || code;
    return name.charAt(0).toLocaleUpperCase(ui) + name.slice(1);
  };
  const minutes = (sec: number) =>
    new Intl.NumberFormat(ui, { style: "unit", unit: "minute", unitDisplay: "short" }).format(Math.max(1, Math.round(sec / 60)));
  const when = (c: ConferenceItem) => {
    const d = new Date(c.created_at);
    if (Number.isNaN(d.getTime())) return "";
    const day = new Date(d).setHours(0, 0, 0, 0), today = new Date().setHours(0, 0, 0, 0);
    const ago = Math.round((today - day) / 86_400_000);
    const date =
      ago === 0 || ago === 1
        ? new Intl.RelativeTimeFormat(ui, { numeric: "auto" }).format(-ago, "day")
        : new Intl.DateTimeFormat(ui, {
            day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
          }).format(d);
    return `${date.charAt(0).toLocaleUpperCase(ui)}${date.slice(1)}, ${d.toLocaleTimeString(ui, { hour: "2-digit", minute: "2-digit" })}`;
  };
  const facts = (c: ConferenceItem) => `${when(c)} · ${minutes(c.duration_sec)}`;
  const names = (c: ConferenceItem) =>
    new Intl.ListFormat(ui, { type: "unit", style: "short" }).format(peopleOf(c).map((x) => speakerName(x, t)));

  const content = () => {
    if (!m) return null;
    if (recording)
      return (
        <div className="vm-read">{lines.length ? lines.map(turn) : <p className="vm-hint">{t("conf.live.waiting")}</p>}</div>
      );
    if (waiting === "write") return <p className="vm-hint" role="status">{t("meet.refining")}</p>;
    if (empty && view !== "notes")
      return (
        <div className="vm-nothing">
          <p>{t("sum.nothing")}</p>
          <p className="vm-hint">{t("sum.nothingHint")}</p>
          {m.audio_path && (
            <button type="button" className="k-liquid" onClick={() => void writeAgain(m.id, "/reconstruct")}>
              <RefreshCw aria-hidden="true" />
              <span className="k-lab">{t("meet.retranscribe")}</span>
            </button>
          )}
        </div>
      );
    if (waiting === "translate" && conversation) {
      const done = p.progress?.id === m.id && p.progress.total ? p.progress.done / p.progress.total : 0;
      return (
        <p className="vm-hint" role="status">
          {t("tr.into", { lang: languageName(lang) })}
          {done > 0 && ` ${new Intl.NumberFormat(ui, { style: "percent" }).format(done)}`}
        </p>
      );
    }
    const translated = conversation && lang !== ORIGINAL && <p className="vm-hint">{t("tr.done", { lang: languageName(lang) })}</p>;
    if (view === "summary")
      return (
        <>
          {translated}
          <Summary meeting={m} lang={lang} onJump={jump} />
        </>
      );
    if (view === "notes")
      return <Notes key={m.id} meeting={m} onSaved={p.onReplace} onMerged={() => setView("summary")} />;
    if (view === "ask")
      return (
        <Ask
          key={m.id}
          meeting={m}
          who={answerer(p.settings, p.keys, p.ollama)}
          answer={answers[m.id]}
          onAnswer={(a) => {
            kept.answers = { ...kept.answers, [m.id]: a };
            setAnswers(kept.answers);
          }}
          onJump={jump}
        />
      );
    if (view === "side")
      return (
        <>
          {translated}
          <div className="vm-side">
            {rowsOf(m, lang).map((r, i) => (
              <React.Fragment key={i}>
                <div className="vm-short">
                  <p>{r.short}</p>
                </div>
                <div className="vm-long">{r.lines.filter((l) => l.text.trim()).map(turn)}</div>
              </React.Fragment>
            ))}
          </div>
        </>
      );
    const q = find.trim().toLowerCase();
    const shown = lines.filter(
      (l) => (only == null || l.speaker === only) && (!q || `${lineText(l, lang)} ${clock(l.start_sec)}`.toLowerCase().includes(q))
    );
    return (
      <div className="vm-read">
        {translated}
        {only != null && (
          <div className="vm-hint vm-only">
            {t("who.onlyNow", { name: speakerName(only, t) })}
            <button type="button" className="k-liquid k-liquid--sm" onClick={() => setOnly(null)}>
              <span className="k-lab">{t("who.all")}</span>
            </button>
          </div>
        )}
        {shown.length ? shown.map(turn) : <p className="vm-hint">{t("meet.nothingFound")}</p>}
      </div>
    );
  };

  const original = m ? spokenLang(m) : "";
  return (
    <div className="vm">
      <div className="vm-top">
        <h1>{t("conf.title")}</h1>
        {live ? (
          <>
            <span className="vm-dot" aria-hidden="true" />
            <LiveClock since={live.created_at} />
            <MarkButton shortcut={p.markShortcut} />
            <button
              type="button"
              className="k-liquid k-liquid--accent"
              title={t("conf.endHint")}
              disabled={ending}
              onClick={async () => {
                setEnding(true);
                await attempt(live.id, p.onStop());
                setEnding(false);
                setView("summary");
              }}
            >
              <Square aria-hidden="true" />
              <span className="k-lab">{t(ending ? "meet.refining" : "conf.end")}</span>
            </button>
          </>
        ) : (
          <>
            <button type="button" className="k-liquid" aria-expanded={options} onClick={() => setOptions((v) => !v)}>
              <SlidersHorizontal aria-hidden="true" />
              <span className="k-lab">{t("meet.options")}</span>
            </button>
            <button type="button" className="k-liquid k-liquid--accent" onClick={() => void p.onStart().then(() => setOptions(false), () => {})}>
              <Mic aria-hidden="true" />
              <span className="k-lab">{t("meet.start")}</span>
            </button>
          </>
        )}
      </div>

      {options && !live && (
        <Options
          {...p}
          onImported={(id) => {
            setOptions(false);
            setView("summary");
            p.onPick(id);
          }}
        />
      )}

      <div className="vm-cols">
        <nav className="vm-list" aria-label={t("conf.title")}>
          {p.meetings.map((c) => (
            <button
              key={c.id}
              type="button"
              className="vm-item"
              aria-current={c.id === m?.id || undefined}
              title={c.title}
              onClick={() => p.onPick(c.id)}
            >
              <b>{c.title}</b>
              <span>{c.id === live?.id ? t("meet.liveNow") : facts(c)}</span>
              <span>{names(c)}</span>
            </button>
          ))}
        </nav>

        <section className="vm-sheet" aria-label={m?.title}>
          {!m ? (
            <p className="vm-hint vm-nothing">{t("meet.empty")}</p>
          ) : (
            <>
              <header className="vm-head">
                <div className="vm-title">
                  <div>
                    <Title key={m.id} title={m.title} onRename={(title) => void attempt(m.id, change(m.id, "", "PUT", { title }))} />
                    <p title={names(m)}>{recording ? t("meet.liveHint") : `${facts(m)} · ${names(m)}`}</p>
                  </div>
                  {recording ? (
                    <>
                      <WhoSpeaks people={[...new Set([...p.peopleExpected, ...m.participants])]} />
                      <CopyButton small label={t("common.copy")} text={() => window.getSelection()?.toString().trim() || fullText(m, ORIGINAL, t)} />
                    </>
                  ) : (
                    <>
                      {!empty && (
                        <button
                          type="button"
                          className="k-liquid k-liquid--sm"
                          aria-haspopup="menu"
                          aria-expanded={open?.kind === "export"}
                          onClick={(e) => setOpen(open?.kind === "export" ? null : { kind: "export", at: e.currentTarget })}
                        >
                          <Upload aria-hidden="true" />
                          <span className="k-lab">{t("meet.export")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="k-aura k-aura--sm k-aura--icon k-aura--ghost"
                        aria-label={t("meet.more")}
                        title={t("meet.more")}
                        aria-haspopup="menu"
                        aria-expanded={open?.kind === "more"}
                        onClick={(e) => setOpen(open?.kind === "more" ? null : { kind: "more", at: e.currentTarget })}
                      >
                        <Ellipsis aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>
                {!recording && (!empty || view === "notes") && (
                  <div className="vm-bar">
                    <Segmented value={view} options={VIEWS.map((v) => ({ id: v.id, label: t(v.label) }))} onChange={setView} ariaLabel={t("meet.view")} />
                  </div>
                )}
                {!recording && !empty && conversation && (
                  <div className="vm-bar">
                    <KuWheel
                      key={m.id}
                      compact
                      label={t("tr.language")}
                      value={lang}
                      items={[
                        { id: ORIGINAL, name: t("tr.original"), note: original ? languageName(original) : "" },
                        ...MEETING_LANGS.filter((c) => c !== original).map((c) => ({ id: c, name: languageName(c) })),
                      ]}
                      art={
                        <>
                          {original && (
                            <span data-art={ORIGINAL}>
                              <LanguageFlag code={original as SupportedLang} className="ku-flag" />
                            </span>
                          )}
                          {MEETING_LANGS.map((c) => (
                            <span key={c} data-art={c}>
                              <LanguageFlag code={c as SupportedLang} className="ku-flag" />
                            </span>
                          ))}
                        </>
                      }
                      onChange={(id) => void translate(m.id, id)}
                    />
                    {view === "full" && (
                      <label className="vm-search">
                        <Search aria-hidden="true" />
                        <input className="vm-field" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t("meet.find")} aria-label={t("meet.find")} />
                      </label>
                    )}
                    <span className="vm-gap" />
                    <CopyButton
                      label={t(COPY[view] as TranslationKey)}
                      text={() =>
                        view === "summary"
                          ? summaryText(m, lang, t)
                          : view === "full"
                            ? fullText(m, lang, t)
                            : `${summaryText(m, lang, t)}\n\n${fullText(m, lang, t)}`
                      }
                    />
                  </div>
                )}
                {said?.id === m.id && (
                  <p className="vm-hint" role="status">
                    {said.text}
                  </p>
                )}
              </header>
              {view === "side" && !recording && !empty && !waiting && (
                <div className="vm-caps">
                  <span>{t("side.short")}</span>
                  <span>{t("side.long")}</span>
                </div>
              )}
              <div className={`vm-body${who ? " is-naming" : ""}`} ref={body}>
                {content()}
              </div>
              {recording && !follow.following && <BackToLive onClick={follow.resume} />}
              {!recording &&
                (m.audio_path ? (
                  <Player key={m.audio_path} src={m.audio_path} length={m.duration_sec} apiRef={player} onTime={onTime} />
                ) : (
                  <p className="vm-play">{t("meet.noAudio")}</p>
                ))}
              {open?.kind === "who" && (
                <WhoPopover
                  key={open.line.id}
                  meeting={m}
                  line={open.line}
                  at={open.at}
                  people={people}
                  recording={recording}
                  onClose={() => setOpen(null)}
                  onRename={rename}
                  onConfirm={(name) => {
                    setOpen(null);
                    void attempt(
                      m.id,
                      change(m.id, "/confirm-speaker", "POST", { old_speaker: open.line.speaker, new_name: name })
                    );
                  }}
                  onDismiss={(name) =>
                    void attempt(m.id, change(m.id, "/dismiss-speaker-suggestion", "POST", { suggested_name: name, target_speaker: open.line.speaker }))
                  }
                  onListen={() => {
                    setOpen(null);
                    onSeek(open.line.start_sec);
                  }}
                  onOnly={() => {
                    setOnly(open.line.speaker);
                    setView("full");
                  }}
                  onFix={() => {
                    setEditing(open.line.id);
                    setOpen(null);
                  }}
                  onGive={(name) => {
                    const id = open.line.id;
                    setOpen(null);
                    saveLine({ id, speaker: name });
                  }}
                />
              )}
              {open?.kind === "export" && (
                <SheetPopover menu at={open.at} label={t("meet.export")} onClose={() => setOpen(null)}>
                  {FORMATS.map(([id, label]) => (
                    <button key={id} type="button" role="menuitem" className="vm-row" onClick={() => void exportAs(id)}>
                      {t(label)}
                    </button>
                  ))}
                </SheetPopover>
              )}
              {open?.kind === "again" && (
                <SheetPopover key="again" at={open.at} label={t("meet.retranscribe")} onClose={() => setOpen(null)}>
                  <p className="vm-hint">{t("meet.retranscribeSure")}</p>
                  <button type="button" className="vm-row" onClick={() => void writeAgain(m.id, "/reconstruct")}>
                    <RefreshCw aria-hidden="true" />
                    {t("meet.retranscribe")}
                  </button>
                </SheetPopover>
              )}
              {open?.kind === "more" && (
                <SheetPopover menu at={open.at} label={t("meet.more")} onClose={() => setOpen(null)}>
                  {!empty && (
                    <button type="button" role="menuitem" className="vm-row" disabled={Boolean(busy)} onClick={() => void writeAgain(m.id, "/enrich")}>
                      <Sparkles aria-hidden="true" />
                      {t("meet.refine")}
                    </button>
                  )}
                  {m.audio_path && (
                    <button
                      type="button"
                      role="menuitem"
                      className="vm-row"
                      disabled={Boolean(busy)}
                      onClick={() => (lines.length ? setOpen({ kind: "again", at: open.at }) : void writeAgain(m.id, "/reconstruct"))}
                    >
                      <RefreshCw aria-hidden="true" />
                      {t("meet.retranscribe")}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="vm-row is-bad"
                    onClick={() => {
                      setOpen(null);
                      p.onDelete(m);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                    {t("meet.delete")}
                  </button>
                </SheetPopover>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function LiveClock({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="vm-clock">{clock((now - new Date(since).getTime()) / 1000)}</span>;
}

function MarkButton({ shortcut }: { shortcut: string }) {
  const { t } = useI18n();
  const [marked, setMarked] = useState("");
  useEffect(() => {
    if (!marked) return;
    const timer = window.setTimeout(() => setMarked(""), 2000);
    return () => window.clearTimeout(timer);
  }, [marked]);
  return (
    <button
      type="button"
      className="k-liquid"
      title={shortcut ? t("meet.bookmarkHint", { shortcut }) : undefined}
      onClick={async () => {
        const res = await apiFetch<{ bookmark?: { timestamp_sec: number } }>("/api/conferences/bookmark", {
          method: "POST",
          body: JSON.stringify({}),
        }).catch(() => null);
        if (res?.bookmark) setMarked(clock(res.bookmark.timestamp_sec));
      }}
    >
      <Flag aria-hidden="true" />
      <span className="k-lab" role="status">
        {marked ? t("meet.bookmarkedAt", { time: marked }) : t("meet.mark")}
      </span>
    </button>
  );
}

/** Who is heard by the microphone: found by the voice, or said by hand. */
function WhoSpeaks({ people }: { people: string[] }) {
  const { t } = useI18n();
  const [who, setWho] = useState("auto");
  return (
    <KaonaSelect
      value={who}
      aria-label={t("meet.whoSpeaks")}
      title={t("meet.whoSpeaks")}
      align="right"
      onChange={(e) => {
        setWho(e.target.value);
        void apiFetch("/api/conferences/speaker", { method: "POST", body: JSON.stringify({ speaker: e.target.value }) }).catch(() => {});
      }}
    >
      <option value="auto">{t("meet.autoVoice")}</option>
      {people.map((x) => (
        <option key={x} value={x}>
          {speakerName(x, t)}
        </option>
      ))}
    </KaonaSelect>
  );
}

function Title({ title, onRename }: { title: string; onRename: (title: string) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  useEscapeLayer(draft != null, () => {
    cancelled.current = true;
    setDraft(null);
  });
  if (draft == null)
    return (
      <h2>
        <button
          type="button"
          title={t("meet.rename")}
          onClick={() => {
            cancelled.current = false;
            setDraft(title);
          }}
        >
          {title}
        </button>
      </h2>
    );
  return (
    <input
      autoFocus
      className="vm-rename"
      value={draft}
      aria-label={t("meet.rename")}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
      }}
      onBlur={() => {
        const clean = draft.replace(/\s+/g, " ").trim();
        if (!cancelled.current && clean && clean !== title) onRename(clean);
        setDraft(null);
      }}
    />
  );
}

interface WhoProps {
  meeting: ConferenceItem;
  line: ConferenceSegment;
  at: HTMLElement;
  people: string[];
  recording: boolean;
  onClose: () => void;
  onRename: (name: string) => void;
  onConfirm: (name: string) => void;
  onDismiss: (name: string) => void;
  onListen: () => void;
  onOnly: () => void;
  onFix: () => void;
  onGive: (name: string) => void;
}

function WhoPopover(w: WhoProps) {
  const { t } = useI18n();
  const shown = speakerName(w.line.speaker, t);
  const [name, setName] = useState(shown);
  const times = w.meeting.segments.filter((s) => s.speaker === w.line.speaker).length;
  const guess = (w.meeting.compacted_data?.speaker_suggestions || []).find((s) => s.current_speaker === w.line.speaker);
  const clue = guess?.segment_id && w.meeting.segments.find((s) => s.id === guess.segment_id)?.text;
  return (
    <SheetPopover at={w.at} label={t("who.title")} onClose={w.onClose}>
      <div>
        <b>{t("who.title")}</b>
        <small>{t("who.count", { name: shown, n: times })}</small>
      </div>
      <form
        className="vm-name"
        onSubmit={(e) => {
          e.preventDefault();
          w.onRename(name);
        }}
      >
        <input className="vm-field" value={name} onChange={(e) => setName(e.target.value)} aria-label={t("who.name")} />
        <button type="submit" className="k-liquid k-liquid--sm k-liquid--accent">
          <span className="k-lab">{t("who.rename")}</span>
        </button>
      </form>
      {guess && (
        <div className="vm-guess">
          <button type="button" className="vm-row" onClick={() => w.onConfirm(guess.suggested_name)}>
            <Sparkles aria-hidden="true" />
            <span>
              {t("who.probably", { name: guess.suggested_name })}
              {clue && <small>{t("who.heard", { quote: clue.length > 90 ? `${clue.slice(0, 88).trimEnd()}…` : clue })}</small>}
            </span>
          </button>
          <button
            type="button"
            className="k-aura k-aura--sm k-aura--icon k-aura--ghost"
            aria-label={t("meet.sugIgnore")}
            title={t("meet.sugIgnore")}
            onClick={() => w.onDismiss(guess.suggested_name)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      )}
      {!w.recording && (
        <div className="vm-more">
          {w.meeting.audio_path && (
            <button type="button" className="vm-row" onClick={w.onListen}>
              <Play aria-hidden="true" />
              {t("who.listen")}
            </button>
          )}
          <button type="button" className="vm-row" onClick={w.onOnly}>
            <UserRound aria-hidden="true" />
            {t("who.only", { name: shown })}
          </button>
          <button type="button" className="vm-row" onClick={w.onFix}>
            <Pencil aria-hidden="true" />
            {t("who.fix")}
          </button>
          {w.people
            .filter((x) => x !== w.line.speaker)
            .map((x) => (
              <button key={x} type="button" className="vm-row" onClick={() => w.onGive(x)}>
                <ArrowLeftRight aria-hidden="true" />
                {t("who.give", { name: speakerName(x, t) })}
              </button>
            ))}
        </div>
      )}
    </SheetPopover>
  );
}

function Options(p: Props & { onImported: (id: string) => void }) {
  const { t } = useI18n();
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const paste = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const title = p.setup.title.trim();
      const made = await apiFetch<ConferenceItem>("/api/conferences/from-text", {
        method: "POST",
        body: JSON.stringify({
          title: title || t("meet.defaultTitle"),
          title_by_user: Boolean(title),
          participants: p.peopleExpected,
          raw_transcript: text.trim(),
        }),
      });
      await p.refresh();
      p.onImported(made.id);
    } catch (err) {
      setProblem((err as Error)?.message || t("meet.failed"));
      setBusy(false);
    }
  };
  return (
    <div className="vm-setup">
      <label>
        {t("meet.titleLabel")}
        <input className="vm-field" value={p.setup.title} placeholder={t("meet.titlePlaceholder")} onChange={(e) => p.onSetup({ ...p.setup, title: e.target.value })} />
      </label>
      <label>
        {t("meet.expected")}
        <input className="vm-field" value={p.setup.people} placeholder={t("meet.expectedHint")} onChange={(e) => p.onSetup({ ...p.setup, people: e.target.value })} />
      </label>
      <div>
        {t("meet.sound")}
        <KaonaSelect
          aria-label={t("meet.sound")}
          value={p.settings.conference_capture_system_audio === false ? "mic" : "both"}
          onChange={(e) => p.onSetting("conference_capture_system_audio", e.target.value === "both")}
        >
          <option value="both">{t("meet.soundBoth")}</option>
          <option value="mic">{t("meet.soundMic")}</option>
        </KaonaSelect>
      </div>
      <div>
        {t("meet.liveTranslate")}
        <KaonaSelect
          aria-label={t("meet.liveTranslate")}
          value={p.settings.conference_live_translate_to || "fr"}
          onChange={(e) => p.onSetting("conference_live_translate_to", e.target.value)}
        >
          <option value="off">{t("meet.translateOff")}</option>
          <option value="fr">{t("tr.toFr")}</option>
          <option value="en">{t("tr.toEn")}</option>
          <option value="es">{t("tr.toEs")}</option>
          <option value="de">{t("tr.toDe")}</option>
        </KaonaSelect>
      </div>
      <div>
        {t("meet.haveText")}
        <span>
          <button type="button" className="k-liquid k-liquid--sm" aria-expanded={pasting} onClick={() => setPasting((v) => !v)}>
            <FileText aria-hidden="true" />
            <span className="k-lab">{t("meet.import")}</span>
          </button>
        </span>
      </div>
      {p.voices.length > 0 && (
        <div title={t("meet.voiceHint")}>
          {t("meet.knownVoices")}
          <span className="vm-voices">
            {p.voices.map((v) => (
              <span key={v.speaker_name}>
                {v.speaker_name}
                <button
                  type="button"
                  className="k-aura k-aura--sm k-aura--icon k-aura--ghost"
                  aria-label={`${t("meet.voiceForget")} (${v.speaker_name})`}
                  title={t("meet.voiceForget")}
                  onClick={() => p.onForgetVoice(v.speaker_name)}
                >
                  <X aria-hidden="true" />
                </button>
              </span>
            ))}
          </span>
        </div>
      )}
      {pasting && (
        <form className="vm-paste" onSubmit={(e) => void paste(e)}>
          <label>
            {t("meet.pasteTitle")}
            <textarea className="vm-field" rows={5} value={text} placeholder={t("meet.pastePlaceholder")} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="vm-foot">
            <span role="status">{problem}</span>
            <button type="submit" className="k-liquid k-liquid--sm k-liquid--accent" disabled={busy || !text.trim()}>
              <span className="k-lab">{t(busy ? "meet.refining" : "meet.pasteRun")}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
