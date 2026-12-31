import React, { useEffect, useRef, useState } from "react";
import { Segmented } from "./Segmented";
import {
  BookOpen,
  Check,
  Copy,
  Database,
  Cpu,
  Download,
  Fingerprint,
  Globe,
  HardDrive,
  Lock,
  Mic,
  Package,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TriangleAlert,
  Upload,
  Users,
  Volume2,
  X,
} from "lucide-react";
import {
  apiFetch,
  AudioStorageStats,
  DiarizationStatus,
  MobilePairingInfo,
  openEngineSocket,
  StudioVoiceStatus,
  UipiBridgeStatus,
  VaultInspectResult,
  VaultSummary,
  WhisperHardwareModelStatus,
  WhisperModelDownloadState,
} from "../api";
import { useI18n } from "../i18n/I18nContext";
import { gigabytes, megabytes } from "../i18n/units";
import { KaonaToggleCheckbox } from "./KaonaMotionKit";
import { IS_MAC, IS_WIN, IS_WINDOWS_STORE } from "../platform";
import { KaonaSelect } from "./KaonaSelect";
import { SetRow } from "./KaoluUi";

interface SharedCardThemeProps {
  isDark: boolean;
  bgCard: string;
  bgSubtle: string;
  textPrimary: string;
  textSecondary: string;
  btnPrimary: string;
  btnSecondary: string;
  settings: Record<string, any>;
  onUpdateSetting: (key: string, value: any) => void;
}

/** Strength of the voice filter and a before / after listening of the last seconds. */
export const StudioVoiceSettings: React.FC<SharedCardThemeProps> = ({ bgSubtle, textPrimary, textSecondary, btnSecondary, settings, onUpdateSetting }) => {
  const { t } = useI18n();

  const [svStatus, setSvStatus] = useState<StudioVoiceStatus | null>(null);
  const [abLoading, setAbLoading] = useState(false);
  const [abPreview, setAbPreview] = useState<{
    original_wav_base64: string;
    enhanced_wav_base64: string;
    metrics?: { noise_floor_drop_db?: number; latency_ms?: number };
  } | null>(null);
  const [abError, setAbError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<StudioVoiceStatus>("/api/audio/studio-voice/status").then(setSvStatus).catch(() => {});
  }, [settings.studio_voice_enabled]);

  const handleBuildAbPreview = async () => {
    setAbLoading(true);
    setAbError(null);
    try {
      const res = await apiFetch<any>("/api/audio/studio-voice/preview", {
        method: "POST",
        body: JSON.stringify({ strength: Number(settings.studio_voice_strength ?? 0.85) }),
      });
      setAbPreview(res);
    } catch (err: any) {
      setAbError(err?.message || t("adv.studioVoice.abError"));
    } finally {
      setAbLoading(false);
    }
  };

  const svStrength = Number(settings.studio_voice_strength ?? 0.85);

  return (
    <div className="vk-body">
        <p className={`text-note ${textSecondary}`}>
          {t("set.onProcessor")}
          {svStatus?.nvidia_broadcast_detected ? ` · ${t("set.nvidiaNoise")}` : ""}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
          <div className={`sm:col-span-7 p-3 rounded-xl border flex items-center gap-3 ${bgSubtle}`}>
            <span className={`text-xs shrink-0 ${textSecondary}`}>
              {t("adv.studioMixStrength")}
            </span>
            <input
              type="range"
              aria-label={t("adv.studioMixStrength")}
              min={0.35}
              max={1.0}
              step={0.05}
              value={svStrength}
              onChange={(e) => onUpdateSetting("studio_voice_strength", parseFloat(e.target.value))}
              className="flex-1 accent-(--kg-tint) cursor-pointer"
            />
            <span className={`text-xs font-mono font-semibold w-10 text-end ${textPrimary}`}>
              {Math.round(svStrength * 100)}%
            </span>
          </div>

          <div className="sm:col-span-5 flex justify-end">
            <button
              type="button"
              onClick={handleBuildAbPreview}
              disabled={abLoading}
              className={`w-full sm:w-auto px-3.5 py-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${btnSecondary}`}
            >
              <Volume2 className="w-3.5 h-3.5 text-(--kg-tint-ink)" />
              <span className="k-lab">
                {abLoading
                  ? t("adv.enhancing")
                  : t("adv.aBVoicePreview")}
              </span>
            </button>
          </div>
        </div>

        {abError && <div className="text-xs text-amber-300">{abError}</div>}

        {abPreview && (
          <div className={`p-3 rounded-xl border grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs ${bgSubtle}`}>
            <div className="space-y-1">
              <div className={`font-medium ${textSecondary}`}>
                A • {t("adv.rawMicOriginal")}
              </div>
              <audio
                controls
                src={`data:audio/wav;base64,${abPreview.original_wav_base64}`}
                className="w-full h-8"
              />
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-(--kg-tint-ink) flex items-center justify-between">
                <span>B • {t("set.cleaned")}</span>
                {abPreview.metrics?.noise_floor_drop_db !== undefined && (
                  <span className="font-mono text-note text-emerald-300">
                    {t("set.noiseDrop", { db: abPreview.metrics.noise_floor_drop_db, ms: abPreview.metrics.latency_ms ?? 0 })}
                  </span>
                )}
              </div>
              <audio
                controls
                src={`data:audio/wav;base64,${abPreview.enhanced_wav_base64}`}
                className="w-full h-8"
              />
            </div>
          </div>
        )}
    </div>
  );
};

/** Compression of the kept sound, and how long it stays on this computer. */
export const AudioStorageSettings: React.FC<SharedCardThemeProps> = ({ bgSubtle, textPrimary, btnPrimary, btnSecondary, settings, onUpdateSetting }) => {
  const { t, lang } = useI18n();
  const [storageStats, setStorageStats] = useState<AudioStorageStats | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [storageFlash, setStorageFlash] = useState<string | null>(null);


  useEffect(() => {
    apiFetch<AudioStorageStats>("/api/storage/stats").then(setStorageStats).catch(() => {});
  }, [settings.audio_retention_days]);

  const handleCompressWavs = async () => {
    setCompressing(true);
    setStorageFlash(null);
    try {
      const res = await apiFetch<any>("/api/storage/compress", { method: "POST" });
      if (res?.stats) setStorageStats(res.stats);
      setStorageFlash(
        t("adv.compressedArchivesCompressedToOpus", { compressed: res.compressed, savedMb: res.saved_mb, elapsedMs: res.elapsed_ms })
      );
    } catch (err: any) {
      setStorageFlash(err?.message || t("adv.storage.compressError"));
    } finally {
      setCompressing(false);
    }
  };

  const handleRunCleanup = async () => {
    setCleaning(true);
    setStorageFlash(null);
    try {
      const res = await apiFetch<any>("/api/storage/cleanup", {
        method: "POST",
        body: JSON.stringify({ retention_days: Number(settings.audio_retention_days ?? 90) }),
      });
      if (res?.stats) setStorageStats(res.stats);
      setStorageFlash(
        t("adv.retentionAppliedDeletedfilesExpiredAudio", { deletedFiles: res.deleted_files, freedMb: res.freed_mb })
      );
    } catch {}
    setCleaning(false);
  };

  return (
    <div className="vk-body">
        {storageStats && (
          <p className={`text-note tabular-nums ${textPrimary}`}>
            {megabytes(storageStats.total_mb, lang)} · {storageStats.opus_count} Opus · {storageStats.wav_count} WAV
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
          <label
            className={`sm:col-span-5 p-3 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer select-none ${bgSubtle} ${textPrimary}`}
          >
            <KaonaToggleCheckbox
              checked={settings.audio_opus_compression !== false}
              onChange={(e) => onUpdateSetting("audio_opus_compression", e.target.checked)}
              className="w-4 h-4 rounded accent-(--kg-tint) cursor-pointer"
            />
            <span>{t("adv.autoCompressToOpus28")}</span>
          </label>

          <div className="sm:col-span-3">
            <KaonaSelect
              value={String(settings.audio_retention_days ?? 90)}
              onChange={(e) => onUpdateSetting("audio_retention_days", parseInt(e.target.value, 10))}
              className={`w-full px-3 py-2.5 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
            >
              <option value="7">{t("adv.keepAudio7Days")}</option>
              <option value="30">{t("adv.keepAudio30Days")}</option>
              <option value="90">{t("adv.keepAudio90Days")}</option>
              <option value="365">{t("adv.keepAudio1Year")}</option>
              <option value="0">{t("adv.keepAudioForever")}</option>
            </KaonaSelect>
          </div>

          <div className="sm:col-span-4 flex justify-end gap-2">
            {storageStats && storageStats.wav_count > 0 ? (
              <button
                type="button"
                onClick={handleCompressWavs}
                disabled={compressing}
                className={`w-full px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${btnPrimary}`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${compressing ? "animate-spin" : ""}`} />
                <span className="k-lab truncate">
                  {compressing
                    ? "Opus…"
                    : t("adv.compressEstimatedopussavingsmbMb", { estimatedOpusSavingsMb: storageStats.estimated_opus_savings_mb })}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRunCleanup}
                disabled={cleaning}
                className={`w-full px-3 py-2.5 rounded-xl text-xs font-medium cursor-pointer ${btnSecondary}`}
              >
                <span className="k-lab">{cleaning ? "…" : t("adv.cleanExpired")}</span>
              </button>
            )}
          </div>
        </div>

        {storageFlash && <div className="text-xs text-[#9fd9cf] font-medium">{storageFlash}</div>}
    </div>
  );
};

/** Pairing of a phone. Mounted only while its line is unfolded: opening it asks for a new code. */
export const MobilePairingSettings: React.FC<SharedCardThemeProps> = ({ isDark, bgCard, bgSubtle, textPrimary, textSecondary, btnPrimary, btnSecondary }) => {
  const { t, lang } = useI18n();

  const [pairing, setPairing] = useState<MobilePairingInfo | null>(null);
  const [qrMode, setQrMode] = useState<"continuity" | "native" | "legacy">("native");
  const [selectedIp, setSelectedIp] = useState<string>("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadPairing = async (ipArg?: string, newCode = false) => {
    try {
      const params = new URLSearchParams();
      if (ipArg) params.set("ip", ipArg);
      // Code d'inscription créé seulement à l'ouverture de la carte ou sur « Nouveau code ».
      if (newCode) params.set("new_code", "1");
      const qs = params.toString() ? `?${params.toString()}` : "";
      const p = await apiFetch<MobilePairingInfo>(`/api/mobile/pairing${qs}`);
      setPairing(p);
      if (!selectedIp && p.selected_ip) setSelectedIp(p.selected_ip);
    } catch {}
  };

  useEffect(() => {
    loadPairing(undefined, true);
    // Code d'inscription (10 min) et liste des appareils : rafraîchis tant que la carte est ouverte.
    const timer = window.setInterval(() => loadPairing(), 20000);
    return () => window.clearInterval(timer);
  }, []);

  const copyText = async (txt: string, id: string) => {
    await navigator.clipboard.writeText(txt);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  const allIps = pairing ? [...(pairing.lan_ips || []), ...(pairing.tailscale_ips || [])] : [];
  const qrSvg = !pairing
    ? ""
    : qrMode === "continuity"
      ? pairing.qr_continuity_svg
      : qrMode === "legacy"
        ? pairing.qr_legacy_svg || ""
        : pairing.qr_native_svg;
  const qrLink = !pairing
    ? ""
    : qrMode === "continuity"
      ? pairing.continuity_url
      : qrMode === "legacy"
        ? pairing.legacy_deeplink_uri || ""
        : pairing.deeplink_uri;
  const formatCode = (code: string) => (code || "").replace(/^(\d{4})(\d{4})$/, "$1 $2");
  // La page /mic a son propre code ; l'appareil inscrit avec n'a que la dictée.
  const shownCode = !pairing ? "" : qrMode === "continuity" ? pairing.browser_enrollment_code || "" : pairing.enrollment_code;

  return (
    <div className="vk-body">
        <div className="flex justify-end">
          {pairing && (
            <button
              type="button"
              onClick={async () => {
                const next = await apiFetch<MobilePairingInfo>("/api/mobile/pairing/toggle", {
                  method: "POST",
                  body: JSON.stringify({ enabled: !pairing.enabled }),
                });
                setPairing(next);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition ${
                pairing.enabled
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/40"
                  : `${btnSecondary}`
              }`}
            >
              {pairing.enabled && (
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 align-middle mr-1.5" />
              )}
              <span className="k-lab">{pairing.enabled
                ? t("adv.gatewayActivePort", { port: pairing.port })
                : t("adv.gatewayPaused")}</span>
            </button>
          )}
        </div>

        {pairing && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            {/* QR flush left with the title above and level with the mode tabs, not floating in the middle of its column */}
            <div className="md:col-span-4 flex flex-col items-start gap-2">
              {/* Le SVG est affiché comme image (aucun script possible), pas injecté en HTML. */}
              <div className="w-40 h-40 rounded-2xl overflow-hidden shadow-lg border border-white/15 bg-white p-1">
                <img
                  className="w-full h-full"
                  alt={t("adv.pairingQrCode")}
                  src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`}
                />
              </div>
              {qrMode !== "legacy" && (
                <div className={`w-40 p-2 rounded-xl border text-center ${bgSubtle}`}>
                  <div className={`text-note uppercase tracking-wide ${textSecondary}`}>
                    {qrMode === "continuity" ? t("adv.pairingBrowserCode") : t("adv.pairingCode")}
                  </div>
                  <div className={`text-xl font-mono font-semibold tracking-[0.18em] ${textPrimary}`}>
                    {shownCode ? formatCode(shownCode) : "---- ----"}
                  </div>
                  {qrMode === "continuity" && shownCode && (
                    <div className={`text-note ${textSecondary}`}>{t("adv.pairingBrowserCodeHint")}</div>
                  )}
                  <div className={`text-note ${textSecondary}`}>
                    {shownCode
                      ? t("adv.pairingCodeExpires", { minutes: Math.max(1, Math.ceil((pairing.enrollment_expires_in || 0) / 60)) })
                      : t("adv.pairingNoCode")}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const next = await apiFetch<MobilePairingInfo>("/api/mobile/pairing/code", { method: "POST" });
                      setPairing(next);
                    }}
                    className={`mt-1 px-2 py-0.5 rounded-lg text-note inline-flex items-center gap-1 cursor-pointer ${btnSecondary}`}
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span className="k-lab">{t("adv.pairingNewCode")}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="md:col-span-8 space-y-3">
              <Segmented<"native" | "continuity" | "legacy">
                ariaLabel="QR"
                value={qrMode}
                options={[
                  { id: "native", label: t("adv.nativeIosAndroidKeyboard"), icon: <Smartphone className="w-3.5 h-3.5" /> },
                  { id: "continuity", label: t("adv.continuityMicZeroInstallWeb"), icon: <Mic className="w-3.5 h-3.5" /> },
                  ...(pairing.legacy_enabled && pairing.legacy_deeplink_uri
                    ? [{ id: "legacy" as const, label: t("adv.pairingLegacyQr"), icon: <TriangleAlert className="w-3.5 h-3.5" /> }]
                    : []),
                ]}
                onChange={setQrMode}
              />

              {allIps.length > 1 && (
                <div className="flex items-center gap-2 text-xs">
                  <span className={textSecondary}>{t("adv.network")}</span>
                  <KaonaSelect
                    value={selectedIp}
                    onChange={(e) => {
                      setSelectedIp(e.target.value);
                      loadPairing(e.target.value);
                    }}
                    className={`px-2.5 py-1.5 rounded-xl border text-xs font-mono ${bgSubtle} ${textPrimary}`}
                  >
                    {pairing.lan_ips.map((ip) => (
                      <option key={ip} value={ip}>
                        Wi-Fi / LAN • {ip}
                      </option>
                    ))}
                    {pairing.tailscale_ips.map((ip) => (
                      <option key={ip} value={ip}>
                        Tailscale VPN • {ip}
                      </option>
                    ))}
                  </KaonaSelect>
                </div>
              )}

              <div className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs font-mono ${bgSubtle}`}>
                <span className={`truncate ${textPrimary}`}>{qrLink}</span>
                <button
                  type="button"
                  onClick={() => copyText(qrLink, "pair_url")}
                  className={`px-2.5 py-1 rounded-lg text-note shrink-0 flex items-center gap-1 cursor-pointer ${btnSecondary}`}
                >
                  {copiedId === "pair_url" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span className="k-lab">{copiedId === "pair_url" ? "OK" : t("adv.copy")}</span>
                </button>
              </div>

              <div className={`text-note flex items-start gap-1.5 ${qrMode === "native" ? textSecondary : "text-amber-300"}`}>
                {qrMode === "native" ? (
                  <ShieldCheck className="w-3.5 h-3.5 mt-px shrink-0 text-emerald-400" />
                ) : (
                  <TriangleAlert className="w-3.5 h-3.5 mt-px shrink-0" />
                )}
                <span>
                  {qrMode === "native"
                    ? t("adv.pairingFingerprint", { fp: pairing.fingerprint_short })
                    : qrMode === "continuity"
                      ? t("adv.pairingBrowserWarning")
                      : t("adv.pairingLegacyWarning")}
                </span>
              </div>

              {pairing.devices.length > 0 && (
                <div className={`rounded-xl border divide-y divide-white/5 ${bgSubtle}`}>
                  {pairing.devices.map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-note">
                      <span className={`flex items-center gap-1.5 min-w-0 ${textPrimary}`}>
                        {d.platform === "web" ? <Globe className="w-3.5 h-3.5 shrink-0" /> : <Smartphone className="w-3.5 h-3.5 shrink-0" />}
                        <span className="truncate">{d.name}</span>
                        {d.scope === "continuity" && (
                          <span className="px-1.5 rounded-md border border-amber-400/40 text-amber-200 shrink-0">
                            {t("adv.pairingScopeContinuity")}
                          </span>
                        )}
                        <span className={textSecondary}>• {t("adv.pairingLastSeen", { when: d.last_seen })}</span>
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          const next = await apiFetch<MobilePairingInfo>(
                            `/api/mobile/pairing/devices/${encodeURIComponent(d.id)}/revoke`,
                            { method: "POST" }
                          );
                          setPairing(next);
                        }}
                        className={`px-2 py-0.5 rounded-lg text-note shrink-0 cursor-pointer ${btnSecondary}`}
                      >
                        <span className="k-lab">{t("adv.pairingRevoke")}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 text-note flex-wrap">
                <span className={textSecondary}>
                  {pairing.devices.length > 0
                    ? `${pairing.devices.length} ${t("adv.pairedDeviceS")}`
                    : t("adv.pairingNoDevice", { hostname: pairing.hostname })}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const rotated = await apiFetch<MobilePairingInfo>("/api/mobile/pairing/rotate", {
                      method: "POST",
                    });
                    setPairing(rotated);
                  }}
                  title={t("adv.pairingResetHint")}
                  className={`px-2.5 py-1 rounded-lg text-note cursor-pointer ${btnSecondary}`}
                >
                  <span className="k-lab">{t("adv.pairingReset")}</span>
                </button>
              </div>

              <label className={`flex items-start gap-2 text-note cursor-pointer ${textSecondary}`}>
                <KaonaToggleCheckbox
                  className="mt-0.5"
                  checked={!!pairing.remote_submit_enabled}
                  onChange={async (e) => {
                    await apiFetch("/api/settings", {
                      method: "PUT",
                      body: JSON.stringify({ mobile_remote_submit_enabled: e.target.checked }),
                    });
                    await loadPairing(selectedIp || undefined);
                  }}
                />
                <span>
                  {t("adv.letThePhoneSubmitPrompts")}
                </span>
              </label>

              <label className={`flex items-start gap-2 text-note cursor-pointer ${textSecondary}`}>
                <KaonaToggleCheckbox
                  className="mt-0.5"
                  checked={!!pairing.legacy_enabled}
                  onChange={async (e) => {
                    const next = await apiFetch<MobilePairingInfo>("/api/mobile/pairing/legacy", {
                      method: "POST",
                      body: JSON.stringify({ enabled: e.target.checked }),
                    });
                    setPairing(next);
                    if (!next.legacy_enabled && qrMode === "legacy") setQrMode("native");
                  }}
                />
                <span>
                  {t("adv.pairingLegacyToggle", { port: pairing.legacy_port })}
                  {pairing.legacy_devices.length > 0 && (
                    <span className="block text-amber-300">
                      {t("adv.pairingLegacySeen", { count: pairing.legacy_devices.length })}
                    </span>
                  )}
                </span>
              </label>
            </div>
          </div>
        )}
    </div>
  );
};

/** What an assistant on this computer needs to read the dictations and the notes. */
export const McpSettings: React.FC<SharedCardThemeProps> = ({ bgSubtle, textSecondary, btnPrimary }) => {
  const { t } = useI18n();
  const [mcpInfo, setMcpInfo] = useState<any>(null);
  const [showMcpTools, setShowMcpTools] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    apiFetch("/api/mcp/info").then(setMcpInfo).catch(() => {});
  }, []);

  const copyConfig = async () => {
    await navigator.clipboard.writeText(JSON.stringify(mcpInfo.client_config, null, 2));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="vk-body">
        <div className="flex justify-end">
          {mcpInfo?.client_config && (
            <button
              type="button"
              onClick={copyConfig}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${btnPrimary}`}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span className="k-lab">
                {copied
                  ? t("adv.mcpConfigCopied")
                  : t("adv.copyMcpJsonConfig")}
              </span>
            </button>
          )}
        </div>

        {mcpInfo && (
          <div className="flex items-center justify-between text-note flex-wrap gap-2">
            <span className={`font-mono ${textSecondary}`}>
              stdio: <code>python -m engine.mcp_server</code> • HTTP: <code>POST {mcpInfo.http_endpoint}</code>
            </span>
            <button
              type="button"
              onClick={() => setShowMcpTools((v) => !v)}
              className="text-(--kg-tint-ink) hover:underline cursor-pointer"
            >
              {showMcpTools
                ? t("adv.hide8McpTools")
                : t("adv.viewToolscountExposedTools", { toolsCount: mcpInfo.tools_count })}
            </button>
          </div>
        )}

        {showMcpTools && mcpInfo?.tools && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            {mcpInfo.tools.map((tool: any) => (
              <div key={tool.name} className={`p-2.5 rounded-xl border text-note ${bgSubtle}`}>
                <div className="font-mono font-semibold text-(--kg-tint-ink)">{tool.name}</div>
                <div className={`mt-0.5 line-clamp-2 ${textSecondary}`}>{tool.description}</div>
              </div>
            ))}
          </div>
        )}
    </div>
  );
};

/**
 * Release notes as 3 to 4 short points. kaona-api notes are one sentence
 * ("Kaolu Voice 2.4.3 : a, b, c.") or lines: the "Kaolu Voice x.y.z :" lead is dropped, then the
 * text is cut at line breaks, bullets, ";" and top-level commas (not inside parentheses).
 */
export function shortReleaseNotes(raw: unknown, max = 4): string[] {
  let text = String(raw || "").trim();
  if (!text) return [];
  text = text.replace(/^(?:Kaolu|Kaona)\s+\S+\s+v?\d+\.\d+\.\d+\s*:\s*/i, "");
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "(" || ch === "«") depth++;
    if ((ch === ")" || ch === "»") && depth > 0) depth--;
    if (ch === "\n" || ch === "•" || ch === ";" || (ch === "," && depth === 0)) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  parts.push(cur);
  const clean = parts
    .map((p) => p.replace(/^[\s\-*–]+/, "").replace(/[\s.]+$/, "").trim())
    .filter((p) => p.length > 0)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1));
  return clean.slice(0, max);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(""));
}

function base64ToBlob(b64: string, mime = "application/octet-stream"): Blob {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return new Blob([out], { type: mime });
}

/** Speech models of this computer, and the recognition of who speaks in a meeting. */
export const HardwareModelsSettings: React.FC<SharedCardThemeProps> = ({
  bgSubtle,
  textPrimary,
  textSecondary,
  btnPrimary,
  btnSecondary,
  settings,
  onUpdateSetting,
}) => {
  const { t, lang } = useI18n();

  const [hwStatus, setHwStatus] = useState<WhisperHardwareModelStatus | null>(null);
  const [whisperDl, setWhisperDl] = useState<WhisperModelDownloadState | null>(null);
  const [whisperBusyId, setWhisperBusyId] = useState<string | null>(null);
  const [whisperErr, setWhisperErr] = useState<string | null>(null);

  const [diarStatus, setDiarStatus] = useState<DiarizationStatus | null>(null);
  const [diarBusy, setDiarBusy] = useState<boolean>(false);
  const [diarErr, setDiarErr] = useState<string | null>(null);

  const loadStatus = async () => {
    try {
      const [hw, di] = await Promise.all([
        apiFetch<WhisperHardwareModelStatus>("/api/models/hardware-status"),
        apiFetch<DiarizationStatus>("/api/diarization/status"),
      ]);
      setHwStatus(hw);
      if (hw.download?.status === "downloading") {
        setWhisperDl(hw.download);
      }
      setDiarStatus(di);
    } catch {}
  };

  useEffect(() => {
    loadStatus();
    const ws = openEngineSocket();
    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === "model_download_progress" && data.state) {
          setWhisperDl(data.state);
          if (data.state.status === "completed" || data.state.status === "cancelled") {
            loadStatus();
          }
        } else if (data.type === "diarization_download_progress" && data.state) {
          setDiarStatus((prev) => (prev ? { ...prev, download: data.state } : prev));
          if (data.state.status === "completed") {
            loadStatus();
          }
        }
      } catch {}
    };
    return () => {
      try {
        ws.close();
      } catch {}
    };
  }, [settings.whisper_model]);

  const handleDownloadOrActivateWhisper = async (modelId: string) => {
    setWhisperBusyId(modelId);
    setWhisperErr(null);
    try {
      const res = await apiFetch<WhisperHardwareModelStatus>("/api/models/download", {
        method: "POST",
        body: JSON.stringify({ model_id: modelId, activate: true }),
      });
      setHwStatus(res);
      onUpdateSetting("whisper_model", modelId);
    } catch (err: any) {
      setWhisperErr(err?.message || (t("adv.whisperDownloadFailed")));
    } finally {
      setWhisperBusyId(null);
    }
  };

  const handleCancelWhisperDl = async () => {
    try {
      await apiFetch("/api/models/cancel-download", { method: "POST" });
    } catch {}
    setWhisperBusyId(null);
  };

  const handleDownloadDiarization = async () => {
    setDiarBusy(true);
    setDiarErr(null);
    try {
      const res = await apiFetch<DiarizationStatus>("/api/diarization/download-model", { method: "POST" });
      setDiarStatus(res);
    } catch (err: any) {
      setDiarErr(err?.message || (t("adv.wespeakerDownloadFailed")));
    } finally {
      setDiarBusy(false);
    }
  };

  const isWhisperDownloading = whisperDl?.status === "downloading" || Boolean(whisperBusyId);
  const isDiarDownloading = diarBusy || diarStatus?.download?.status === "downloading";

  return (
    <div className="vk-body">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <span className={`text-note font-mono truncate ${textSecondary}`}>{hwStatus?.cache_dir}</span>
          {hwStatus?.hardware && (
            <div className="k-state">
              {hwStatus.hardware.gpu_name}
              {hwStatus.hardware.vram_total_mb > 0
                ? ` • ${gigabytes(hwStatus.hardware.vram_total_mb / 1024, lang)}`
                : ` • ${t("set.threads", { n: hwStatus.hardware.cpu_threads })} • ${gigabytes(hwStatus.hardware.ram_gb, lang)} RAM`}
            </div>
          )}
        </div>

        {isWhisperDownloading && (
          <div className={`p-3 rounded-xl border space-y-2 ${bgSubtle}`}>
            <div className="flex items-center justify-between text-xs">
              <span className={`font-semibold ${textPrimary}`}>
                <Download className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" />{whisperDl?.model_name || whisperBusyId} — {whisperDl?.percent || 0}%
              </span>
              <div className="flex items-center gap-3 font-mono text-note">
                <span className={textSecondary}>
                  {whisperDl?.downloaded_mb || 0} / {megabytes(whisperDl?.total_mb || 0, lang)} • {megabytes(whisperDl?.speed_mbps || 0, lang)}/s
                  {whisperDl?.eta_sec ? ` • ${t("set.secondsLeft", { n: whisperDl.eta_sec })}` : ""}
                </span>
                <button
                  type="button"
                  onClick={handleCancelWhisperDl}
                  className="text-rose-400 hover:underline cursor-pointer flex items-center gap-1"
                >
                  <X className="w-3 h-3" />
                  <span>{t("adv.cancel")}</span>
                </button>
              </div>
            </div>
            <div className="w-full h-2 rounded-full bg-black/30 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-(--kg-tint) to-[#68bdb0] transition-all duration-150"
                style={{ width: `${Math.max(3, whisperDl?.percent || 4)}%` }}
              />
            </div>
          </div>
        )}

        {whisperErr && <div className="text-xs text-amber-300">{whisperErr}</div>}

        {hwStatus?.models && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {hwStatus.models.map((m) => (
              <div
                key={m.id}
                className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2.5 text-xs ${
                  m.active ? "border-(--kg-tint)/55 bg-(--kg-tint)/[0.07]" : bgSubtle
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                    <span className={`font-mono font-semibold ${textPrimary}`}>{m.id}</span>
                    <div className="flex items-center gap-1">
                      {m.recommended && (
                        <span className="px-1.5 py-0.5 rounded-md bg-(--kg-tint)/20 text-[#e4d5ff] text-note font-semibold">
                          {t("adv.recommended")}
                        </span>
                      )}
                      {m.cached && (
                        <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-note font-semibold">
                          {t("adv.cached")}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className={`text-note leading-snug ${textSecondary}`}>
                    {m.label} (~{megabytes(m.approx_mb, lang)})
                  </div>
                </div>

                {m.active && m.cached ? (
                  <div className="py-1.5 px-2.5 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 font-semibold text-note flex items-center justify-center gap-1">
                    <Check className="w-3.5 h-3.5" />
                    <span>{t("adv.activeModel")}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isWhisperDownloading}
                    onClick={() => handleDownloadOrActivateWhisper(m.id)}
                    className={`py-1.5 px-3 rounded-lg text-note font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                      m.cached ? btnSecondary : btnPrimary
                    }`}
                  >
                    {m.cached ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span className="k-lab">{t("adv.activate")}</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3 h-3" />
                        <span className="k-lab">{t("adv.downloadApproxmbMb", { approxMb: m.approx_mb })}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="ku-set__row vk-sep">
          <div className="ku-set__text">
            <b>{t("ku.whoSpeaks")}</b>
            <small>{t("adv.separatesUpTo8Speakers")}</small>
          </div>
          {diarStatus?.neural_ready ? (
            <span className="k-state k-state--ok">
              {t("adv.active")} · {megabytes(diarStatus.model_size_mb, lang)}
              {diarStatus.last_latency_ms > 0 ? ` · ${diarStatus.last_latency_ms} ms` : ""}
            </span>
          ) : (
            <button
              type="button"
              disabled={isDiarDownloading}
              onClick={handleDownloadDiarization}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-55 ${btnPrimary}`}
            >
              <Download className="w-3.5 h-3.5" />
              <span className="k-lab">
                {isDiarDownloading
                  ? `${diarStatus?.download?.percent || 0}%…`
                  : t("adv.enableWespeakerOnnx26Mb")}
              </span>
            </button>
          )}
        </div>

        {isDiarDownloading && (
          <div className={`p-3 rounded-xl border space-y-1.5 text-xs ${bgSubtle}`}>
            <div className="flex items-center justify-between font-mono text-note">
              <span>{t("ku.whoSpeaks")}</span>
              <span>
                {diarStatus?.download?.downloaded_mb || 0} / {megabytes(diarStatus?.download?.total_mb || 26.5, lang)} (
                {diarStatus?.download?.percent || 0}%)
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-black/30 overflow-hidden">
              <div
                className="h-full bg-[#68bdb0] transition-all duration-150"
                style={{ width: `${Math.max(4, diarStatus?.download?.percent || 5)}%` }}
              />
            </div>
          </div>
        )}

        {!diarStatus?.neural_ready && !isDiarDownloading && (
          <div className={`text-note ${textSecondary}`}>
            {t("adv.activeFallbackBeforeDownloadInstant")}
          </div>
        )}

        {diarErr && <div className="text-xs text-amber-300">{diarErr}</div>}
    </div>
  );
};

/** Backup of the dictionary, notes and dictations in one file, and its return. */
export const VaultSettings: React.FC<SharedCardThemeProps & { onVaultRestored?: () => void }> = ({
  bgCard,
  bgSubtle,
  textPrimary,
  textSecondary,
  btnPrimary,
  btnSecondary,
  onVaultRestored,
}) => {
  const { t, lang } = useI18n();

  const [vault, setVault] = useState<VaultSummary | null>(null);
  const [includeAudio, setIncludeAudio] = useState<boolean>(false);
  const [exportPassword, setExportPassword] = useState<string>("");
  const [exporting, setExporting] = useState<boolean>(false);
  const [vaultFlash, setVaultFlash] = useState<string | null>(null);
  const [vaultErr, setVaultErr] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingArchive, setPendingArchive] = useState<{
    filename: string;
    base64: string;
    inspect: VaultInspectResult | null;
  } | null>(null);
  const [restorePassword, setRestorePassword] = useState<string>("");
  const [restoring, setRestoring] = useState<boolean>(false);
  const [confirmReplace, setConfirmReplace] = useState<boolean>(false);

  const refreshAll = async () => {
    try {
      const v = await apiFetch<VaultSummary>("/api/vault/summary");
      setVault(v);
    } catch {}
  };

  useEffect(() => {
    refreshAll();
  }, []);

  const handleExportVault = async () => {
    setExporting(true);
    setVaultErr(null);
    setVaultFlash(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        filename: string;
        size_mb: number;
        archive_base64: string;
      }>("/api/vault/export", {
        method: "POST",
        body: JSON.stringify({
          include_audio: includeAudio,
          password: exportPassword.trim() || null,
        }),
      });
      const blob = base64ToBlob(res.archive_base64);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename || "kaolu-voice.kaona-backup";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      setVaultFlash(
        t(exportPassword.trim() ? "adv.vault.exportedEncrypted" : "adv.vault.exported", {
          filename: res.filename,
          sizeMb: res.size_mb,
        })
      );
    } catch (err: any) {
      setVaultErr(err?.message || (t("adv.exportFailed")));
    } finally {
      setExporting(false);
    }
  };

  const handlePickBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setVaultErr(null);
    setVaultFlash(null);
    setRestorePassword("");
    setConfirmReplace(false);
    try {
      const buf = await file.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      const info = await apiFetch<VaultInspectResult>("/api/vault/inspect", {
        method: "POST",
        body: JSON.stringify({ archive_base64: b64 }),
      });
      setPendingArchive({ filename: file.name, base64: b64, inspect: info });
    } catch (err: any) {
      setVaultErr(err?.message || (t("adv.invalidKaonaBackupArchive")));
    }
  };

  const handleUnlockArchivePreview = async () => {
    if (!pendingArchive) return;
    setVaultErr(null);
    try {
      const info = await apiFetch<VaultInspectResult>("/api/vault/inspect", {
        method: "POST",
        body: JSON.stringify({
          archive_base64: pendingArchive.base64,
          password: restorePassword.trim() || null,
        }),
      });
      setPendingArchive({ ...pendingArchive, inspect: info });
    } catch (err: any) {
      setVaultErr(err?.message || (t("adv.wrongPassword")));
    }
  };

  const handleExecuteRestore = async (mode: "merge" | "replace") => {
    if (!pendingArchive) return;
    setRestoring(true);
    setVaultErr(null);
    try {
      const res = await apiFetch<any>("/api/vault/restore", {
        method: "POST",
        body: JSON.stringify({
          archive_base64: pendingArchive.base64,
          mode,
          password: restorePassword.trim() || null,
        }),
      });
      setPendingArchive(null);
      setConfirmReplace(false);
      setRestorePassword("");
      await refreshAll();
      onVaultRestored?.();
      setVaultFlash(
        t(mode === "merge" ? "adv.vault.restoredMerge" : "adv.vault.restoredReplace")
      );
      return res;
    } catch (err: any) {
      setVaultErr(err?.message || (t("adv.restoreFailed")));
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="vk-body">
        {vault && (
          <div className={`p-3 rounded-xl border flex flex-wrap items-center gap-x-4 gap-y-1 text-note font-mono ${bgSubtle} ${textSecondary}`}>
            <span><BookOpen className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" />{vault.counts.dictionary} {t("adv.words")}</span>
            <span>{vault.counts.snippets} {t("nav.snippets")}</span>
            <span><Mic className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" />{vault.counts.history} {t("adv.dictations")}</span>
            <span><Users className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" />{vault.counts.conferences} {t("adv.meetings")}</span>
            <span><Fingerprint className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" />{vault.counts.voiceprints} {t("adv.voiceprints")}</span>
            <span><Database className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" />{megabytes(vault.db_size_mb, lang)}</span>
            {vault.audio_files > 0 && (
              <span><Volume2 className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" />{vault.audio_files} audio ({megabytes(vault.audio_size_mb, lang)})</span>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <label
            className={`md:col-span-6 xl:col-span-4 p-2.5 rounded-xl border flex items-center gap-2 text-xs cursor-pointer select-none ${bgSubtle} ${textPrimary}`}
          >
            <KaonaToggleCheckbox
              checked={includeAudio}
              onChange={(e) => setIncludeAudio(e.target.checked)}
              className="w-4 h-4 rounded accent-(--kg-tint) cursor-pointer"
            />
            <span>
              {t("adv.includeAudioAudiosizembMb", { audioSizeMb: vault?.audio_size_mb || 0 })}
            </span>
          </label>

          <div className="md:col-span-6 xl:col-span-4">
            <input
              type="password"
              value={exportPassword}
              onChange={(e) => setExportPassword(e.target.value)}
              placeholder={
                t("adv.optionalBackupPassword")
              }
              className={`w-full px-3 py-2.5 rounded-xl border text-xs focus:outline-none select-text ${bgSubtle} ${textPrimary}`}
            />
          </div>

          <div className="md:col-span-12 xl:col-span-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportVault}
              disabled={exporting}
              className={`flex-1 whitespace-nowrap px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${btnPrimary}`}
            >
              <Download className="w-3.5 h-3.5" />
              <span className="k-lab">
                {exporting ? "…" : t("adv.exportBackup")}
              </span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".kaona-backup,.zip,application/octet-stream"
              onChange={handlePickBackupFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={restoring}
              className={`flex-1 justify-center whitespace-nowrap px-3 py-2.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${btnSecondary}`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="k-lab">{t("adv.restore")}</span>
            </button>
          </div>
        </div>

        {pendingArchive && (
          <div className={`p-3.5 rounded-xl border space-y-3 text-xs ${bgSubtle}`}>
            <div className="flex items-center justify-between gap-2">
              <span className={`font-semibold ${textPrimary}`}>
                <Package className="w-3.5 h-3.5 inline-block align-[-2px] mr-1" />{pendingArchive.filename} ({megabytes(pendingArchive.inspect?.size_mb || 0, lang)})
              </span>
              <button
                type="button"
                onClick={() => setPendingArchive(null)}
                className={`${textSecondary} hover:opacity-100 cursor-pointer`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {pendingArchive.inspect?.locked ? (
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="password"
                  value={restorePassword}
                  onChange={(e) => setRestorePassword(e.target.value)}
                  placeholder={t("adv.decryptionPassword")}
                  className={`flex-1 min-w-[200px] px-3 py-2 rounded-xl border text-xs focus:outline-none select-text ${bgCard} ${textPrimary}`}
                />
                <button
                  type="button"
                  onClick={handleUnlockArchivePreview}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${btnPrimary}`}
                >
                  <span className="k-lab">{t("adv.unlockArchive")}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <span className={textSecondary}>
                  {pendingArchive.inspect?.manifest?.created_at
                    ? `${t("adv.created")} ${String(
                        pendingArchive.inspect.manifest.created_at
                      ).slice(0, 16).replace("T", " ")}`
                    : t("adv.verifiedArchiveReady")}
                  {pendingArchive.inspect?.manifest?.hostname
                    ? ` • ${pendingArchive.inspect.manifest.hostname}`
                    : ""}
                </span>
                {confirmReplace ? (
                <div role="alertdialog" aria-label={t("adv.fullReplace")} className="w-full flex items-center justify-between gap-3 flex-wrap">
                  <span className={`flex-1 min-w-[240px] ${textPrimary}`}>{t("adv.fullReplaceWarning")}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      autoFocus
                      disabled={restoring}
                      onClick={() => setConfirmReplace(false)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${btnSecondary}`}
                    >
                      <span className="k-lab">{t("common.cancel")}</span>
                    </button>
                    <button
                      type="button"
                      disabled={restoring}
                      onClick={() => handleExecuteRestore("replace")}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${btnPrimary}`}
                    >
                      <span className="k-lab">{restoring ? "…" : t("adv.fullReplace")}</span>
                    </button>
                  </div>
                </div>
                ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={() => handleExecuteRestore("merge")}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${btnPrimary}`}
                  >
                    <span className="k-lab">{restoring
                      ? "…"
                      : t("adv.mergeSafelyRecommended")}</span>
                  </button>
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={() => setConfirmReplace(true)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${btnSecondary}`}
                    title={
                      t("adv.anAutomaticSnapshotOfYour")
                    }
                  >
                    <span className="k-lab">{t("adv.fullReplace")}</span>
                  </button>
                </div>
                )}
              </div>
            )}
          </div>
        )}

        {vaultFlash && <div className="text-xs text-emerald-300 font-medium">{vaultFlash}</div>}
        {vaultErr && <div className="text-xs text-amber-300">{vaultErr}</div>}
    </div>
  );
};

/** Pasting into the windows of an administrator (Windows only, not in the Microsoft Store build). */
export const AdminWindowsSettings: React.FC<Pick<SharedCardThemeProps, "btnPrimary" | "btnSecondary">> = ({ btnPrimary, btnSecondary }) => {
  const { t } = useI18n();
  const [uipi, setUipi] = useState<UipiBridgeStatus | null>(null);
  const [uipiBusy, setUipiBusy] = useState<boolean>(false);
  const [uipiErr, setUipiErr] = useState<string | null>(null);

  useEffect(() => {
    if (IS_WIN && !IS_WINDOWS_STORE) apiFetch<UipiBridgeStatus>("/api/win32/uipi/status").then(setUipi).catch(() => {});
  }, []);

  const handleToggleUipi = async () => {
    if (IS_WINDOWS_STORE) return; // no scheduled task nor elevation in the Store build
    if (!uipi) return;
    setUipiBusy(true);
    setUipiErr(null);
    try {
      const endpoint = uipi.bridge_running ? "/api/win32/uipi/disable" : "/api/win32/uipi/enable";
      const next = await apiFetch<UipiBridgeStatus>(endpoint, { method: "POST" });
      setUipi(next);
    } catch {
      setUipiErr(t("adv.uacConfirmationCancelled"));
    } finally {
      setUipiBusy(false);
    }
  };

  // Réinstalle le pont par-dessus une tâche d'ancienne version.
  const handleUpdateUipi = async () => {
    if (IS_WINDOWS_STORE) return;
    setUipiBusy(true);
    setUipiErr(null);
    try {
      setUipi(await apiFetch<UipiBridgeStatus>("/api/win32/uipi/enable", { method: "POST" }));
    } catch {
      setUipiErr(t("adv.uacConfirmationCancelled"));
    } finally {
      setUipiBusy(false);
    }
  };

  if (!IS_WIN) return null;
  const title = t("adv.windowsAdministratorWindowInjectionZero");
  if (IS_WINDOWS_STORE) return <SetRow id="admin-windows" title={title} note={t("adv.uipiStoreUnavailable")} />;
  return (
    <>
          <SetRow
            id="admin-windows"
            title={title}
            note={
              <>
                {t("adv.windowsUipiBlocksStandardApps")} {t("adv.noteWhileTheBridgeIs")}
              </>
            }
          >
            <span className={`k-state${uipi?.bridge_running || uipi?.engine_elevated ? " k-state--ok" : ""}`}>
              {uipi?.bridge_running || uipi?.engine_elevated ? t("adv.active") : t("adv.clipboardFallback")}
            </span>
            {!uipi?.engine_elevated && (
              <button
                type="button"
                disabled={uipiBusy}
                onClick={handleToggleUipi}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  uipi?.bridge_running ? btnSecondary : btnPrimary
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span className="k-lab">
                  {uipiBusy
                    ? t("pill.adminWaiting")
                    : uipi?.bridge_running
                    ? t("adv.disableAdminBridge")
                    : t("adv.enableAdminBridge1Time")}
                </span>
              </button>
            )}
          </SetRow>

          {uipi?.task_outdated && !uipi?.engine_elevated && (
            <div className="flex items-center justify-between gap-3 flex-wrap rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2">
              <p className="text-xs text-amber-200 max-w-xl">
                {t("adv.theInstalledBridgeComesFrom")}
              </p>
              <button
                type="button"
                disabled={uipiBusy}
                onClick={handleUpdateUipi}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50 ${btnPrimary}`}
              >
                <span className="k-lab">{uipiBusy ? t("pill.adminWaiting") : t("adv.updateTheBridge")}</span>
              </button>
            </div>
          )}

          {uipiErr && <div className="text-xs text-amber-300 pb-3">{uipiErr}</div>}
    </>
  );
};
