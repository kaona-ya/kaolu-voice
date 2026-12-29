import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, FileText, Mic, RefreshCw, Search, Sparkles, Users, Volume2, X } from "lucide-react";
import { apiFetch, ENGINE_HTTP, MemoryAskResponse, MemorySearchItem } from "../api";
import { playKaonaSound } from "../kaonaKit";
import { Segmented } from "./Segmented";
import { KaonaCheck } from "./KaonaCheck";
import { useI18n } from "../i18n/I18nContext";
import { useEscapeLayer } from "../escapeLayer";

interface AskMemoryModalProps {
  open: boolean;
  isDark: boolean;
  onClose: () => void;
  onOpenConference?: (confId: string) => void;
  onOpenNotesTab?: () => void;
}

export const AskMemoryModal: React.FC<AskMemoryModalProps> = ({
  open,
  isDark,
  onClose,
  onOpenConference,
  onOpenNotesTab,
}) => {
  const { t } = useI18n();
  
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [query, setQuery] = useState<string>("");
  const [kindFilter, setKindFilter] = useState<"all" | "conference" | "dictation" | "note">("all");
  const [items, setItems] = useState<MemorySearchItem[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [askingAi, setAskingAi] = useState<boolean>(false);
  const [aiResult, setAiResult] = useState<MemoryAskResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [playingAudioUrl, setPlayingAudioUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => inputRef.current?.focus(), 40);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const qs = new URLSearchParams({
          q: query.trim(),
          kind: kindFilter,
          limit: "18",
        });
        const res = await apiFetch<{ items: MemorySearchItem[] }>(`/api/memory/search?${qs.toString()}`);
        if (!cancelled) {
          setItems(res.items || []);
        }
      } catch {
        if (!cancelled) setItems([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 110);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, kindFilter]);

  useEscapeLayer(open, onClose);

  if (!open) return null;

  const handleAskAi = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setAskingAi(true);
    try {
      const res = await apiFetch<MemoryAskResponse>("/api/memory/ask", {
        method: "POST",
        body: JSON.stringify({ question: q, kind_filter: kindFilter }),
      });
      setAiResult(res);
    } catch (err: any) {
      setAiResult({
        ok: false,
        question: q,
        answer: err?.message || t("ask.failed"),
        provider: "Erreur",
        latency_ms: 0,
        sources: [],
      });
    } finally {
      setAskingAi(false);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    await navigator.clipboard.writeText(text);
    playKaonaSound("copy");
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  const kindBadge = (k: string) => {
    if (k === "conference")
      return {
        label: t("ask.meeting"),
        cls: "bg-[#68bdb0]/20 text-[#9fd9cf] border-[#68bdb0]/35",
        Icon: Users,
      };
    if (k === "note")
      return {
        label: t("ask.note"),
        cls: "bg-amber-400/20 text-amber-200 border-amber-400/35",
        Icon: FileText,
      };
    return {
      label: t("ask.dictation"),
      cls: "bg-(--kg-tint)/20 text-[#dfd0ff] border-(--kg-tint)/35",
      Icon: Mic,
    };
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[95] flex items-start justify-center pt-[7vh] px-4 bg-black/55"
    >
      <div
        style={{
          backdropFilter: "blur(28px) saturate(180%)",
          WebkitBackdropFilter: "blur(28px) saturate(180%)",
        }}
                data-glass-pane=""
        role="dialog"
        aria-modal="true"
        aria-label={t("nav.askMemory")}
        className={`w-full max-w-3xl rounded-3xl border shadow-[0_28px_80px_rgba(0,0,0,0.65)] overflow-hidden flex flex-col max-h-[82vh] ${
          isDark
            ? "bg-[#11131d]/88 border-(--kg-tint)/35 text-[#f4f5fa]"
            : "bg-[#fcfbf9]/92 border-white/15 text-[#14151a]"
        }`}
      >
        {/* Top Search & Ask Input Bar */}
        <form onSubmit={handleAskAi} className="p-4 border-b border-white/10 space-y-3">
          <div className="flex items-center gap-2.5">
            <label className="k-searchfield">
              <Search className="w-4 h-4 text-(--kg-tint-ink) shrink-0" aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (!e.target.value.trim()) setAiResult(null);
                }}
                placeholder={
                  t("ask.placeholder")
                }
                aria-label={t("ask.label")}
              />
            </label>
            {query.trim().length > 1 && (
              <button
                type="submit"
                disabled={askingAi}
                className="k-liquid k-liquid--sm flex items-center gap-1.5 cursor-pointer shrink-0 transition k-liquid--accent"
              >
                {askingAi ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span className="k-lab">{askingAi ? (t("ask.thinking")) : t("ask.run")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="k-aura k-aura--sm k-aura--icon k-aura--ghost cursor-pointer"
              title={t("common.close")}
              aria-label={t("common.close")}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Filter Pills */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Segmented<typeof kindFilter>
              ariaLabel={t("ask.kind")}
              value={kindFilter}
              options={[
                { id: "all", label: t("ask.all") },
                { id: "conference", label: t("ask.meetings"), title: t("ask.meetings") },
                { id: "dictation", label: t("ask.dictations"), title: t("ask.dictations") },
                { id: "note", label: t("ask.notes") },
              ]}
              onChange={setKindFilter}
            />
            <span className="text-note font-mono opacity-60">
              {searching ? "…" : t("ask.count", { n: items.length })}
            </span>
          </div>
        </form>

        {/* Scrollable Answer + Sources Feed */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {aiResult && (
            <div className="p-4 rounded-2xl border border-(--kg-tint)/40 bg-(--kg-tint)/[0.09] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#e6d8ff]">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Kaolu Memory • {aiResult.provider}</span>
                  <span className="font-mono text-note opacity-70">{aiResult.latency_ms} ms</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(aiResult.answer, "ai_answer")}
                  className="k-liquid k-liquid--sm flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === "ai_answer" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span className="k-lab">{copiedKey === "ai_answer" ? (t("common.copied")) : t("common.copy")}</span>
                </button>
              </div>
              <div className="text-xs leading-relaxed whitespace-pre-wrap select-text">
                {aiResult.answer}
              </div>
            </div>
          )}

          {playingAudioUrl && (
            <div className="p-2.5 rounded-2xl bg-black/30 border border-white/15 flex items-center gap-3">
              <Volume2 className="w-4 h-4 text-[#68bdb0] shrink-0" />
              <audio src={`${ENGINE_HTTP}${playingAudioUrl}`} controls autoPlay className="h-8 flex-1" />
              <button
                type="button"
                onClick={() => setPlayingAudioUrl(null)}
                className="text-xs opacity-70 hover:opacity-100 px-2 cursor-pointer"
              >
                ×
              </button>
            </div>
          )}

          {items.length === 0 && !searching ? (
            <div className="py-10 text-center text-xs opacity-65">
              {t("ask.none")}
            </div>
          ) : (
            <div className="space-y-2">
              {items.map((it, idx) => {
                const b = kindBadge(it.kind);
                const Icon = b.Icon;
                return (
                  <div
                    key={it.doc_key}
                    className={`p-3 rounded-2xl border transition ${
                      isDark
                        ? "bg-white/[0.03] hover:bg-white/[0.06] border-white/10"
                        : "bg-white/[0.02] hover:bg-white/[0.05] border-white/10"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-note font-mono opacity-55">#{idx + 1}</span>
                        <span className="k-state">
                          {b.label}
                        </span>
                        <span className="k-count">
                          {it.device_badge}
                        </span>
                        <span className="text-xs font-semibold truncate max-w-[240px]">{it.title}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className="text-note font-mono opacity-60">{it.date_label}</span>
                        {it.audio_url && (
                          <button
                            type="button"
                            onClick={() => setPlayingAudioUrl(it.audio_url || null)}
                            className="k-liquid k-liquid--sm flex items-center gap-1 cursor-pointer k-liquid--accent"
                            title={t("ask.listen")}
                          >
                            <Volume2 className="w-3 h-3" />
                            <span className="k-lab">{t("common.listen")}</span>
                          </button>
                        )}
                        {it.kind === "conference" && onOpenConference && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenConference(it.source_id);
                              onClose();
                            }}
                            className="k-liquid k-liquid--sm flex items-center gap-1 cursor-pointer"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span className="k-lab">{t("common.open")}</span>
                          </button>
                        )}
                        {it.kind === "note" && onOpenNotesTab && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenNotesTab();
                              onClose();
                            }}
                            className="k-liquid k-liquid--sm flex items-center gap-1 cursor-pointer"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span className="k-lab">{t("common.open")}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopy(it.full_text, it.doc_key)}
                          className="k-liquid k-liquid--sm cursor-pointer"
                        >
                          {copiedKey === it.doc_key ? <KaonaCheck className="w-3.5 h-3.5 text-[#68bdb0]" /> : t("common.copy")}
                        </button>
                      </div>
                    </div>
                    <p className="text-xs leading-relaxed opacity-85 line-clamp-3 select-text whitespace-pre-wrap">
                      {it.snippet}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AskMemoryModal;
