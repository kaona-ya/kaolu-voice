import React, { useEffect, useState } from "react";
import { Check, Copy, ShieldAlert, ShieldCheck, Terminal } from "lucide-react";
import { ENGINE_HTTP, engineHeaders } from "../api";
import { KaonaCheck } from "./KaonaCheck";
import { useI18n } from "../i18n/I18nContext";

type LinuxEnvInfo = {
  platform: string;
  session_type: "wayland" | "x11";
  desktop: string;
  hotkey_backend?: string;
  hotkeys_ok: boolean;
  evdev_input_access: boolean;
  in_input_group?: boolean;
  portal_shortcuts?: { state: string; detail?: string; bound?: string[] };
  clipboard_ok: boolean;
  paste_ok: boolean;
  system_audio_loopback: boolean;
  ocr_available: boolean;
  /** "file" when no Secret Service holds the vault key (engine/storage/db.py). */
  vault_key_storage?: "keyring" | "file" | "unknown";
  setup_commands?: {
    apt?: string;
    leave_input_group?: string;
  };
};

type Props = {
  bgCard: string;
  bgSubtle: string;
  textPrimary: string;
  textSecondary: string;
  btnSecondary: string;
};

export default function LinuxPermissionsCard(p: Props) {
  const { t } = useI18n();
  
  const [info, setInfo] = useState<LinuxEnvInfo | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const refresh = () =>
    fetch(`${ENGINE_HTTP}/api/linux/permissions`, { headers: engineHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setInfo(d))
      .catch(() => {});

  useEffect(() => {
    refresh();
    const t = window.setInterval(refresh, 5000);
    return () => window.clearInterval(t);
  }, []);

  if (!info) return null;

  const copyCmd = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {}
  };

  const allCriticalOk = info.hotkeys_ok && info.clipboard_ok && info.paste_ok;
  // Plus jamais de commande qui ouvre /dev/input ; seulement celle qui retire le compte du groupe.
  const inputCmd = info.setup_commands?.leave_input_group || "";
  const aptCmd = info.setup_commands?.apt || "";

  const portalState = info.portal_shortcuts?.state || "not_tried";
  const hotkeyDetail = (() => {
    if (info.hotkey_backend === "portal") {
      return t("lin.portal");
    }
    if (info.session_type === "wayland" && portalState === "binding") {
      return t("lin.confirm");
    }
    if (info.session_type === "wayland" && portalState === "refused") {
      return t("lin.refused");
    }
    if (info.evdev_input_access) return `evdev (/dev/input)`;
    if (info.session_type === "x11") return `X11 (${info.hotkey_backend || "pynput"})`;
    if (portalState === "unavailable") {
      return t("lin.noPortal");
    }
    return t("lin.wayland");
  })();

  const rows = [
    {
      ok: info.hotkeys_ok,
      label: t("lin.shortcuts"),
      detail: hotkeyDetail,
    },
    {
      ok: info.clipboard_ok && info.paste_ok,
      label: t("lin.clipboard"),
      detail:
        info.session_type === "wayland"
          ? "wl-clipboard + wtype / ydotool"
          : "xclip / xsel + xdotool",
    },
    {
      ok: info.system_audio_loopback,
      label: t("lin.audio"),
      detail: info.system_audio_loopback ? "PipeWire / PulseAudio Monitor (parec)" : "pulseaudio-utils (parec)",
    },
    {
      ok: info.ocr_available,
      label: t("lin.ocr"),
      detail: info.ocr_available ? "tesseract-ocr" : t("lin.ocrOptional"),
    },
  ];

  return (
    <div className={`p-5 rounded-2xl border space-y-3 ${p.bgCard}`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          {allCriticalOk ? (
            <ShieldCheck className="w-5 h-5 text-[#68bdb0]" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-amber-300" />
          )}
          <h3 className={`text-sm font-semibold ${p.textPrimary}`}>
            {t("lin.title")}
          </h3>
        </div>
        <span className="k-count">
          {info.session_type.toUpperCase()} • {info.desktop || "Linux"}
        </span>
      </div>

      <div className="space-y-1.5">
        {rows.map((r, idx) => (
          <div key={idx} className={`text-xs flex items-center justify-between gap-2 ${p.textSecondary}`}>
            <div>
              <span className={r.ok ? "text-[#68bdb0] font-bold" : "text-amber-300 font-bold"}>
                {r.ok ? <KaonaCheck className="w-3.5 h-3.5 text-emerald-400" draw={false} /> : "×"}
              </span>{" "}
              <strong className={p.textPrimary}>{r.label}</strong> — {r.detail}
            </div>
          </div>
        ))}
      </div>

      {info.vault_key_storage === "file" && (
        <p className="text-note text-amber-300">
          {t("lin.keyring")}
        </p>
      )}

      {(inputCmd || aptCmd) && (
        <div className="space-y-2 pt-1">
          {inputCmd && (
            <p className="text-note text-amber-300">
              {t("lin.inputGroup")}
            </p>
          )}
          {inputCmd && (
            <div className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${p.bgSubtle}`}>
              <div className="flex items-center gap-2 min-w-0">
                <Terminal className="w-3.5 h-3.5 text-(--kg-tint-ink) shrink-0" />
                <code className={`text-note font-mono truncate ${p.textPrimary}`}>{inputCmd}</code>
              </div>
              <button
                type="button"
                onClick={() => copyCmd("input", inputCmd)}
                className={`px-2.5 py-1 rounded-lg text-note flex items-center gap-1 cursor-pointer shrink-0 ${p.btnSecondary}`}
              >
                {copiedKey === "input" ? <Check className="w-3 h-3 text-[#68bdb0]" /> : <Copy className="w-3 h-3" />}
                <span className="k-lab">{copiedKey === "input" ? (t("common.copied")) : t("common.copy")}</span>
              </button>
            </div>
          )}
          {aptCmd && (
            <div className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${p.bgSubtle}`}>
              <div className="flex items-center gap-2 min-w-0">
                <Terminal className="w-3.5 h-3.5 text-[#68bdb0] shrink-0" />
                <code className={`text-note font-mono truncate ${p.textPrimary}`}>{aptCmd}</code>
              </div>
              <button
                type="button"
                onClick={() => copyCmd("apt", aptCmd)}
                className={`px-2.5 py-1 rounded-lg text-note flex items-center gap-1 cursor-pointer shrink-0 ${p.btnSecondary}`}
              >
                {copiedKey === "apt" ? <Check className="w-3 h-3 text-[#68bdb0]" /> : <Copy className="w-3 h-3" />}
                <span className="k-lab">{copiedKey === "apt" ? (t("common.copied")) : t("common.copy")}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
