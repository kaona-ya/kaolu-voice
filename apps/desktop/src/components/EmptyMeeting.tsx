import React from "react";
import { MicOff, RefreshCw } from "lucide-react";
import { ENGINE_HTTP, type ConferenceItem } from "../api";
import { useI18n } from "../i18n/I18nContext";

/** A meeting where nothing was heard: what to check, and the recording when there is one. */
export const EmptyMeeting: React.FC<{
  meeting: ConferenceItem;
  busy: boolean;
  onRetranscribe: () => void;
  className: string;
  textPrimary: string;
  textSecondary: string;
  btnSecondary: string;
}> = ({ meeting, busy, onRetranscribe, className, textPrimary, textSecondary, btnSecondary }) => {
  const { t } = useI18n();
  return (
    <div className={`p-10 rounded-2xl border space-y-3 text-center ${className}`}>
      <MicOff className={`mx-auto h-5 w-5 ${textSecondary}`} aria-hidden="true" />
      <div className="space-y-1">
        <h2 className={`text-sm font-semibold ${textPrimary}`}>{meeting.title}</h2>
        <p className={`text-xs ${textPrimary}`}>{t("sum.nothing")}</p>
        <p className={`text-xs ${textSecondary}`}>{t("sum.nothingHint")}</p>
      </div>
      {meeting.audio_path && (
        <div className="mx-auto max-w-md space-y-3">
          <audio controls src={`${ENGINE_HTTP}/${meeting.audio_path}`} className="h-8 w-full" />
          <button type="button" onClick={onRetranscribe} disabled={busy} title={t("meet.retranscribeHint")} className={`mx-auto flex items-center gap-1.5 ${btnSecondary}`}>
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            <span className="k-lab">{t("meet.retranscribe")}</span>
          </button>
        </div>
      )}
    </div>
  );
};
