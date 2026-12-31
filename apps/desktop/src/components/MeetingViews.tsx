import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, Cloud, Copy, Flag, Monitor, Search, Sparkles } from "lucide-react";
import { apiFetch, type ConferenceItem } from "../api";
import { useI18n, type TranslationKey } from "../i18n/I18nContext";
import { speakerName } from "../i18n/speakerName";
import { clock, findWords, lineText, named, peopleOf, summaryIn, writtenByAi, ORIGINAL, type Answerer } from "../meetings";
import { colourOf, List, Written } from "./MeetingParts";

export function Summary({ meeting, lang, onJump }: { meeting: ConferenceItem; lang: string; onJump: (sec: number) => void }) {
  const { t } = useI18n();
  const s = summaryIn(meeting, lang);
  const people = peopleOf(meeting);
  const marks = meeting.compacted_data?.bookmarks || [];
  const ai = writtenByAi(meeting);
  const say = (x: string) => named(x, t);
  /** The line being said when the moment was marked. */
  const lineAt = (sec: number) => [...meeting.segments].reverse().find((l) => l.start_sec <= sec) || meeting.segments[0];
  return (
    <div className="vm-read">
      {ai ? s.context_overview && <p className="vm-lead">{say(s.context_overview)}</p> : <p className="vm-hint">{t("sum.noAi")}</p>}
      {s.ai_deep_synthesis && <Written text={s.ai_deep_synthesis} onTime={onJump} />}
      {Boolean(s.key_points?.length) && (
        <>
          <h3>{t("sum.key")}</h3>
          <List items={(s.key_points || []).map(say)} />
        </>
      )}
      {Boolean(s.action_items?.length) && (
        <>
          <h3>{t("sum.actions")}</h3>
          <List todo items={(s.action_items || []).map(say)} />
        </>
      )}
      {ai && Object.keys(s.by_speaker || {}).length > 0 && (
        <>
          <h3>{t("sum.byPerson")}</h3>
          <dl className="vm-people">
            {Object.entries(s.by_speaker || {}).map(([who, said]) => (
              <React.Fragment key={who}>
                <dt style={colourOf(who, people)}>{speakerName(who, t)}</dt>
                <dd>{said.map(say).join(" ")}</dd>
              </React.Fragment>
            ))}
          </dl>
        </>
      )}
      {marks.length > 0 && (
        <>
          <h3>{t("sum.marks")}</h3>
          {marks.map((b) => {
            const line = lineAt(b.timestamp_sec);
            return (
              <button key={b.id} type="button" className="vm-row is-mark" onClick={() => onJump(b.timestamp_sec)}>
                <Flag aria-hidden="true" />
                <span className="vm-when">{clock(b.timestamp_sec)}</span>
                <span className="vm-cut">{line ? lineText(line, lang) : b.note}</span>
              </button>
            );
          })}
        </>
      )}
      {meeting.granola_summary && (
        <>
          <h3>{t("mn.result")}</h3>
          <Written text={meeting.granola_summary} onTime={onJump} />
        </>
      )}
    </div>
  );
}

interface NotesProps {
  meeting: ConferenceItem;
  onSaved: (m: ConferenceItem) => void;
  onMerged: () => void;
}

const SAVE_AFTER_MS = 900;

/** Saved as it is typed; mounted again for each meeting. */
export function Notes({ meeting, onSaved, onMerged }: NotesProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(meeting.human_notes || "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const saved = useRef(meeting.human_notes || "");
  const latest = useRef(draft);
  latest.current = draft;

  const save = useRef(async () => {});
  save.current = async () => {
    const text = latest.current;
    if (text === saved.current) return;
    const before = saved.current;
    saved.current = text;
    try {
      onSaved(
        await apiFetch<ConferenceItem>(`/api/conferences/${meeting.id}/human-notes`, {
          method: "PUT",
          body: JSON.stringify({ human_notes: text }),
        })
      );
      setProblem("");
    } catch {
      saved.current = before;
      setProblem(t("mn.saveFailed"));
    }
  };
  useEffect(() => {
    const timer = window.setTimeout(() => void save.current(), SAVE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [draft]);
  // Another page is opened before the delay.
  useEffect(() => () => void save.current(), []);

  const merge = async () => {
    const before = saved.current;
    setBusy(true);
    setProblem("");
    try {
      saved.current = draft;
      onSaved(
        await apiFetch<ConferenceItem>(`/api/conferences/${meeting.id}/hybrid-notes`, {
          method: "POST",
          body: JSON.stringify({ human_notes: draft }),
        })
      );
      onMerged();
    } catch (err) {
      saved.current = before;
      await save.current();
      setProblem((err as Error)?.message || t("mn.failed"));
      setBusy(false);
    }
  };

  return (
    <div className="vm-read">
      <textarea
        className="vm-field vm-notes"
        value={draft}
        readOnly={busy}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={t("mn.write")}
        aria-label={t("meet.viewNotes")}
      />
      <div className="vm-foot">
        <span role="status">{problem || t("mn.auto")}</span>
        <CopyButton small text={() => draft} label={t("meet.copyNotes")} disabled={!draft.trim()} />
        <button type="button" className="k-liquid k-liquid--sm" onClick={() => void merge()} disabled={busy || !draft.trim()}>
          <Sparkles aria-hidden="true" />
          <span className="k-lab">{t(busy ? "mn.merging" : "mn.add")}</span>
        </button>
      </div>
    </div>
  );
}

export function CopyButton({ text, label, small, disabled }: { text: () => string; label: string; small?: boolean; disabled?: boolean }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(false), 1400);
    return () => window.clearTimeout(timer);
  }, [done]);
  return (
    <button
      type="button"
      className={`k-liquid${small ? " k-liquid--sm" : ""}`}
      title={small ? undefined : label}
      disabled={disabled}
      // A selection stays while the button is pressed.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => void navigator.clipboard.writeText(text()).then(() => setDone(true), () => {})}
    >
      <Copy aria-hidden="true" />
      <span className="k-lab" role="status">
        {done ? (
          t("meet.copiedDone")
        ) : small ? (
          label
        ) : (
          <>
            <span className="vm-wide">{label}</span>
            <span className="vm-narrow">{t("common.copy")}</span>
          </>
        )}
      </span>
    </button>
  );
}

export interface Answer {
  text: string;
  /** Who answered, in words. */
  by: string;
  question: string;
  lines?: { sec: number; who: string; text: string }[];
}

interface AskProps {
  meeting: ConferenceItem;
  who: Answerer;
  answer: Answer | undefined;
  onAnswer: (a: Answer) => void;
  onJump: (sec: number) => void;
}

const QUICK: [TranslationKey, TranslationKey][] = [
  ["qa.short", "qa.shortQ"],
  ["qa.actions", "qa.actionsQ"],
  ["qa.message", "qa.messageQ"],
];
/** What the engine names as the provider when no model answered (engine/main.py, ask_conference_question). */
const ENGINE_SEARCH = "Recherche locale";

export function Ask({ meeting, who, answer, onAnswer, onJump }: AskProps) {
  const { t, lang } = useI18n();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const either = (names: string[]) => new Intl.ListFormat(lang, { type: "disjunction" }).format(names);

  const search = (q: string, failed: boolean): Answer => {
    const lines = findWords(meeting, q, ORIGINAL);
    return {
      question: q,
      by: t(failed ? "ask.failed" : "ask.byWords"),
      text: lines.length ? "" : t("ask.nothing"),
      lines: lines.map((l) => ({ sec: l.start_sec, who: speakerName(l.speaker, t), text: l.text })),
    };
  };
  const ask = async (shown: string, q = shown) => {
    if (!q.trim() || busy) return;
    if (who.kind === "words") return onAnswer(search(q, false));
    setBusy(true);
    try {
      const res = await apiFetch<{ answer: string; provider: string }>(`/api/conferences/${meeting.id}/ask`, {
        method: "POST",
        body: JSON.stringify({ question: q }),
      });
      const ai = res.provider.replace(/\s*\([^)]*\)$/, "");
      if (!res.answer || ai.startsWith(ENGINE_SEARCH)) onAnswer(search(q, true));
      else onAnswer({ question: shown, text: res.answer, by: /ollama/i.test(ai) ? t("ask.byLocal") : t("ask.by", { ai }) });
    } catch {
      onAnswer(search(q, true));
    } finally {
      setBusy(false);
    }
  };

  const Icon = { cloud: Cloud, local: Monitor, words: Search }[who.kind];
  const title = { cloud: t("ask.cloud", { ai: who.ai }), local: t("ask.local"), words: t("ask.words") }[who.kind];
  const where = {
    cloud: [t("ask.cloudSub", { company: who.company }), who.others.length ? t("ask.cloudElse", { names: either(who.others) }) : ""],
    local: [who.others.length ? t("ask.localElse", { names: either(who.others) }) : t("ask.localSub")],
    words: [t("ask.wordsSub")],
  }[who.kind];

  return (
    <div className="vm-read">
      <div className="vm-answerer">
        <Icon aria-hidden="true" />
        <div>
          {title}
          <small>{where.filter(Boolean).join(" ")}</small>
        </div>
      </div>
      <form
        className="vm-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <input
          className="vm-field"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t("qa.placeholder")}
          aria-label={t("qa.title")}
        />
        <button type="submit" className="k-liquid k-liquid--accent" disabled={busy || !question.trim()}>
          <span className="k-lab">{t("meet.askSend")}</span>
        </button>
      </form>
      {who.kind !== "words" && (
        <div className="vm-quick">
          {QUICK.map(([label, q]) => (
            <button key={label} type="button" className="k-liquid k-liquid--sm" disabled={busy} onClick={() => void ask(t(label), t(q))}>
              <span className="k-lab">{t(label)}</span>
            </button>
          ))}
        </div>
      )}
      <div aria-live="polite">
        {busy ? (
          <p className="vm-hint vm-answer">{t("ask.thinking")}</p>
        ) : (
          answer && (
            <div className="vm-answer">
              <h3>{answer.question}</h3>
              {answer.text && <Written text={answer.text} onTime={onJump} />}
              {answer.lines?.map((l) => (
                <button key={l.sec} type="button" className="vm-row is-found" onClick={() => onJump(l.sec)}>
                  <span className="vm-when">{clock(l.sec)}</span>
                  <span>
                    <b>{l.who}</b> {l.text}
                  </span>
                </button>
              ))}
              <p className="vm-hint">{answer.by}</p>
            </div>
          )
        )}
      </div>
    </div>
  );
}

const NEAR_BOTTOM = 28;

/** Follows the end of the text, unless the reader went back or selected something. */
export function useFollow(box: React.RefObject<HTMLElement | null>, on: boolean, length: number) {
  const [following, setFollowing] = useState(true);
  const stick = useRef(true);
  const selecting = () => {
    const sel = window.getSelection();
    return Boolean(sel && !sel.isCollapsed && box.current?.contains(sel.anchorNode));
  };
  useEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const scrolled = () => {
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM;
      setFollowing(stick.current);
    };
    el.addEventListener("scroll", scrolled, { passive: true });
    return () => el.removeEventListener("scroll", scrolled);
  }, [box, on]);
  useLayoutEffect(() => {
    if (on && stick.current && !selecting() && box.current) box.current.scrollTop = box.current.scrollHeight;
  });
  const resume = () => {
    stick.current = true;
    setFollowing(true);
    box.current?.scrollTo({ top: box.current.scrollHeight });
  };
  return { following: following || length === 0, resume };
}

export function BackToLive({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="k-liquid k-liquid--sm vm-back" onClick={onClick}>
      <ArrowDown aria-hidden="true" />
      <span className="k-lab">{t("conf.live.follow")}</span>
    </button>
  );
}
