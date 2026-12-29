import React, { useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { ENGINE_HTTP, engineHeaders } from "../api";
import { useI18n, type TranslationKey } from "../i18n/I18nContext";
import { KaonaCheck } from "./KaonaCheck";

// macOS only: the three permissions dictation needs (engine/macos/run.py, /api/macos/permissions).
// Without Input Monitoring the shortcuts are silent; without Accessibility nothing is pasted.

type Perms = { input_monitoring: boolean; accessibility: boolean; microphone: boolean; screen_recording: boolean };

type Props = { bgCard: string; textPrimary: string; textSecondary: string; btnSecondary: string };

const PANES: Record<keyof Perms, { label: TranslationKey; why: TranslationKey; url: string }> = {
  input_monitoring: {
    label: "mac.input",
    why: "mac.inputWhy",
    url: "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent",
  },
  accessibility: {
    label: "mac.access",
    why: "mac.accessWhy",
    url: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  },
  microphone: {
    label: "mac.mic",
    why: "mac.micWhy",
    url: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  },
  screen_recording: {
    label: "mac.screen",
    why: "mac.screenWhy",
    url: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  },
};

export default function MacPermissionsCard(p: Props) {
  const { t } = useI18n();
  const [perms, setPerms] = useState<Perms | null>(null);

  const refresh = () =>
    fetch(`${ENGINE_HTTP}/api/macos/permissions`, { headers: engineHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setPerms(d))
      .catch(() => {});

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 4000);
    return () => window.clearInterval(timer);
  }, []);

  if (!perms) return null;
  const missing = (Object.keys(PANES) as Array<keyof Perms>).filter((k) => !perms[k]);

  const open = (k: keyof Perms) => {
    fetch(`${ENGINE_HTTP}/api/macos/permissions/request`, { method: "POST", headers: engineHeaders() }).catch(() => {});
    (window as any).kaonaElectron?.openExternal?.(PANES[k].url);
  };

  return (
    <div className={`p-5 rounded-2xl border space-y-3 ${p.bgCard}`}>
      <div className="flex items-center gap-2">
        {missing.length ? (
          <ShieldAlert className="w-5 h-5 text-amber-300" />
        ) : (
          <ShieldCheck className="w-5 h-5 text-[#68bdb0]" />
        )}
        <h3 className={`text-sm font-semibold ${p.textPrimary}`}>{t("mac.title")}</h3>
      </div>
      <div className="space-y-2">
        {(Object.keys(PANES) as Array<keyof Perms>).map((k) => (
          <div key={k} className="flex items-center justify-between gap-3 flex-wrap">
            <div className={`text-xs ${p.textSecondary}`}>
              {perms[k] ? <KaonaCheck className="w-3.5 h-3.5 text-emerald-400 mr-1" draw={false} /> : "× "} <strong className={p.textPrimary}>{t(PANES[k].label)}</strong> {t(PANES[k].why)}
            </div>
            {!perms[k] ? (
              <button
                onClick={() => open(k)}
                className={`px-3 py-1.5 rounded-xl text-xs cursor-pointer ${p.btnSecondary}`}
              >
                <span className="k-lab">{t("mac.allow")}</span>
              </button>
            ) : null}
          </div>
        ))}
      </div>
      {missing.length ? (
        <p className={`text-note ${p.textSecondary}`}>
          {t("mac.hint")}
        </p>
      ) : null}
    </div>
  );
}
