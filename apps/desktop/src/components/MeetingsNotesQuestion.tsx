import React, { useEffect, useState } from "react";
import { Cloud } from "lucide-react";
import { apiFetch } from "../api";
import { useI18n } from "../i18n/I18nContext";
import { accountName } from "../brand";
import type { TranslationKey } from "../i18n/translations";

// "Sync your meetings and notes?": asked once per Kaolu Account. The engine sends none of them until the
// answer (engine/sync/kaona_id.py, choose_meetings_notes); it can be changed in the Kaolu Account card.

export type AccountStatus = {
  connected?: boolean;
  email?: string | null;
  sync_meetings_notes?: boolean;
  ask_meetings_notes?: boolean;
  ask_account_data?: boolean;
};

const EVENT = "kaona:id-status";

/** Shares a status one component has just read, so the question and the card agree at once. */
export function shareKaonaIdStatus(status: AccountStatus): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: status }));
}

export function onKaonaIdStatus(listener: (status: AccountStatus) => void): () => void {
  const handle = (e: Event) => listener((e as CustomEvent<AccountStatus>).detail);
  window.addEventListener(EVENT, handle);
  return () => window.removeEventListener(EVENT, handle);
}

/** Records the answer. Nothing is deleted, here or on the account. */
export async function answerMeetingsNotes<T extends AccountStatus>(agree: boolean): Promise<T> {
  const status = await apiFetch<T>("/api/kaona-id/meetings-notes", { method: "POST", body: JSON.stringify({ agree }) });
  shareKaonaIdStatus(status);
  return status;
}

type ViewProps = {
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  account: string;
  busy: boolean;
  error: string | null;
  onAnswer: (agree: boolean) => void;
  btnSecondary: string;
};

export function MeetingsNotesQuestionView({ t, account, busy, error, onAnswer, btnSecondary }: ViewProps) {
  // The two answers look the same: neither is the expected one.
  const button = `px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-50 ${btnSecondary}`;
  return (
    <section
      aria-labelledby="meetings-notes-question"
      className="max-w-4xl mx-auto p-4 rounded-2xl border border-[#68bdb0]/45 bg-[#68bdb0]/10 space-y-3"
    >
      <div className="flex items-start gap-3">
        <Cloud className="w-4 h-4 mt-0.5 shrink-0 text-(--kg-tint-ink)" aria-hidden="true" />
        <div className="space-y-1">
          <h2 id="meetings-notes-question" className="text-sm font-semibold">
            {t("kaonaId.askSync.title")}
          </h2>
          <p className="text-xs leading-relaxed opacity-80">{t("kaonaId.askSync.what", { account })}</p>
          <p className="text-xs leading-relaxed opacity-80">{t("kaonaId.askSync.until")}</p>
        </div>
      </div>
      <div className="flex items-center gap-2 flex-wrap pl-7">
        <button type="button" disabled={busy} onClick={() => onAnswer(true)} className={button}>
          <span className="k-lab">{t("kaonaId.askSync.yes")}</span>
        </button>
        <button type="button" disabled={busy} onClick={() => onAnswer(false)} className={button}>
          <span className="k-lab">{t("kaonaId.askSync.no")}</span>
        </button>
      </div>
      {error ? <div className="text-xs text-red-300 pl-7">{error}</div> : null}
    </section>
  );
}

export function MeetingsNotesQuestion({ btnSecondary }: { btnSecondary: string }) {
  const { t, lang } = useI18n();
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const read = () => apiFetch<AccountStatus>("/api/kaona-id").then(setStatus).catch(() => {});
    read();
    const timer = window.setInterval(read, 30000);
    const stop = onKaonaIdStatus(setStatus);
    return () => {
      window.clearInterval(timer);
      stop();
    };
  }, []);

  if (!status?.connected || status.ask_meetings_notes !== true) return null;

  const answer = async (agree: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await answerMeetingsNotes(agree);
    } catch {
      setError(t("kaonaId.askSync.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <MeetingsNotesQuestionView
      t={t} account={status.email || accountName(lang)} busy={busy} error={error} onAnswer={answer} btnSecondary={btnSecondary}
    />
  );
}
