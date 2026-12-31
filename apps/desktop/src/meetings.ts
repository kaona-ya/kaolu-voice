import type { ConferenceCompactedData, ConferenceItem, ConferenceSegment } from "./api";
import { speakerName } from "./i18n/speakerName";
import type { useI18n } from "./i18n/I18nContext";

export type Translate = ReturnType<typeof useI18n>["t"];

/** Languages the engine translates a meeting into. */
export const MEETING_LANGS = ["en", "fr", "es", "de", "it", "pt", "ja"];
export const ORIGINAL = "original";

/** « 04:05 », also past an hour (« 72:10 »), as the summaries write it. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** The language most lines were spoken in, "" when the engine could not tell. */
export function spokenLang(m: ConferenceItem): string {
  const count = new Map<string, number>();
  for (const s of m.segments) if (s.detected_lang) count.set(s.detected_lang, (count.get(s.detected_lang) || 0) + s.text.length);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

function translatedLine(s: ConferenceSegment, lang: string): string | null | undefined {
  return s.translations?.[lang] || (s.translated_lang === lang ? s.translated_text : null);
}

/** The line in the language shown; in the original as long as it is not translated. */
export function lineText(s: ConferenceSegment, lang: string): string {
  return (lang !== ORIGINAL && translatedLine(s, lang)) || s.text;
}

type Summary = Pick<
  ConferenceCompactedData,
  "context_overview" | "ai_deep_synthesis" | "key_points" | "action_items" | "by_speaker" | "compacted_turns"
>;

export function summaryIn(m: ConferenceItem, lang: string): Summary {
  const data = m.compacted_data || {};
  return (lang !== ORIGINAL && data.translations?.[lang]) || data;
}

/** Everything of the meeting is already in this language. */
export function isTranslated(m: ConferenceItem, lang: string): boolean {
  return (
    lang === ORIGINAL ||
    (Boolean(m.compacted_data?.translations?.[lang]) && m.segments.every((s) => !s.text.trim() || translatedLine(s, lang)))
  );
}

/** A summary written by a language model. Without one, the engine only picks sentences of the text. */
export function writtenByAi(m: ConferenceItem): boolean {
  const d = m.compacted_data || {};
  return Boolean(d.ai_summary || d.ai_deep_synthesis || m.compacted_summary?.startsWith("# "));
}

/** Those who speak, in order; those expected while nobody has spoken yet. */
export function peopleOf(m: ConferenceItem): string[] {
  const heard = [...new Set(m.segments.map((s) => s.speaker))];
  return heard.length ? heard : m.participants || [];
}

/** The engine names people « Vous » and « Interlocuteur 2 » in its texts until they are renamed. */
export function named(text: string, t: Translate): string {
  return text
    .replace(/\bInterlocuteur (\d+)\b/g, (_, n) => t("meet.speakerN", { n }))
    .replace(/\*\*Vous\*\*/g, `**${t("meet.you")}**`);
}

export interface Row {
  start: number;
  short: string;
  lines: ConferenceSegment[];
}

/** The short version beside the lines it sums up. */
export function rowsOf(m: ConferenceItem, lang: string): Row[] {
  const parts = [...(summaryIn(m, lang).compacted_turns || m.compacted_data?.compacted_turns || [])]
    .map((p) => ({ start: p.start_sec ?? p.timestamp_sec ?? 0, short: p.text }))
    .sort((a, b) => a.start - b.start);
  if (!parts.length) return m.segments.length ? [{ start: 0, short: "", lines: m.segments }] : [];
  const rows: Row[] = parts.map((p) => ({ ...p, lines: [] }));
  let at = 0;
  for (const line of m.segments) {
    while (at + 1 < rows.length && rows[at + 1].start <= line.start_sec) at++;
    rows[at].lines.push(line);
  }
  // A part without a line of its own joins the one before.
  const out: Row[] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (last && (!row.lines.length || !last.lines.length)) {
      last.short = `${last.short} ${row.short}`.trim();
      last.lines.push(...row.lines);
    } else out.push(row);
  }
  return out;
}

const plain = (text: string) => text.replace(/\*\*/g, "");

export function summaryText(m: ConferenceItem, lang: string, t: Translate): string {
  const s = summaryIn(m, lang);
  const list = (items?: string[]) => (items || []).map((x) => `- ${x}`).join("\n");
  return [
    writtenByAi(m) ? s.context_overview || s.ai_deep_synthesis : "",
    s.key_points?.length ? `${t("sum.key")}\n${list(s.key_points)}` : "",
    s.action_items?.length ? `${t("sum.actions")}\n${list(s.action_items)}` : "",
    m.granola_summary ? `${t("mn.result")}\n${m.granola_summary}` : "",
  ]
    .filter(Boolean)
    .map((x) => plain(named(x as string, t)))
    .join("\n\n");
}

export function fullText(m: ConferenceItem, lang: string, t: Translate): string {
  return m.segments
    .filter((s) => s.text.trim())
    .map((s) => `${speakerName(s.speaker, t)} (${clock(s.start_sec)}): ${lineText(s, lang).trim()}`)
    .join("\n");
}

/** Lines that hold the words of a question, the closest first. */
export function findWords(m: ConferenceItem, question: string, lang: string): ConferenceSegment[] {
  const fold = (x: string) => x.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  const words = (fold(question).match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 3 || /[^\u0000-\u024f]/.test(w));
  return m.segments
    .map((s) => ({ s, score: words.filter((w) => fold(`${s.speaker} ${s.text} ${lineText(s, lang)}`).includes(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.s)
    .sort((a, b) => a.start_sec - b.start_sec);
}

// Same order as the engine (llm_polish.py, generate_structured_text): the chosen service, then the others that have a key.
const SERVICES = [
  { id: "gemini", key: "GEMINI_API_KEY", ai: "Gemini", company: "Google" },
  { id: "deepseek", key: "DEEPSEEK_API_KEY", ai: "DeepSeek", company: "DeepSeek" },
  { id: "claude", key: "ANTHROPIC_API_KEY", ai: "Claude", company: "Anthropic" },
  { id: "xai", key: "XAI_API_KEY", ai: "Grok", company: "xAI" },
  { id: "openai", key: "OPENAI_API_KEY", ai: "OpenAI", company: "OpenAI" },
];

export interface Answerer {
  kind: "cloud" | "local" | "words";
  ai: string;
  company: string;
  /** Companies that receive the text when the first one does not answer. */
  others: string[];
}

/** Who answers a question about a meeting, and who may receive its text. */
export function answerer(
  settings: Record<string, unknown>,
  keys: Record<string, { configured: boolean } | undefined>,
  ollama: boolean
): Answerer {
  const chosen = String(settings.llm_provider || "gemini").toLowerCase();
  const ready = settings.strict_local_only ? [] : SERVICES.filter((s) => keys[s.key]?.configured);
  ready.sort((a, b) => Number(b.id === chosen) - Number(a.id === chosen));
  if (ollama && (chosen === "ollama" || !ready.length)) return { kind: "local", ai: "", company: "", others: ready.map((s) => s.company) };
  if (!ready.length) return { kind: "words", ai: "", company: "", others: [] };
  return { kind: "cloud", ai: ready[0].ai, company: ready[0].company, others: ready.slice(1).map((s) => s.company) };
}
