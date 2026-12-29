import React, { useEffect, useRef, useState } from "react";
import { Segmented } from "./Segmented";
import {
  Check,
  Eye,
  Layers,
  Move,
  Palette,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { apiFetch } from "../api";
import { KaonaToggleCheckbox } from "./KaonaMotionKit";
import {
  computePillVisuals,
  DEFAULT_PILL_APPEARANCE,
  extractPillAppearanceFromSettings,
  getReadableInkForAccent,
  hexToRgba,
  PILL_ACCENT_PRESETS,
  PillCaptionPosition,
  PillGlowIntensity,
  PillScreenAnchor,
  PillSurfaceStyle,
  PillTargetLabelMode,
} from "../pillTheme";
import { useI18n, type TranslationKey } from "../i18n/I18nContext";

interface PillAppearanceStudioCardProps {
  settings: any;
  isDark: boolean;
  bgCard: string;
  bgSubtle: string;
  bgHoverRow: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  btnSecondary: string;
  onPatchSettings: (patch: Record<string, any>) => Promise<void> | void;
}

const PREVIEW_BARS = [0.18, 0.34, 0.62, 0.88, 0.52, 0.28, 0.74, 0.96, 0.92, 0.68, 0.35, 0.58, 0.84, 0.48, 0.25, 0.16];

export const PillAppearanceStudioCard: React.FC<PillAppearanceStudioCardProps> = ({
  settings,
  isDark,
  bgCard,
  bgSubtle,
  bgHoverRow,
  textPrimary,
  textSecondary,
  textMuted,
  btnSecondary,
  onPatchSettings,
}) => {
  const { t } = useI18n();
  const baseCfg = extractPillAppearanceFromSettings(settings);
  const [draftOpacity, setDraftOpacity] = useState<number | null>(null);
  const [draftBlur, setDraftBlur] = useState<number | null>(null);
  const patchTimerRef = useRef<number | null>(null);
  const clearDraftTimerRef = useRef<number | null>(null);
  const pendingPatchRef = useRef<Record<string, any>>({});

  useEffect(() => {
    return () => {
      if (patchTimerRef.current) window.clearTimeout(patchTimerRef.current);
      if (clearDraftTimerRef.current) window.clearTimeout(clearDraftTimerRef.current);
    };
  }, []);

  const flushDebouncedPatch = (clearDrafts = false) => {
    if (patchTimerRef.current) {
      window.clearTimeout(patchTimerRef.current);
      patchTimerRef.current = null;
    }
    const payload = { ...pendingPatchRef.current };
    pendingPatchRef.current = {};
    if (Object.keys(payload).length > 0) {
      onPatchSettings(payload);
    }
    if (clearDrafts) {
      if (clearDraftTimerRef.current) window.clearTimeout(clearDraftTimerRef.current);
      clearDraftTimerRef.current = window.setTimeout(() => {
        setDraftOpacity(null);
        setDraftBlur(null);
      }, 180);
    }
  };

  const beginSliderDrag = () => {
    if (clearDraftTimerRef.current) {
      window.clearTimeout(clearDraftTimerRef.current);
      clearDraftTimerRef.current = null;
    }
    const handleGlobalRelease = () => {
      window.removeEventListener("pointerup", handleGlobalRelease);
      window.removeEventListener("pointercancel", handleGlobalRelease);
      window.removeEventListener("mouseup", handleGlobalRelease);
      flushDebouncedPatch(true);
    };
    window.addEventListener("pointerup", handleGlobalRelease);
    window.addEventListener("pointercancel", handleGlobalRelease);
    window.addEventListener("mouseup", handleGlobalRelease);
  };

  const scheduleSliderPatch = (patch: Record<string, any>) => {
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
    if (patchTimerRef.current) window.clearTimeout(patchTimerRef.current);
    patchTimerRef.current = window.setTimeout(() => {
      flushDebouncedPatch(false);
    }, 55);
  };

  const cfg = {
    ...baseCfg,
    pill_opacity: draftOpacity !== null ? draftOpacity : baseCfg.pill_opacity,
    pill_blur_px: draftBlur !== null ? draftBlur : baseCfg.pill_blur_px,
  };
  const visuals = computePillVisuals(cfg, "listening");
  const [anchorSnapped, setAnchorSnapped] = useState<string | null>(null);

  const handleAnchorSelect = async (anchor: PillScreenAnchor) => {
    onPatchSettings({
      pill_screen_anchor: anchor,
      pill_position: { x: null, y: null },
    });
    window.kaonaElectron?.setPillAnchor?.(anchor);
    await apiFetch("/api/pill/anchor", {
      method: "POST",
      body: JSON.stringify({ anchor }),
    }).catch(() => {});
    setAnchorSnapped(anchor);
    window.setTimeout(() => setAnchorSnapped(null), 1800);
  };

  const resetAppearanceDefaults = () => {
    setDraftOpacity(null);
    setDraftBlur(null);
    onPatchSettings({ ...DEFAULT_PILL_APPEARANCE });
  };

  const renderPreviewLiveRow = (isMerged: boolean) => (
    <>
      {!isMerged && !cfg.pill_show_logo && (
        <span style={visuals.pulseDotStyle} className="w-2 h-2 rounded-full shrink-0" />
      )}
      <span className="text-note leading-snug text-left flex-1 min-w-0">
        <span style={{ color: visuals.textPrimaryColor, opacity: 0.94 }}>
          {t("ps.sample1")}{" "}
        </span>
        <span style={{ color: visuals.partialTextColor }} className="font-medium">
          {t("ps.sample2")}
        </span>
      </span>
      {cfg.live_pill_realtime_correction &&
        (isMerged ? (
          <span
            style={{ color: visuals.accent1 }}
            className="shrink-0 inline-flex items-center opacity-90"
            title={t("pill.corrected")}
          >
            <Sparkles className="w-3 h-3" />
          </span>
        ) : (
          <span
            style={visuals.badgeStyle}
            className="text-note font-semibold px-1.5 py-0.5 rounded-full shrink-0 flex items-center gap-0.5"
          >
            <Sparkles className="w-2.5 h-2.5" />
            <span>{t("pill.corrected")}</span>
          </span>
        ))}
    </>
  );

  return (
    <div className={`p-5 rounded-2xl border space-y-5 ${bgCard}`}>
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className={`text-sm font-semibold flex items-center gap-2 ${textPrimary}`}>
            <Palette className="w-4 h-4 text-(--kg-tint-ink)" />
            <span>{t("ps.title")}</span>
          </h3>
          <p className={`text-xs mt-0.5 ${textSecondary}`}>
            {t("ps.hint")}
          </p>
        </div>
        <button
          type="button"
          onClick={resetAppearanceDefaults}
          className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer transition ${btnSecondary}`}
        >
          <RotateCcw className="w-3.5 h-3.5 text-(--kg-tint-ink)" />
          <span className="k-lab">{t("ps.reset")}</span>
        </button>
      </div>

      {/* Live Interactive Preview */}
      <div
        className="relative rounded-2xl border overflow-hidden p-5 flex flex-col items-center justify-center min-h-[156px]"
        style={{
          background:
            "radial-gradient(circle at 24% 32%, rgba(196,168,255,0.34), transparent 48%), radial-gradient(circle at 76% 68%, rgba(143,211,255,0.28), transparent 48%), linear-gradient(135deg, #101422 0%, #1b2236 50%, #111624 100%)",
          borderColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(20,22,34,0.14)",
        }}
      >
        <div
          className="absolute inset-0 opacity-30 pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(255,255,255,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.16) 1px, transparent 1px)",
            backgroundSize: "22px 22px",
          }}
        />
        {/* Subtle simulated editor lines behind the pill so Background Opacity & Blur are visibly testable */}
        <div className="absolute inset-x-10 inset-y-6 flex flex-col justify-center gap-2 pointer-events-none opacity-45 select-none">
          <div className="flex items-center gap-2 justify-center">
            <span className="h-2 w-20 rounded-full bg-(--kg-tint)/45" />
            <span className="h-2 w-36 rounded-full bg-white/35" />
            <span className="h-2 w-24 rounded-full bg-[#8fd3ff]/45" />
          </div>
          <div className="flex items-center gap-2 justify-center">
            <span className="h-2 w-28 rounded-full bg-white/30" />
            <span className="h-2 w-44 rounded-full bg-emerald-300/35" />
            <span className="h-2 w-16 rounded-full bg-amber-300/35" />
          </div>
          <div className="flex items-center gap-2 justify-center">
            <span className="h-2 w-16 rounded-full bg-[#8fd3ff]/40" />
            <span className="h-2 w-32 rounded-full bg-white/35" />
            <span className="h-2 w-28 rounded-full bg-(--kg-tint)/40" />
          </div>
        </div>
        <span className="absolute top-2.5 left-3 text-note font-medium uppercase tracking-wider text-white/55">
          {t("ps.preview")}
        </span>

        <div
          className={`relative z-10 flex items-center gap-2 ${
            cfg.pill_caption_position === "below" ? "flex-col-reverse" : "flex-col"
          }`}
        >
          {/* Preview Separate Live Bubble */}
          {cfg.live_pill_streaming && cfg.pill_caption_position !== "merged" && (
            <div
              style={{
                ...visuals.liveBubbleStyle,
                color: visuals.textPrimaryColor,
              }}
              className="max-w-[460px] px-3.5 py-2 rounded-2xl flex items-center gap-2.5 transition-all"
            >
              {renderPreviewLiveRow(false)}
            </div>
          )}

          {/* Preview Main Pill (or Merged Single Bubble) */}
          <div
            style={{
              ...visuals.capsuleStyle,
              color: visuals.textPrimaryColor,
            }}
            className={`transition-all ${
              cfg.live_pill_streaming && cfg.pill_caption_position === "merged"
                ? "rounded-2xl px-4 py-2.5 min-w-[340px] max-w-[480px] flex flex-col gap-2"
                : "rounded-full h-[44px] px-4 gap-3 min-w-[320px] max-w-[480px] flex items-center justify-between"
            }`}
          >
            {cfg.live_pill_streaming && cfg.pill_caption_position === "merged" && (
              <div
                className="w-full flex items-center gap-2 pb-1.5 border-b"
                style={{ borderColor: visuals.isLight ? "rgba(20,22,34,0.10)" : "rgba(255,255,255,0.10)" }}
              >
                {renderPreviewLiveRow(true)}
              </div>
            )}

            <div className="w-full flex items-center justify-between gap-2.5 whitespace-nowrap">
              <div className="inline-flex items-center gap-2 shrink-0">
                {cfg.pill_show_logo && (
                  <img src="./orb-soft.png" alt="" className="w-4 h-4 object-contain shrink-0 block" />
                )}
                {cfg.pill_show_app_name && cfg.pill_target_label_mode !== "hidden" && (
                  <span style={{ color: visuals.textPrimaryColor }} className="text-note font-medium">
                    {cfg.pill_target_label_mode === "style_name" ? t("sty.n.code") : "Antigravity"}
                  </span>
                )}
                {cfg.pill_show_app_name && cfg.pill_target_label_mode !== "hidden" && cfg.pill_show_timer && (
                  <span style={{ color: visuals.textMutedColor }} className="text-note">
                    •
                  </span>
                )}
                {cfg.pill_show_timer && (
                  <span style={{ color: visuals.accent1 }} className="text-note font-semibold tabular-nums">
                    0:14
                  </span>
                )}
              </div>

              <div className="flex items-center justify-center gap-[3px] h-6 flex-1 min-w-[80px] px-1">
                {PREVIEW_BARS.map((v, i) => (
                  <span
                    key={i}
                    style={{
                      height: `${Math.max(4, Math.round(v * 22))}px`,
                      ...(v > 0.2 ? visuals.activeBarStyle : { backgroundColor: visuals.idleBarColor }),
                    }}
                    className="w-[2.5px] rounded-full"
                  />
                ))}
              </div>

              <div className="inline-flex items-center gap-1.5 shrink-0">
                <span
                  style={visuals.stopBtnStyle}
                  className="w-6 h-6 rounded-full flex items-center justify-center"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                </span>
                <span
                  style={visuals.cancelBtnStyle}
                  className="w-6 h-6 rounded-full flex items-center justify-center"
                >
                  <X className="w-3 h-3" />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 1. Positionnement & Solidarité des Bulles */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Move className="w-3.5 h-3.5 text-(--kg-tint-ink)" />
          <span className={`text-xs font-semibold ${textPrimary}`}>
            {t("ps.position")}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {(
            [
              { id: "bottom-center", label: t("ps.posBottom") },
              { id: "top-center", label: t("ps.posTop") },
              { id: "bottom-right", label: t("ps.posBottomRight") },
              { id: "bottom-left", label: t("ps.posBottomLeft") },
              { id: "top-right", label: t("ps.posTopRight") },
            ] as { id: PillScreenAnchor; label: string }[]
          ).map((anc) => {
            const hasCustomPos =
              settings?.pill_position &&
              settings.pill_position.x !== null &&
              settings.pill_position.x !== undefined;
            const active = cfg.pill_screen_anchor === anc.id && !hasCustomPos;
            return (
              <button
                key={anc.id}
                type="button"
                onClick={() => handleAnchorSelect(anc.id)}
                className="k-liquid k-liquid--sm flex items-center justify-center gap-1.5 cursor-pointer transition"
                aria-pressed={active}
              >
                <span className="k-lab">{anchorSnapped === anc.id ? `${anc.label}` : anc.label}</span>
              </button>
            );
          })}
        </div>

        <Segmented<PillCaptionPosition>
          ariaLabel={t("ps.layout")}
          value={cfg.pill_caption_position}
          options={[
            { id: "above", label: t("ps.above"), title: t("ps.aboveHint") },
            { id: "below", label: t("ps.below"), title: t("ps.belowHint") },
            { id: "merged", label: t("ps.merged"), title: t("ps.mergedHint") },
          ]}
          onChange={(id) => onPatchSettings({ pill_caption_position: id })}
        />
      </div>

      {/* 2. Style de Surface (Glassmorphism / Translucide / Sombre / Clair) + Opacité & Flou */}
      <div className="space-y-3 pt-2 border-t border-white/10">
        <div className="flex items-center gap-2">
          <Layers className="w-3.5 h-3.5 text-(--kg-tint-ink)" />
          <span className={`text-xs font-semibold ${textPrimary}`}>
            {t("ps.material")}
          </span>
        </div>

        <Segmented<PillSurfaceStyle>
          ariaLabel={t("ps.material")}
          value={cfg.pill_surface_style}
          options={[
            { id: "glassmorphism", label: t("ps.glassName"), title: t("ps.glassHint") },
            { id: "translucent", label: t("ps.sheer"), title: t("ps.sheerHint") },
            { id: "dark_solid", label: t("ps.dark"), title: t("ps.darkHint") },
            { id: "frosted_light", label: t("ps.frosted"), title: t("ps.brightHint") },
          ]}
          onChange={(id) => onPatchSettings({ pill_surface_style: id })}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className={`p-3 rounded-xl border space-y-1.5 ${bgSubtle}`}>
            <div className="flex items-center justify-between text-xs">
              <span className={textPrimary}>{t("ps.opacity")}</span>
              <span className={`font-mono text-note ${textMuted}`}>{Math.round(cfg.pill_opacity * 100)} %</span>
            </div>
            <input
              type="range"
              aria-label={t("ps.opacity")}
              min={20}
              max={100}
              step={2}
              value={Math.round(cfg.pill_opacity * 100)}
              onPointerDown={beginSliderDrag}
              onChange={(e) => {
                const next = Number(e.target.value) / 100;
                setDraftOpacity(next);
                scheduleSliderPatch({ pill_opacity: next });
              }}
              onKeyUp={() => flushDebouncedPatch(true)}
              onBlur={() => flushDebouncedPatch(true)}
              className="w-full accent-(--kg-tint) cursor-pointer"
            />
          </div>

          <div className={`p-3 rounded-xl border space-y-1.5 ${bgSubtle}`}>
            <div className="flex items-center justify-between text-xs">
              <span className={textPrimary}>{t("ps.blur")}</span>
              <span className={`font-mono text-note ${textMuted}`}>{cfg.pill_blur_px} px</span>
            </div>
            <input
              type="range"
              aria-label={t("ps.blur")}
              min={0}
              max={32}
              step={2}
              value={cfg.pill_blur_px}
              onPointerDown={beginSliderDrag}
              onChange={(e) => {
                const next = Number(e.target.value);
                setDraftBlur(next);
                scheduleSliderPatch({ pill_blur_px: next });
              }}
              onKeyUp={() => flushDebouncedPatch(true)}
              onBlur={() => flushDebouncedPatch(true)}
              className="w-full accent-(--kg-tint) cursor-pointer"
            />
          </div>
        </div>
      </div>

      {/* 3. Couleurs d'Accent (1 ou 2 couleurs) & Intensité du Glow */}
      <div className="space-y-3 pt-2 border-t border-white/10">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-(--kg-tint-ink)" />
            <span className={`text-xs font-semibold ${textPrimary}`}>
              {t("ps.colors")}
            </span>
          </div>
          <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
            <KaonaToggleCheckbox
              checked={cfg.pill_dual_accent_enabled}
              onChange={(e) => onPatchSettings({ pill_dual_accent_enabled: e.target.checked })}
              className="w-4 h-4 rounded accent-(--kg-tint) cursor-pointer"
            />
            <span className={textPrimary}>{t("ps.second")}</span>
          </label>
        </div>

        {/* Colored Accent Pills (no inner dots / puces — the pills themselves carry the accent color!) */}
        <div className="flex items-center gap-2 flex-wrap">
          {PILL_ACCENT_PRESETS.map((preset) => {
            const isMatch =
              cfg.pill_accent_primary.toLowerCase() === preset.primary.toLowerCase() &&
              cfg.pill_dual_accent_enabled === preset.dual &&
              (!preset.dual || cfg.pill_accent_secondary.toLowerCase() === preset.secondary.toLowerCase());
            const pillBg = preset.dual
              ? `linear-gradient(135deg, ${preset.primary} 0%, ${preset.secondary} 100%)`
              : preset.primary;
            const inkColor = getReadableInkForAccent(preset.primary, preset.dual ? preset.secondary : preset.primary);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  onPatchSettings({
                    pill_accent_primary: preset.primary,
                    pill_dual_accent_enabled: preset.dual,
                    pill_accent_secondary: preset.secondary,
                  })
                }
                style={{
                  background: pillBg,
                  color: inkColor,
                  boxShadow: isMatch
                    ? isDark
                      ? `0 0 0 2px #0c0e14, 0 0 0 3.5px #ffffff, 0 4px 16px ${hexToRgba(preset.primary, 0.52)}, inset 0 1px 0 rgba(255,255,255,0.45)`
                      : `0 0 0 2px #ffffff, 0 0 0 3.5px #14151a, 0 4px 14px ${hexToRgba(preset.primary, 0.42)}, inset 0 1px 0 rgba(255,255,255,0.5)`
                    : "inset 0 1px 0 rgba(255,255,255,0.42), 0 2px 6px rgba(0,0,0,0.20)",
                }}
                className={`k-liquid k-liquid--sm inline-flex items-center gap-1.5 cursor-pointer ${isMatch ? "opacity-100" : "opacity-85 hover:opacity-100"}`}
              >
                {isMatch && <Check className="w-3 h-3 stroke-[2.75] shrink-0" />}
                <span className="k-lab">{t(`ps.acc.${preset.id}` as TranslationKey)}</span>
              </button>
            );
          })}
        </div>

        {/* Custom Color Pickers + Glow Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 cursor-pointer ${bgSubtle}`}>
            <span className={`text-xs font-medium ${textPrimary}`}>{t("ps.color1")}</span>
            <span
              style={{
                background: cfg.pill_accent_primary,
                color: getReadableInkForAccent(cfg.pill_accent_primary),
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.4), 0 2px 6px rgba(0,0,0,0.22)",
              }}
              className="relative px-3 py-1 rounded-full text-note font-mono font-semibold uppercase inline-flex items-center justify-center shrink-0 transition hover:brightness-105"
            >
              <span>{cfg.pill_accent_primary}</span>
              <input
                type="color"
                value={cfg.pill_accent_primary}
                onChange={(e) => onPatchSettings({ pill_accent_primary: e.target.value })}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </span>
          </label>

          <label
            className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 transition ${bgSubtle} ${
              cfg.pill_dual_accent_enabled ? "cursor-pointer opacity-100" : "opacity-45 pointer-events-none"
            }`}
          >
            <span className={`text-xs font-medium ${textPrimary}`}>{t("ps.color2")}</span>
            <span
              style={{
                background: cfg.pill_accent_secondary,
                color: getReadableInkForAccent(cfg.pill_accent_secondary),
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.4), 0 2px 6px rgba(0,0,0,0.22)",
              }}
              className="relative px-3 py-1 rounded-full text-note font-mono font-semibold uppercase inline-flex items-center justify-center shrink-0 transition hover:brightness-105"
            >
              <span>{cfg.pill_accent_secondary}</span>
              <input
                type="color"
                disabled={!cfg.pill_dual_accent_enabled}
                value={cfg.pill_accent_secondary}
                onChange={(e) => onPatchSettings({ pill_accent_secondary: e.target.value })}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </span>
          </label>

          <div className={`p-2.5 rounded-xl border flex flex-col justify-center gap-1.5 ${bgSubtle}`}>
            <div className={`text-xs font-medium ${textPrimary}`}>{t("ps.glow")}</div>
            <Segmented<PillGlowIntensity>
              ariaLabel={t("ps.glow")}
              value={cfg.pill_glow_intensity}
              onChange={(id) => onPatchSettings({ pill_glow_intensity: id })}
              options={[
                { id: "none", label: t("ps.glowNone") },
                { id: "subtle", label: t("ps.glowSubtle") },
                { id: "medium", label: t("ps.glowMedium") },
                { id: "intense", label: t("ps.glowIntense") },
              ]}
            />
          </div>
        </div>
      </div>

      {/* 4. Éléments visibles / masqués & Correction Temps Réel */}
      <div className="space-y-3 pt-2 border-t border-white/10">
        <div className="flex items-center gap-2">
          <Eye className="w-3.5 h-3.5 text-(--kg-tint-ink)" />
          <span className={`text-xs font-semibold ${textPrimary}`}>
            {t("ps.show")}
          </span>
        </div>

        {/* Selector: Target App Name vs Style Profile vs Hidden */}
        <div className={`p-3 rounded-xl border space-y-2 ${bgSubtle}`}>
          <div className={`text-xs font-medium ${textPrimary}`}>
            {t("ps.appLabel")}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                {
                  id: "app_name",
                  label: t("ps.appName"),
                  desc: t("ps.appNameEx"),
                },
                {
                  id: "style_name",
                  label: t("ps.appStyle"),
                  desc: t("ps.appStyleEx"),
                },
                {
                  id: "hidden",
                  label: t("ps.appHidden"),
                  desc: t("ps.appHiddenHint"),
                },
              ] as { id: PillTargetLabelMode; label: string; desc: string }[]
            ).map((opt) => {
              const active = cfg.pill_target_label_mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    onPatchSettings({
                      pill_show_app_name: opt.id !== "hidden",
                      pill_target_label_mode: opt.id,
                    })
                  }
                  className={`k-choice ${active ? "is-active" : ""}`}
                >
                  <span className="k-choice__row">
                    <span className="k-choice__title">{opt.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-(--kg-tint-ink) shrink-0" />}
                  </span>
                  <span className="k-choice__hint">{opt.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
          <label className={`p-2.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer select-none ${bgSubtle} ${textPrimary}`}>
            <KaonaToggleCheckbox
              checked={cfg.pill_show_logo}
              onChange={(e) => onPatchSettings({ pill_show_logo: e.target.checked })}
              className="w-4 h-4 rounded accent-(--kg-tint) cursor-pointer"
            />
            <span>{t("ps.logo")}</span>
          </label>

          <label className={`p-2.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer select-none ${bgSubtle} ${textPrimary}`}>
            <KaonaToggleCheckbox
              checked={cfg.pill_show_app_name && cfg.pill_target_label_mode !== "hidden"}
              onChange={(e) =>
                onPatchSettings({
                  pill_show_app_name: e.target.checked,
                  pill_target_label_mode: e.target.checked
                    ? cfg.pill_target_label_mode === "hidden"
                      ? "app_name"
                      : cfg.pill_target_label_mode
                    : "hidden",
                })
              }
              className="w-4 h-4 rounded accent-(--kg-tint) cursor-pointer"
            />
            <span>{t("ps.showApp")}</span>
          </label>

          <label className={`p-2.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer select-none ${bgSubtle} ${textPrimary}`}>
            <KaonaToggleCheckbox
              checked={cfg.pill_show_timer}
              onChange={(e) => onPatchSettings({ pill_show_timer: e.target.checked })}
              className="w-4 h-4 rounded accent-(--kg-tint) cursor-pointer"
            />
            <span>{t("ps.timer")}</span>
          </label>

          <label className={`p-2.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer select-none ${bgSubtle} ${textPrimary}`}>
            <KaonaToggleCheckbox
              checked={cfg.pill_show_shortcut}
              onChange={(e) => onPatchSettings({ pill_show_shortcut: e.target.checked })}
              className="w-4 h-4 rounded accent-(--kg-tint) cursor-pointer"
            />
            <span>{t("ps.shortcut")}</span>
          </label>

          <label className={`p-2.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer select-none ${bgSubtle} ${textPrimary}`}>
            <KaonaToggleCheckbox
              checked={cfg.live_pill_streaming}
              onChange={(e) => onPatchSettings({ live_pill_streaming: e.target.checked })}
              className="w-4 h-4 rounded accent-(--kg-tint) cursor-pointer"
            />
            <span>{t("ps.liveText")}</span>
          </label>

          <label className={`p-2.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer select-none ${bgSubtle} ${textPrimary}`}>
            <KaonaToggleCheckbox
              checked={cfg.live_pill_realtime_correction}
              disabled={!cfg.live_pill_streaming}
              onChange={(e) => onPatchSettings({ live_pill_realtime_correction: e.target.checked })}
              className="w-4 h-4 rounded accent-(--kg-tint) cursor-pointer"
            />
            <span>{t("ps.liveFix")}</span>
          </label>
        </div>
      </div>
    </div>
  );
};
