import React, { useEffect, useMemo, useState } from "react";
import { apiFetch, type HistoryEntry } from "../api";
import { IS_WIN } from "../platform";
import { useI18n } from "../i18n/I18nContext";
import type { TranslationKey } from "../i18n/translations";
import { KaonaToggleCheckbox } from "./KaonaMotionKit";
import { KaonaSelect } from "./KaonaSelect";
import { Segmented } from "./Segmented";
import {
  type CleanupMode,
  type ProcessingKind,
  LOCAL_PROFILE,
  PROFILE_BACKUP_KEY,
  processingKind,
  profileApplied,
  profileBackup,
  restoreUpdates,
} from "../localDictation";

const KIND_LABEL: Record<ProcessingKind, TranslationKey> = {
  rules: "settings.localDict.kindRules",
  model: "settings.localDict.kindModel",
  rejected: "settings.localDict.kindRejected",
  fallback: "settings.localDict.kindFallback",
  other: "settings.localDict.kindOther",
};

interface PendingVariant {
  original: string;
  corrected: string;
  confirmations: number;
  /** "counting" until two dictations agree, then "pending" while it waits for validation. */
  status?: "counting" | "pending";
  reason?: string;
}

type VariantMode = "auto" | "manual" | "off";

interface Props {
  isDark: boolean;
  bgCard: string;
  bgSubtle: string;
  textPrimary: string;
  textSecondary: string;
  btnPrimary: string;
  btnSecondary: string;
  settings: Record<string, any>;
  ollamaStatus: { available?: boolean; models?: string[] } | null;
  /** Changes whenever the history list reloads; the card then reads the latest unfiltered entry. */
  historyRevision: string;
  /** Changes whenever a learned variant may have changed. */
  learnedRevision?: string;
  onUpdateSetting: (key: string, value: any) => void;
  onUpdateSettings: (updates: Record<string, any>) => Promise<void>;
}

export const LocalDictationCard: React.FC<Props> = ({
  isDark,
  bgCard,
  bgSubtle,
  textPrimary,
  textSecondary,
  btnPrimary,
  btnSecondary,
  settings,
  ollamaStatus,
  historyRevision,
  learnedRevision,
  onUpdateSetting,
  onUpdateSettings,
}) => {
  const { t } = useI18n();
  const textWarn = isDark ? "text-[#ffb74d]" : "text-amber-700";
  const [hasBackup, setHasBackup] = useState(() => {
    try {
      return Boolean(localStorage.getItem(PROFILE_BACKUP_KEY));
    } catch {
      return false;
    }
  });

  const mode: CleanupMode = ["instant", "smart", "always"].includes(settings.dictation_cleanup)
    ? settings.dictation_cleanup
    : "smart";
  const models = ollamaStatus?.models || [];
  const chosenModel: string = settings.ollama_model || "";
  const usesOllama = settings.llm_provider === "ollama" || Boolean(settings.strict_local_only);
  const modelMissing = usesOllama && Boolean(chosenModel) && !models.includes(chosenModel);
  const modelOptions = useMemo(
    () => (chosenModel && !models.includes(chosenModel) ? [chosenModel, ...models] : models),
    [chosenModel, models],
  );
  const applied = profileApplied(settings);

  const applyProfile = async () => {
    try {
      if (!localStorage.getItem(PROFILE_BACKUP_KEY)) {
        localStorage.setItem(PROFILE_BACKUP_KEY, JSON.stringify(profileBackup(settings)));
      }
    } catch {}
    setHasBackup(true);
    await onUpdateSettings({ ...LOCAL_PROFILE });
  };

  const restoreProfile = async () => {
    let backup: Record<string, any> | null = null;
    try {
      backup = JSON.parse(localStorage.getItem(PROFILE_BACKUP_KEY) || "null");
    } catch {
      backup = null;
    }
    if (backup) await onUpdateSettings(restoreUpdates(backup));
    try {
      localStorage.removeItem(PROFILE_BACKUP_KEY);
    } catch {}
    setHasBackup(false);
  };

  const [latestEntry, setLatestEntry] = useState<HistoryEntry | null>(null);
  useEffect(() => {
    let alive = true;
    apiFetch<HistoryEntry[]>("/api/history?limit=1")
      .then((rows) => {
        if (alive) setLatestEntry(Array.isArray(rows) && rows.length ? rows[0] : null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [historyRevision]);

  const [pending, setPending] = useState<PendingVariant[]>([]);
  const [learnedCount, setLearnedCount] = useState(0);
  const loadPending = () =>
    apiFetch<{ pending?: PendingVariant[]; learned?: unknown[] }>("/api/learned-variants")
      .then((res) => {
        setPending(Array.isArray(res?.pending) ? res.pending : []);
        setLearnedCount(Array.isArray(res?.learned) ? res.learned.length : 0);
      })
      .catch(() => setPending([]));
  useEffect(() => {
    loadPending();
  }, [historyRevision, learnedRevision]);

  const forgetPending = async (original?: string) => {
    const query = original ? `?original=${encodeURIComponent(original)}` : "";
    await apiFetch(`/api/learned-variants${query}`, { method: "DELETE" }).catch(() => null);
    loadPending();
  };
  const decide = async (original: string, verdict: "approve" | "reject") => {
    await apiFetch(`/api/learned-variants/${verdict}`, {
      method: "POST",
      body: JSON.stringify({ original }),
    }).catch(() => null);
    loadPending();
  };
  const variantMode: VariantMode = ["auto", "manual", "off"].includes(settings.variant_learning)
    ? settings.variant_learning
    : "auto";
  const counting = pending.filter((p) => p.status !== "pending");
  const toReview = pending.filter((p) => p.status === "pending");
  const reasonLabel = (reason?: string) =>
    reason ? t(`settings.localDict.reason.${reason}` as TranslationKey) : "";

  const kind = latestEntry ? processingKind(latestEntry) : null;

  return (
    <div className={`p-5 rounded-2xl border space-y-4 ${bgCard}`} data-testid="local-dictation-card">
      <div className="space-y-1">
        <h3 className={`text-sm font-semibold ${textPrimary}`}>{t("settings.localDict.title")}</h3>
        <p className={`text-note leading-snug ${textSecondary}`}>{t("settings.localDict.desc")}</p>
      </div>

      <div className="space-y-1.5">
        <div className={`text-note font-medium ${textSecondary}`}>{t("settings.localDict.cleanup")}</div>
        <Segmented<CleanupMode>
          value={mode}
          ariaLabel={t("settings.localDict.cleanup")}
          onChange={(id) => onUpdateSetting("dictation_cleanup", id)}
          options={[
            { id: "instant", label: t("settings.localDict.instant"), title: t("settings.localDict.instantDesc") },
            { id: "smart", label: t("settings.localDict.smart"), title: t("settings.localDict.smartDesc") },
            { id: "always", label: t("settings.localDict.always"), title: t("settings.localDict.alwaysDesc") },
          ]}
        />
        <p className={`text-note leading-snug ${textSecondary}`}>
          {t(`settings.localDict.${mode}Desc` as TranslationKey)}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
            {t("settings.localDict.ollamaModel")}
          </label>
          <KaonaSelect
            value={chosenModel}
            onChange={(e) => onUpdateSetting("ollama_model", e.target.value)}
            disabled={!modelOptions.length}
            className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
          >
            {!modelOptions.length && <option value="">{t("settings.localDict.noOllama")}</option>}
            {modelOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </KaonaSelect>
          {modelMissing && (
            <p className={`text-note mt-1 ${textWarn}`} role="status">
              {t("settings.localDict.modelMissing", { model: chosenModel })}
            </p>
          )}
        </div>

        {IS_WIN && (
        <div className="space-y-1.5">
          <div className={`text-note font-medium ${textSecondary}`}>{t("settings.localDict.profile")}</div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={applyProfile}
              disabled={applied}
              className={`px-3 py-1.5 rounded-xl text-xs cursor-pointer ${btnPrimary}`}
            >
              <span className="k-lab">
                {applied ? t("settings.localDict.profileActive") : t("settings.localDict.profileApply")}
              </span>
            </button>
            {hasBackup && (
              <button
                type="button"
                onClick={restoreProfile}
                className={`px-3 py-1.5 rounded-xl text-xs cursor-pointer ${btnSecondary}`}
              >
                <span className="k-lab">{t("settings.localDict.profileRestore")}</span>
              </button>
            )}
          </div>
          <p className={`text-note leading-snug ${textSecondary}`}>{t("settings.localDict.profileDesc")}</p>
        </div>
        )}
      </div>

      <details className={`rounded-xl border p-3 ${bgSubtle}`}>
        <summary className={`text-xs font-medium cursor-pointer select-none ${textPrimary}`}>
          {t("settings.localDict.advanced")}
        </summary>
        <div className="pt-3 space-y-2.5">
          <label className={`flex items-start gap-2.5 text-xs cursor-pointer select-none ${textPrimary}`}>
            <KaonaToggleCheckbox
              checked={settings.dictation_word_confidence === true}
              onChange={(e) => onUpdateSetting("dictation_word_confidence", e.target.checked)}
              className="w-4 h-4 mt-0.5 rounded cursor-pointer accent-(--kg-tint) shrink-0"
            />
            <span className="space-y-0.5">
              <span className="block font-medium">{t("settings.localDict.wordConfidence")}</span>
              <span className={`block text-note leading-snug ${textSecondary}`}>
                {t("settings.localDict.wordConfidenceDesc")}
              </span>
            </span>
          </label>
          <label className={`flex items-start gap-2.5 text-xs cursor-pointer select-none ${textPrimary}`}>
            <KaonaToggleCheckbox
              checked={settings.dictation_preload_ollama === true}
              onChange={(e) => onUpdateSetting("dictation_preload_ollama", e.target.checked)}
              className="w-4 h-4 mt-0.5 rounded cursor-pointer accent-(--kg-tint) shrink-0"
            />
            <span className="space-y-0.5">
              <span className="block font-medium">{t("settings.localDict.preload")}</span>
              <span className={`block text-note leading-snug ${textSecondary}`}>
                {t("settings.localDict.preloadDesc")}
              </span>
            </span>
          </label>
          <div className={`space-y-1.5 text-xs ${textPrimary}`}>
            <div className="font-medium">{t("settings.localDict.variantMode")}</div>
            <Segmented<VariantMode>
              value={variantMode}
              ariaLabel={t("settings.localDict.variantMode")}
              onChange={(id) => onUpdateSetting("variant_learning", id)}
              options={[
                { id: "auto", label: t("settings.localDict.variantAuto") },
                { id: "manual", label: t("settings.localDict.variantManual") },
                { id: "off", label: t("settings.localDict.variantOff") },
              ]}
            />
            <p className={`text-note leading-snug ${textSecondary}`}>
              {t(
                variantMode === "auto"
                  ? "settings.localDict.variantAutoDesc"
                  : variantMode === "manual"
                    ? "settings.localDict.variantManualDesc"
                    : "settings.localDict.variantOffDesc"
              )}{" "}
              {variantMode !== "off" && t("settings.localDict.variantsDesc")}
            </p>
            {learnedCount > 0 && (
              <p className={`text-note leading-snug ${textSecondary}`}>
                {t("settings.localDict.variantsLearned", { count: learnedCount })}
              </p>
            )}
          </div>
          {toReview.length > 0 && (
            <div className="space-y-1" data-testid="variants-to-review">
              <div className={`text-note ${textSecondary}`}>
                {t("settings.localDict.variantsReview", { count: toReview.length })}
              </div>
              <ul className="space-y-1">
                {toReview.map((p) => (
                  <li key={p.original} className={`flex items-center justify-between gap-2 text-note ${textPrimary}`}>
                    <span className="truncate">
                      {p.original} → {p.corrected}
                      {p.reason ? <span className={textSecondary}> · {reasonLabel(p.reason)}</span> : null}
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => decide(p.original, "approve")}
                        className={`px-2 py-1 rounded-lg text-note cursor-pointer ${btnPrimary}`}
                      >
                        <span className="k-lab">{t("settings.localDict.variantsApprove")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => decide(p.original, "reject")}
                        className={`px-2 py-1 rounded-lg text-note cursor-pointer ${btnSecondary}`}
                      >
                        <span className="k-lab">{t("settings.localDict.variantsReject")}</span>
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {counting.length > 0 && (
            <div className="space-y-1">
              <div className={`text-note ${textSecondary}`}>
                {t("settings.localDict.variantsPending", { count: counting.length })}
              </div>
              <ul className="space-y-1">
                {counting.map((p) => (
                  <li key={p.original} className={`flex items-center justify-between gap-2 text-note ${textPrimary}`}>
                    <span className="truncate">
                      {p.original} → {p.corrected} · {p.confirmations}/2
                    </span>
                    <button
                      type="button"
                      onClick={() => forgetPending(p.original)}
                      className={`px-2 py-1 rounded-lg text-note cursor-pointer shrink-0 ${btnSecondary}`}
                    >
                      <span className="k-lab">{t("settings.localDict.variantsForget")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>

      <div className={`rounded-xl border p-3 text-note space-y-0.5 ${bgSubtle}`} aria-live="polite">
        <div className={`font-medium ${textPrimary}`}>{t("settings.localDict.lastRun")}</div>
        {latestEntry && kind ? (
          <>
            <div className={kind === "rejected" || kind === "fallback" ? textWarn : textPrimary}>
              {t(KIND_LABEL[kind])}
              {kind === "model" && latestEntry.llm_model ? ` · ${latestEntry.llm_model}` : ""}
            </div>
            <div className={textSecondary}>
              {t("settings.localDict.latency", {
                asr: latestEntry.asr_latency_ms ?? 0,
                llm: latestEntry.llm_latency_ms ?? 0,
                total: latestEntry.total_latency_ms ?? 0,
              })}
            </div>
          </>
        ) : (
          <div className={textSecondary}>{t("settings.localDict.noRun")}</div>
        )}
      </div>
    </div>
  );
};
