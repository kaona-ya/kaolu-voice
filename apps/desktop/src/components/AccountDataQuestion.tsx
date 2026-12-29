import React, { useEffect, useState } from "react";
import { UserCircle2 } from "lucide-react";
import { apiFetch } from "../api";
import { useI18n } from "../i18n/I18nContext";
import { accountName } from "../brand";
import type { TranslationKey } from "../i18n/translations";
import { onKaonaIdStatus, shareKaonaIdStatus, type AccountStatus } from "./MeetingsNotesQuestion";

// "Keep what this computer holds, or start fresh?": asked when another Kaolu Account than the last one signs
// in. The engine exchanges nothing with it until the answer (engine/sync/kaona_id.py, choose_account_data).

type ViewProps = {
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  account: string;
  /** Starting fresh erases words, snippets and styles: it is asked once more. */
  confirming: boolean;
  busy: boolean;
  error: string | null;
  onKeep: () => void;
  onFresh: () => void;
  onConfirming: (confirming: boolean) => void;
  btnSecondary: string;
};

export function AccountDataQuestionView(p: ViewProps) {
  const { t, account } = p;
  // The two answers look the same: neither is the expected one.
  const button = `px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-50 ${p.btnSecondary}`;
  return (
    <section
      aria-labelledby="account-data-question"
      className="max-w-4xl mx-auto p-4 rounded-2xl border border-[#68bdb0]/45 bg-[#68bdb0]/10 space-y-3"
    >
      <div className="flex items-start gap-3">
        <UserCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-(--kg-tint-ink)" aria-hidden="true" />
        <div className="space-y-1">
          <h2 id="account-data-question" className="text-sm font-semibold">
            {t("kaonaId.other.title")}
          </h2>
          <p className="text-xs leading-relaxed opacity-80">{t("kaonaId.other.what", { account })}</p>
          <p className="text-xs leading-relaxed opacity-80">{t("kaonaId.other.keepWhat")}</p>
          <p className="text-xs leading-relaxed opacity-80">{t("kaonaId.other.freshWhat")}</p>
        </div>
      </div>
      <div className="flex items-center gap-2 flex-wrap pl-7">
        {p.confirming ? (
          <>
            <button type="button" disabled={p.busy} onClick={p.onFresh} className={button}>
              <span className="k-lab">{t("kaonaId.other.freshConfirm")}</span>
            </button>
            <button type="button" disabled={p.busy} onClick={() => p.onConfirming(false)} className={button}>
              <span className="k-lab">{t("common.cancel")}</span>
            </button>
          </>
        ) : (
          <>
            <button type="button" disabled={p.busy} onClick={p.onKeep} className={button}>
              <span className="k-lab">{t("kaonaId.other.keep")}</span>
            </button>
            <button type="button" disabled={p.busy} onClick={() => p.onConfirming(true)} className={button}>
              <span className="k-lab">{t("kaonaId.other.fresh")}</span>
            </button>
          </>
        )}
      </div>
      {p.error ? <div className="text-xs text-red-300 pl-7">{p.error}</div> : null}
    </section>
  );
}

export function AccountDataQuestion({ btnSecondary }: { btnSecondary: string }) {
  const { t, lang } = useI18n();
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [confirming, setConfirming] = useState(false);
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

  const asked = Boolean(status?.connected && status.ask_account_data);
  // Another account is another question: no confirmation is left open.
  useEffect(() => setConfirming(false), [asked, status?.email]);
  if (!asked) return null;

  const answer = async (keep: boolean) => {
    setBusy(true);
    setError(null);
    try {
      shareKaonaIdStatus(
        await apiFetch<AccountStatus>("/api/kaona-id/account-data", { method: "POST", body: JSON.stringify({ keep }) }),
      );
    } catch {
      setError(t("kaonaId.askSync.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccountDataQuestionView
      t={t} account={status?.email || accountName(lang)} confirming={confirming} busy={busy} error={error}
      onKeep={() => answer(true)} onFresh={() => answer(false)} onConfirming={setConfirming} btnSecondary={btnSecondary}
    />
  );
}
