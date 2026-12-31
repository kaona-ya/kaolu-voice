import { ACCENT_CHOICES, applyAccentColor, readAccentColor, setAccentColor } from "../accentColor";
import { readWindowStyle, saveWindowStyle } from "../windowStyle";
import type { WindowStyle } from "../../../../vendor/kaolu-ui/1.0.2/kaolu-ui";
import { version as PACKAGE_VERSION } from "../../package.json";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { CURRENT_OS, IS_LINUX, IS_MAC, IS_WIN, IS_WINDOWS_STORE, osText, shortcutLabel } from "../platform";
import { recordShortcutParts } from "../shortcutKeys";
import { afterStartup, UPDATE_CHECK_AFTER_MS } from "../afterStartup";
import { updateAnswer } from "../updateAnswer";
import KaonaIdCard from "./KaonaIdCard";
import MacPermissionsCard from "./MacPermissionsCard";
import LinuxPermissionsCard from "./LinuxPermissionsCard";
import BugReportModal from "./BugReportModal";
import KaonaClipboardPanel from "./KaonaClipboardPanel";
import OnboardingTour from "./OnboardingTour";
import AskMemoryModal from "./AskMemoryModal";
import {
  AdminWindowsSettings,
  AudioStorageSettings,
  HardwareModelsSettings,
  McpSettings,
  MobilePairingSettings,
  StudioVoiceSettings,
  VaultSettings,
} from "./SettingsAdvancedCards";
import { LocalDictationCard } from "./LocalDictationCard";
import { PillAppearanceStudioCard } from "./PillAppearanceStudioCard";
import {
  getLanguageOption,
  TranslationKey,
  UI_LANGUAGES,
  UiLanguageSetting,
  useI18n,
} from "../i18n/I18nContext";
import { appLabel, styleDescription, styleName, voiceCommandName } from "../i18n/builtinNames";
import { useEscapeLayer } from "../escapeLayer";
import { HomeDictationCard } from "./HomeDictationCard";
import { MeetingsPage, type MeetingSetup } from "./MeetingsPage";
import { SystemNotice } from "./SystemNotice";
import { BRAND } from "../brand";
import {
  AlertTriangle,
  AppWindow,
  BookOpen,
  Bug,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Flame,
  Languages,
  Mic,
  MicOff,
  Palette,
  Pause,
  Pencil,
  PhoneCall,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Volume2,
  Wand2,
  Wifi,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import { InlineIcon, LangBadge } from "./InlineIcon";
import {
  flyToClipboardChip,
  isCalmMode,
  isSoundsMuted,
  KAONA_DICTATION_SOUNDS,
  playKaonaSound,
  setCalmMode,
  showKaonaToast,
} from "../kaonaKit";
import { KaonaCheck } from "./KaonaCheck";
import {
  KaonaCounter,
  KaonaHighlight,
  KaonaLikeIcon,
  KaonaSwapText,
  KaonaSoundSettings,
  KaonaToggleCheckbox,
  deleteWithUndo,
  playKaonaLike,
  useKaonaCascade,
} from "./KaonaMotionKit";
import {
  apiFetch,
  ConferenceItem,
  ContextBasketItem,
  DictionaryItem,
  ENGINE_HTTP,
  engineHeaders,
  openEngineSocket,
  webDictation,
  HistoryEntry,
  NoteItem,
  playSoundCue,
  SnippetItem,
  SpeakerVoiceprint,
  StatsData,
  StyleProfile,
  type WindowPrefs,
} from "../api";
import type { EngineSetupState } from "../api";
import { setPreviewNonAdmin, useAdminMode } from "../adminMode";
import { KaonaSelect } from "./KaonaSelect";
import { FlagArt, KuAccents, KuWheel, KuWindowStyle, SetFold, SetRow, SetSwitch, SetTitle } from "./KaoluUi";
import { SIDEBAR_WIDTH, VoiceSidebar } from "./VoiceSidebar";
import { WindowResizeHandles } from "./WindowResizeHandles";
import { ShortcutKeys } from "./ShortcutKeys";
import { SHORTCUT_DEFAULTS, SHORTCUT_DEFAULTS_MAC, shortcutDefault } from "../shortcutDefaults";
import { API_BASE } from "../services";
import { AppShortcutsHost, AppShortcutsList, WisprFlowNotice } from "./AppShortcuts";

import { EngineSetupCard } from "./EngineSetupCard";
import { AccountDataQuestion } from "./AccountDataQuestion";
import { MeetingsNotesQuestion } from "./MeetingsNotesQuestion";

type TabId =
  | "home"
  | "conference"
  | "dictionary"
  | "snippets"
  | "styles"
  | "notes"
  | "clipboard"
  | "audio"
  | "settings";

// Day heading of the dictation list, in sentence case ("Aujourd'hui", "Hier", "Lundi 14 décembre").
function formatDayGroupLabel(tsMs: number, localeCode: string = "en"): string {
  const d = new Date(tsMs);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 86400000;
  const firstUp = (s: string) => (s ? s.charAt(0).toLocaleUpperCase(localeCode) + s.slice(1) : s);
  try {
    const rtf = new Intl.RelativeTimeFormat(localeCode, { numeric: "auto" });
    if (tsMs >= todayStart) return firstUp(rtf.format(0, "day"));
    if (tsMs >= yesterdayStart) return firstUp(rtf.format(-1, "day"));
    return firstUp(
      d.toLocaleDateString(localeCode, {
        weekday: "long",
        day: "numeric",
        month: "long",
      })
    );
  } catch {
    if (tsMs >= todayStart) return "Today";
    if (tsMs >= yesterdayStart) return "Yesterday";
    return d.toDateString();
  }
}

const KAONA_THEMES: Array<{
  id: string;
  i18nKey: "kaona-dark" | "oled-black" | "violet-studio" | "warm-amber" | "frosted-slate" | "light-cream";
  swatchBg: string;
  accent: string;
}> = [
  {
    id: "default",
    i18nKey: "kaona-dark",
    swatchBg: "#0b0c10",
    accent: "#e3e6ec",
  },
  {
    id: "oled",
    i18nKey: "oled-black",
    swatchBg: "#000000",
    accent: "#c4a8ff",
  },
  {
    id: "violet",
    i18nKey: "violet-studio",
    swatchBg: "#110d1b",
    accent: "#c4a8ff",
  },
  {
    id: "warm",
    i18nKey: "warm-amber",
    swatchBg: "#13100d",
    accent: "#c4a8ff",
  },
  {
    id: "glass",
    i18nKey: "frosted-slate",
    swatchBg: "#080a10",
    accent: "#c4a8ff",
  },
  {
    id: "light",
    i18nKey: "light-cream",
    swatchBg: "#d3d6dd",
    accent: "#8f6fe0",
  },
];

/** Time left to the engine to load at launch, then to come back once lost, before the screen says so. */
const ENGINE_START_MS = 20000;
const ENGINE_LOST_MS = 5000;

// Shortcuts shown by the ? button of the sidebar.
const GUIDE_SHORTCUTS = [
  "shortcut_ptt",
  "shortcut_handsfree",
  "shortcut_selection_rewrite",
  "shortcut_quick_rephrase",
  "shortcut_vision_aware",
  "shortcut_conference_bookmark",
  "shortcut_paste_last",
];

// Below this width the sidebar stays folded to its rail (same breakpoint as the narrow rules in index.css).
const NARROW_VIEWPORT_QUERY = "(max-width: 700px)";
const INSP_DEFAULT_WIDTH = 282;
const INSP_MIN_WIDTH = 240;
const INSP_MAX_WIDTH = 480;
// Windows and Linux: kaona-api's update check, the one the "Check for updates" button makes, also
// runs by itself 10 seconds after launch (afterStartup) and every 6 hours, never in 100 % Strict
// Local mode nor in the Store build. macOS: mac-updater.cjs checks and tells the window.
const UPDATE_AUTO_EVERY_MS = 6 * 60 * 60 * 1000;

// Dictionary categories a user can pick. "learned" is set by the engine and only offered when editing.
const DICT_CATEGORIES = [
  { id: "kaona" },
  { id: "uppwind" },
  { id: "music" },
  { id: "video_photo" },
  { id: "tech" },
  { id: "personal" },
] as const;

export const Dashboard: React.FC = () => {
  const {
    lang,
    uiLanguageSetting,
    detectedSystemLang,
    setUiLanguage,
    syncFromSettingsPayload,
    t,
  } = useI18n();
  const [activeTab, setActiveTab] = useState<TabId>("home");
  const contentRef = useRef<HTMLDivElement>(null);
  const settingsPage = useRef<HTMLDivElement>(null);
  // Line of Settings to show at once (data-setting), unfolded when it is a folded one.
  const [settingLine, setSettingLine] = useState<{ id: string } | null>(null);
  const openSetting = (id: string) => {
    setActiveTab("settings");
    setSettingLine({ id });
  };
  useEffect(() => {
    const row = settingLine && settingsPage.current?.querySelector<HTMLElement>(`[data-setting="${settingLine.id}"]`);
    if (!row) return;
    if (row instanceof HTMLDetailsElement) row.open = true;
    row.scrollIntoView({ block: row instanceof HTMLDetailsElement ? "start" : "center" });
  }, [settingLine]);
  useEffect(() => {
    if (activeTab !== "settings") contentRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);
  const [windowStyle, setWindowStyle] = useState<WindowStyle>(() => readWindowStyle());
  const [kaonaTheme, setKaonaTheme] = useState<string>(() => {
    const saved = localStorage.getItem("kaona_theme") || "default";
    return KAONA_THEMES.some((t) => t.id === saved) ? saved : "default";
  });
  const [accentHex, setAccentHex] = useState<string>(() => readAccentColor());
  const [livingCoverOn, setLivingCoverOn] = useState<boolean>(() => {
    // Off unless the user turned it on. A value saved before the setting was renamed is cleared once;
    // after that the choice of the user is kept.
    if (localStorage.getItem("kaona_animated_bg_v2") !== "1") {
      localStorage.setItem("kaona_animated_bg_v2", "1");
      localStorage.removeItem("kaona_living_cover");
    }
    return localStorage.getItem("kaona_living_cover") === "1";
  });
  const [soundsEnabled, setSoundsEnabled] = useState<boolean>(() => !isSoundsMuted());
  useEffect(() => {
    // The Kit sends "kaona-sons" on any sound setting change (this window, another one, the tray).
    const sync = () => setSoundsEnabled(!isSoundsMuted());
    window.addEventListener("kaona-sons", sync);
    return () => window.removeEventListener("kaona-sons", sync);
  }, []);
  const [calmMode, setCalmModeState] = useState<boolean>(() => isCalmMode());
  const [netBanner, setNetBanner] = useState<"offline" | "restored" | null>(
    typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : null
  );
  // Width and folding of the sidebar: chosen with the mouse, kept by the shared kit (VoiceSidebar).
  const [sideWidth, setSideWidth] = useState<number>(SIDEBAR_WIDTH.usual);
  const [sideCollapsedPref, setSideCollapsed] = useState<boolean>(false);
  // Narrow window (phone width): the sidebar always shows as the icon rail, whatever the saved choice.
  const [narrowViewport, setNarrowViewport] = useState<boolean>(
    () => typeof window.matchMedia === "function" && window.matchMedia(NARROW_VIEWPORT_QUERY).matches
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(NARROW_VIEWPORT_QUERY);
    const onChange = () => setNarrowViewport(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const sideCollapsed = sideCollapsedPref || narrowViewport;
  // Windows: the window is transparent and the page draws its rounded shape (square once maximized).
  const [windowMaximized, setWindowMaximized] = useState(false);
  useEffect(() => window.kaonaElectron?.onDashboardMaximized?.(setWindowMaximized), []);
  const roundWindow = IS_WIN && Boolean(window.kaonaElectron) && !windowMaximized;
  useEffect(() => {
    const el = document.documentElement;
    if (roundWindow) el.setAttribute("data-round", "1");
    else el.removeAttribute("data-round");
    return () => el.removeAttribute("data-round");
  }, [roundWindow]);
  // The side panels resize from their inner edge; each width is kept between launches.
  const readPanelWidth = (key: string, fallback: number, min: number, max: number) => {
    try {
      const v = Number(localStorage.getItem(key));
      return Number.isFinite(v) && v >= min && v <= max ? v : fallback;
    } catch {
      return fallback;
    }
  };
  const [inspWidth, setInspWidth] = useState<number>(() =>
    readPanelWidth("kaona_insp_width", INSP_DEFAULT_WIDTH, INSP_MIN_WIDTH, INSP_MAX_WIDTH)
  );
  const handleStartInspResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture?.(e.pointerId);
    const rtl = document.documentElement.dir === "rtl";
    const x0 = e.clientX;
    const w0 = inspWidth;
    let last = w0;
    const onMove = (ev: PointerEvent) => {
      const dx = rtl ? ev.clientX - x0 : x0 - ev.clientX;
      last = Math.max(INSP_MIN_WIDTH, Math.min(INSP_MAX_WIDTH, w0 + dx));
      setInspWidth(last);
    };
    const onUp = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
      try {
        localStorage.setItem("kaona_insp_width", String(last));
      } catch {
        /* the width lasts for this session */
      }
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };
  const resetInspWidth = () => {
    setInspWidth(INSP_DEFAULT_WIDTH);
    try {
      localStorage.removeItem("kaona_insp_width");
    } catch {
      /* ignore */
    }
  };
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const [styleSavedFlash, setStyleSavedFlash] = useState<string | null>(null);
  const [pillResetFlash, setPillResetFlash] = useState<boolean>(false);
  const [bugModalOpen, setBugModalOpen] = useState<boolean>(false);
  const [suiteBridgeStatus, setSuiteBridgeStatus] = useState<any>(null);
  const [uipiBridgeInfo, setUipiBridgeInfo] = useState<any>(null);
  const [diarizationInfo, setDiarizationInfo] = useState<any>(null);
  const [vramFreedFlash, setVramFreedFlash] = useState<boolean>(false);

  const isDark = kaonaTheme !== "light";

  useEffect(() => {
    if (kaonaTheme === "default") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = kaonaTheme;
    }
  }, [kaonaTheme]);

  /** The colours of a theme while the wheel turns, before it is chosen. */
  const showKaonaTheme = (themeId: string) => {
    if (themeId === "default") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = themeId;
  };

  const selectKaonaTheme = (themeId: string) => {
    if (!KAONA_THEMES.some((t) => t.id === themeId)) return;
    setKaonaTheme(themeId);
    localStorage.setItem("kaona_theme", themeId);
    apiFetch("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ ui_theme: themeId === "light" ? "light" : "dark" }),
    }).catch(() => {});
  };

  const toggleLivingCover = () => {
    setLivingCoverOn((prev) => {
      const next = !prev;
      localStorage.setItem("kaona_living_cover", next ? "1" : "0");
      playKaonaSound(next ? "toggle-on" : "toggle-off");
      return next;
    });
  };

  const toggleCalmMode = () => {
    setCalmModeState((prev) => {
      const next = !prev;
      setCalmMode(next);
      playKaonaSound(next ? "toggle-on" : "toggle-off");
      return next;
    });
  };

  // s7·d5 — Network offline banner & Wi-Fi restored indicator
  useEffect(() => {
    let restoreTimer: number | null = null;
    const onOffline = () => {
      if (restoreTimer) window.clearTimeout(restoreTimer);
      setNetBanner("offline");
    };
    const onOnline = () => {
      if (restoreTimer) window.clearTimeout(restoreTimer);
      setNetBanner("restored");
      playKaonaSound("toggle-on");
      restoreTimer = window.setTimeout(() => setNetBanner(null), 2200);
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      if (restoreTimer) window.clearTimeout(restoreTimer);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  // s1·b9 + s13·w5 + s9·b3 — a clip from another device (never a local add): the
  // Kaona Kit toast, and the counter on the Kaolu Clipboard entry (`counter`) until the tab opens.
  const [clipUnseen, setClipUnseen] = useState<number>(0);
  const activeTabRef = useRef<string>("home");
  useEffect(() => {
    const bridge = window.kaonaElectron?.clipboard;
    if (!bridge?.onReceived) return;
    const off = bridge.onReceived((info) => {
      const count = Math.max(1, Number(info?.count) || 1);
      if (activeTabRef.current !== "clipboard") setClipUnseen((n) => Math.min(99, n + count));
      showKaonaToast({
        title: BRAND.app,
        text: info?.deviceName ? t("clip.toast.received", { device: info.deviceName }) : t("clip.toast.receivedAny"),
        when: t("clip.toast.now"),
        timeout: 4000,
        sound: "notify",
        actions: [
          {
            label: t("clip.toast.open"),
            run: () => setActiveTab("clipboard"),
          },
        ],
      });
    });
    return () => off();
  }, [t]);
  useEffect(() => {
    activeTabRef.current = activeTab;
    if (activeTab === "clipboard") setClipUnseen(0);
  }, [activeTab]);

  const [engineState, setEngineState] = useState<string>("idle");
  const [engineMode, setEngineMode] = useState<string>("dictation");
  // Bars are only drawn by the tour; the card of Home gets the level without drawing the page again.
  const [liveBars, setLiveBars] = useState<number[]>(Array(16).fill(0.08));
  const voiceLevelRef = useRef<((level: number) => void) | null>(null);
  const [liveWords, setLiveWords] = useState("");
  const listeningRef = useRef(false);
  const meetingModeRef = useRef(false);
  const onboardingOpenRef = useRef(false);

  // Version & Update checker state
  const [versionInfo, setVersionInfo] = useState<{
    version: string;
    build_date: string;
    changelog?: string[];
  }>({
    // La version de l'appli, connue sans le moteur de dictée ; la sienne la remplace quand il répond.
    version: window.kaonaElectron?.appVersion || PACKAGE_VERSION,
    build_date: "",
  });
  const [checkingUpdate, setCheckingUpdate] = useState<boolean>(false);
  const [updateBanner, setUpdateBanner] = useState<string | null>(null);
  // The search did not succeed: the banner has no check mark.
  const [updateSearchFailed, setUpdateSearchFailed] = useState(false);
  // Windows / Linux: a newer version found by « Check for updates », installed from the same place (no detour through Advanced).
  const [updateOffer, setUpdateOffer] = useState<{ version: string; notes: string } | null>(null);
  // A newer version known to exist (it drives the window bar's icon; the banner can be dismissed).
  const [availableUpdate, setAvailableUpdate] = useState<{ version: string; notes: string } | null>(null);
  // Settings > Startup & System Tray: close / Dock behaviour, kept by the main process.
  const [windowPrefs, setWindowPrefs] = useState<WindowPrefs | null>(null);
  useEffect(() => {
    window.kaonaElectron?.windowPrefs?.get().then(setWindowPrefs).catch(() => {});
  }, []);
  const updateWindowPrefs = (patch: Partial<Omit<WindowPrefs, "trayAvailable">>) => {
    window.kaonaElectron?.windowPrefs?.set(patch).then(setWindowPrefs).catch(() => {});
  };
  const adminMode = useAdminMode();
  const [updatePhase, setUpdatePhase] = useState<"idle" | "downloading" | "installing" | "error">("idle");
  const [updatePct, setUpdatePct] = useState<number>(0);
  const [updateError, setUpdateError] = useState<string>("");

  // Data states
  const [stats, setStats] = useState<StatsData | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [showRawMap, setShowRawMap] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [editingHistoryId, setEditingHistoryId] = useState<string | null>(null);
  const [editingHistoryText, setEditingHistoryText] = useState<string>("");
  const [llmStatus, setLlmStatus] = useState<any>(null);

  // Dictionary
  const [dictionary, setDictionary] = useState<DictionaryItem[]>([]);
  const [dictFilter, setDictFilter] = useState<string>("all");
  const [dictSearch, setDictSearch] = useState<string>("");
  const [dictOnlyReplacements, setDictOnlyReplacements] = useState<boolean>(false);
  const [editingDictId, setEditingDictId] = useState<string | null>(null);
  const [editingDictOrigWord, setEditingDictOrigWord] = useState<string>("");
  const [editingDictWord, setEditingDictWord] = useState<string>("");
  const [editingDictReplacement, setEditingDictReplacement] = useState<string>("");
  const [editingDictCategory, setEditingDictCategory] = useState<string>("kaona");
  const [newWord, setNewWord] = useState<string>("");
  const [newReplacement, setNewReplacement] = useState<string>("");
  const [newCategory, setNewCategory] = useState<string>("kaona");
  const dictImportRef = useRef<HTMLInputElement | null>(null);
  const [dictIoFlash, setDictIoFlash] = useState<string | null>(null);

  // Snippets
  const [snippets, setSnippets] = useState<SnippetItem[]>([]);
  const [newTrigger, setNewTrigger] = useState<string>("");
  const [newExpansion, setNewExpansion] = useState<string>("");
  const snipImportRef = useRef<HTMLInputElement | null>(null);
  const [snipIoFlash, setSnipIoFlash] = useState<string | null>(null);

  // Styles
  const [styles, setStyles] = useState<StyleProfile[]>([]);
  const [editingStyleId, setEditingStyleId] = useState<string | null>(null);
  const [stylePromptDraft, setStylePromptDraft] = useState<string>("");
  const [stylePatternsDraft, setStylePatternsDraft] = useState<string>("");
  const [styleLangDraft, setStyleLangDraft] = useState<string>("default");
  const [showNewStyleForm, setShowNewStyleForm] = useState<boolean>(false);
  const [newStyleName, setNewStyleName] = useState<string>("");
  const [newStyleDesc, setNewStyleDesc] = useState<string>("");
  const [newStylePatterns, setNewStylePatterns] = useState<string>("");
  const [newStylePrompt, setNewStylePrompt] = useState<string>("");
  const [newStyleLang, setNewStyleLang] = useState<string>("default");

  // Audio & GPU status
  const [audioData, setAudioData] = useState<any>(null);
  const [whisperStatus, setWhisperStatus] = useState<any>(null);
  const [ollamaStatus, setOllamaStatus] = useState<any>(null);

  // Notes / Scratchpad
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [noteTitleDraft, setNoteTitleDraft] = useState<string>("");
  const [noteContentDraft, setNoteContentDraft] = useState<string>("");
  const [recordingShortcutKey, setRecordingShortcutKey] = useState<string | null>(null);
  const [recordedParts, setRecordedParts] = useState<string[]>([]);
  const recordedPartsRef = useRef<string[]>([]);

  // Settings & API Keys (cached in localStorage so UI never flashes 'unconfigured' while Python engine boots)
  const [settings, setSettings] = useState<Record<string, any>>(() => {
    try {
      const s = localStorage.getItem("kaona_cached_settings");
      return s ? JSON.parse(s) : {};
    } catch {
      return {};
    }
  });
  const [maskedKeys, setMaskedKeys] = useState<Record<string, { configured: boolean; masked: string }>>(() => {
    try {
      const m = localStorage.getItem("kaona_cached_masked_keys");
      return m ? JSON.parse(m) : {};
    } catch {
      return {};
    }
  });
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({
    GEMINI_API_KEY: "",
    XAI_API_KEY: "",
    DEEPSEEK_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    OPENAI_API_KEY: "",
  });
  const [quickGeminiInput, setQuickGeminiInput] = useState<string>("");
  const [quickGeminiSaved, setQuickGeminiSaved] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<any>(null);
  const [testingLlm, setTestingLlm] = useState<boolean>(false);
  const [autoLearnCandidate, setAutoLearnCandidate] = useState<{
    id?: string;
    original: string;
    corrected: string;
    autoSaved?: boolean;
    needsReview?: boolean;
  } | null>(null);
  // Bumped whenever a learned variant may have changed, so the settings card reloads its lists.
  const [variantsTick, setVariantsTick] = useState(0);
  const [recoverableList, setRecoverableList] = useState<any[]>([]);
  const [retrievingId, setRetrievingId] = useState<string | null>(null);

  // Mode Conférence & Réunions (Mode Compacté + Mode Entier + Côte-à-Côte)
  const [conferences, setConferences] = useState<ConferenceItem[]>([]);
  const [activeConferenceId, setActiveConferenceId] = useState<string | null>(null);
  const recordingSeenRef = useRef<string | null>(null);
  const [meetingSetup, setMeetingSetup] = useState<MeetingSetup>({ title: "", people: "" });
  const [translateProgress, setTranslateProgress] = useState<{ id: string; done: number; total: number } | null>(null);

  // v2.4.0: Global Cross-Device Memory (`Ctrl+K`), Non-Blocking Glassmorphism Onboarding & Hybrid Notes
  const [askMemoryOpen, setAskMemoryOpen] = useState<boolean>(false);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(false);
  const onboardingCheckedRef = useRef<boolean>(false);
  onboardingOpenRef.current = onboardingOpen;

  // Automatic Call Detection state
  const [detectedCall, setDetectedCall] = useState<{
    app_name: string;
    window_title?: string;
  } | null>(null);

  // Vision-Aware (`Alt+!`) & Voice Commands Catalog
  const [voiceCommandsCatalog, setVoiceCommandsCatalog] = useState<any[]>([]);
  const [lastVisionCapture, setLastVisionCapture] = useState<any>(null);

  // v2.1.0: Context Basket (`Alt+Shift+!`), Voiceprints
  const [contextBasket, setContextBasket] = useState<ContextBasketItem[]>([]);
  const [newBasketText, setNewBasketText] = useState<string>("");
  const [newBasketLabel, setNewBasketLabel] = useState<string>("");
  const [voiceprints, setVoiceprints] = useState<SpeakerVoiceprint[]>([]);

  const handleAddContextBasketItem = async (captureSelection: boolean = false) => {
    try {
      const res = await apiFetch<any>("/api/context-basket/add", {
        method: "POST",
        body: JSON.stringify({
          text: captureSelection ? undefined : newBasketText.trim(),
          label: newBasketLabel.trim() || undefined,
          capture_selection: captureSelection,
        }),
      });
      const items = res?.items || res?.basket;
      if (Array.isArray(items)) {
        setContextBasket(items);
      }
      if (!captureSelection) {
        setNewBasketText("");
        setNewBasketLabel("");
      }
    } catch {}
  };

  const handleDeleteContextBasketItem = async (itemId: string) => {
    try {
      const res = await apiFetch<any>(`/api/context-basket/${itemId}`, { method: "DELETE" });
      const items = res?.items || res?.basket;
      if (Array.isArray(items)) {
        setContextBasket(items);
      }
    } catch {}
  };

  const handleClearContextBasket = async () => {
    try {
      await apiFetch("/api/context-basket", { method: "DELETE" });
      setContextBasket([]);
    } catch {}
  };

  const handleDeleteVoiceprint = async (speakerName: string) => {
    if (!speakerName) return;
    try {
      await apiFetch(`/api/voiceprints/${encodeURIComponent(speakerName)}`, { method: "DELETE" });
      setVoiceprints((prev) => prev.filter((vp) => vp.speaker_name !== speakerName));
    } catch {}
  };

  const handleToggleVoiceCommand = async (cmdId: string, enabled: boolean) => {
    const curCfg =
      settings.voice_commands_config && typeof settings.voice_commands_config === "object"
        ? { ...settings.voice_commands_config }
        : {};
    curCfg[cmdId] = enabled;
    await handleUpdateSetting("voice_commands_config", curCfg);
    setVoiceCommandsCatalog((prev) =>
      prev.map((c) => (c.id === cmdId ? { ...c, enabled } : c))
    );
  };

  const handleToggleAllVoiceCommands = async (enableAll: boolean, categoryFilter?: string) => {
    const curCfg =
      settings.voice_commands_config && typeof settings.voice_commands_config === "object"
        ? { ...settings.voice_commands_config }
        : {};
    for (const c of voiceCommandsCatalog) {
      if (!categoryFilter || c.category === categoryFilter) {
        curCfg[c.id] = enableAll;
      }
    }
    await handleUpdateSetting("voice_commands_config", curCfg);
    setVoiceCommandsCatalog((prev) =>
      prev.map((c) =>
        !categoryFilter || c.category === categoryFilter ? { ...c, enabled: enableAll } : c
      )
    );
  };

  const searchQueryRef = useRef<string>(searchQuery);
  searchQueryRef.current = searchQuery;
  const initialLoadedRef = useRef<boolean>(false);

  const refreshHistory = async (q?: string) => {
    try {
      const query = q !== undefined ? q : searchQueryRef.current;
      const [hist, stat, recs] = await Promise.all([
        apiFetch<HistoryEntry[]>(`/api/history?limit=100&search=${encodeURIComponent(query)}`),
        apiFetch<StatsData>("/api/stats"),
        apiFetch<any[]>("/api/recovery").catch(() => []),
      ]);
      setHistory(hist);
      setStats(stat);
      setRecoverableList(Array.isArray(recs) ? recs : []);
    } catch {}
  };

  const refreshDictionary = async () => {
    try {
      const dict = await apiFetch<DictionaryItem[]>("/api/dictionary");
      setDictionary(dict);
    } catch {}
  };

  const refreshSnippets = async () => {
    try {
      const snips = await apiFetch<SnippetItem[]>("/api/snippets");
      setSnippets(snips);
    } catch {}
  };

  const refreshNotes = async () => {
    try {
      const nts = await apiFetch<NoteItem[]>("/api/notes");
      setNotes(nts);
    } catch {}
  };

  const refreshConferences = async () => {
    try {
      const confs = await apiFetch<ConferenceItem[]>("/api/conferences");
      if (Array.isArray(confs)) {
        setConferences(confs);
        setActiveConferenceId((prev) => {
          if (prev && confs.some((c) => c.id === prev)) return prev;
          return confs.length > 0 ? confs[0].id : null;
        });
      }
    } catch {}
  };

  const refreshAudioDevices = async () => {
    try {
      const aud = await apiFetch("/api/audio/devices");
      setAudioData(aud);
    } catch {}
  };

  const loadCore = async () => {
    try {
      const [st, hist, stat, recs] = await Promise.all([
        apiFetch("/api/status"),
        apiFetch<HistoryEntry[]>(`/api/history?limit=100&search=${encodeURIComponent(searchQueryRef.current)}`),
        apiFetch<StatsData>("/api/stats"),
        apiFetch<any[]>("/api/recovery").catch(() => []),
      ]);
      setEngineState(st.state || "idle");
      setEngineMode(st.mode || "dictation");
      setWhisperStatus(st.whisper);
      setSuiteBridgeStatus(st.suite_bridge || null);
      setUipiBridgeInfo(st.uipi_bridge || null);
      setDiarizationInfo(st.diarization || null);
      setOllamaStatus(st.ollama);
      setLlmStatus(st.llm_status || null);
      if (st.detected_call?.app_name) {
        setDetectedCall(st.detected_call);
      }
      setSettings(st.settings || {});
      syncFromSettingsPayload(st.settings, st.detected_system_language);
      if (!onboardingCheckedRef.current && st.settings) {
        onboardingCheckedRef.current = true;
        if (
          !st.settings.onboarding_completed &&
          localStorage.getItem("kaona_onboarding_seen") !== "1"
        ) {
          setOnboardingOpen(true);
        }
      }
      setMaskedKeys(st.api_keys || {});
      try {
        localStorage.setItem("kaona_cached_settings", JSON.stringify(st.settings || {}));
        if (st.api_keys) {
          localStorage.setItem("kaona_cached_masked_keys", JSON.stringify(st.api_keys));
        }
      } catch {}
      setHistory(hist);
      setStats(stat);
      setRecoverableList(Array.isArray(recs) ? recs : []);
      return true;
    } catch {
      return false;
    }
  };

  const loadExtras = async (includeStaticProfile: boolean = false) => {
    try {
      const [dict, snips, styls, aud, nts, confs, vcRes, visState, basketRes, vpRes] =
        await Promise.all([
          apiFetch<DictionaryItem[]>("/api/dictionary").catch(() => []),
          apiFetch<SnippetItem[]>("/api/snippets").catch(() => []),
          apiFetch<StyleProfile[]>("/api/styles").catch(() => []),
          apiFetch("/api/audio/devices").catch(() => null),
          apiFetch<NoteItem[]>("/api/notes").catch(() => []),
          apiFetch<ConferenceItem[]>("/api/conferences").catch(() => []),
          apiFetch("/api/voice-commands").catch(() => null),
          apiFetch("/api/vision-aware/state").catch(() => null),
          apiFetch("/api/context-basket").catch(() => null),
          apiFetch("/api/voiceprints").catch(() => null),
        ]);
      setDictionary(dict);
      setSnippets(snips);
      setStyles(styls);
      if (aud) setAudioData(aud);
      setNotes(nts);
      if (Array.isArray(confs)) {
        setConferences(confs);
        setActiveConferenceId((prev) => {
          if (prev && confs.some((c) => c.id === prev)) return prev;
          return confs.length > 0 ? confs[0].id : null;
        });
      }
      if (vcRes?.commands) setVoiceCommandsCatalog(vcRes.commands);
      if (visState?.last_capture) setLastVisionCapture(visState.last_capture);
      const basketItems = basketRes?.items || basketRes?.basket;
      if (Array.isArray(basketItems)) setContextBasket(basketItems);
      const vpList = Array.isArray(vpRes) ? vpRes : vpRes?.voiceprints;
      if (Array.isArray(vpList)) setVoiceprints(vpList);
      if (includeStaticProfile) {
        const ver = await apiFetch("/api/version").catch(() => null);
        if (ver?.version) setVersionInfo(ver);
      }
    } catch {}
  };

  const loadAll = async (full: boolean = false) => {
    const ok = await loadCore();
    if (!ok) {
      window.setTimeout(() => loadAll(full), 700);
      return;
    }
    if (!initialLoadedRef.current || full) {
      initialLoadedRef.current = true;
      await loadExtras(true);
    }
  };

  useEffect(() => {
    loadAll(true);
  }, []);

  // Global `Ctrl+K` / `Cmd+K` shortcut to open « Ask Kaolu Memory » from anywhere in the app
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setAskMemoryOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!initialLoadedRef.current) return;
    const t = window.setTimeout(() => {
      refreshHistory(searchQuery);
    }, 180);
    return () => window.clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    // The engine restarts in a second or two after an update or a wake: said only when it lasts.
    let downTimer: number | null = window.setTimeout(() => setEngineLink("down"), ENGINE_START_MS);

    const connect = () => {
      ws = openEngineSocket();
      ws.onopen = () => {
        if (downTimer) window.clearTimeout(downTimer);
        downTimer = null;
        setEngineLink("up");
      };
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.type === "connected") {
            if (data.detected_call?.app_name) {
              setDetectedCall(data.detected_call);
            }
            if (Array.isArray(data.context_basket)) {
              setContextBasket(data.context_basket);
            }
            loadCore();
          } else if (data.type === "settings_updated" && data.settings) {
            setSettings(data.settings);
            syncFromSettingsPayload(data.settings);
            try {
              localStorage.setItem("kaona_cached_settings", JSON.stringify(data.settings));
            } catch {}
          } else if (data.type === "call_detected") {
            if (data.call?.app_name) {
              setDetectedCall(data.call);
            }
          } else if (data.type === "call_dismissed") {
            setDetectedCall(null);
          } else if (data.type === "state_changed") {
            setEngineState(data.state === "injected" || data.state === "cancelled" ? "idle" : data.state);
            if (data.mode) setEngineMode(data.mode);
            if (data.mode) meetingModeRef.current = data.mode === "conference";
            // The last words stay on screen until the next dictation.
            if (data.state === "listening" && !listeningRef.current) setLiveWords("");
            listeningRef.current = data.state === "listening";
            if (data.state === "injected" || data.recoverable?.id) {
              refreshHistory();
            }
          } else if (
            data.type === "recoverable_updated" ||
            data.type === "recoverable_removed" ||
            data.type === "recoverable_cleared"
          ) {
            refreshHistory();
          } else if (data.type === "context_updated" || data.type === "mode_promoted") {
            if (data.mode) setEngineMode(data.mode);
          } else if (data.type === "audio_level") {
            // Room noise reads up to about .09.
            voiceLevelRef.current?.(Math.max(0, ((Number(data.rms) || 0) - 0.09) / 0.91));
            if (onboardingOpenRef.current && Array.isArray(data.bars)) setLiveBars(data.bars);
          } else if (data.type === "live_transcript") {
            if (data.text && !meetingModeRef.current) setLiveWords(String(data.text));
          } else if (data.type === "dictation_live_text" && typeof data.text === "string") {
            setLiveWords(data.text);
          } else if (data.type === "mobile_home_autoflush" && typeof data.summary === "string") {
            // Phone back home and synced: a system notification (was a PowerShell toast).
            try {
              if (typeof Notification !== "undefined" && Notification.permission !== "denied") {
                new Notification(BRAND.app, { body: data.summary, silent: true });
              }
            } catch {}
          } else if (data.type === "mobile_device_enrolled") {
            // Chaque inscription d'un appareil sur la passerelle est signalée par une
            // notification système (sonore), avec la portée et l'adresse vues par le PC.
            try {
              if (typeof Notification !== "undefined" && Notification.permission !== "denied") {
                const vars = {
                  name: String(data.name || "?").slice(0, 60),
                  ip: String(data.ip || "?").slice(0, 45),
                };
                new Notification(t("adv.pairingEnrolledTitle"), {
                  body:
                    data.scope === "full"
                      ? t("adv.pairingEnrolledFull", vars)
                      : t("adv.pairingEnrolledContinuity", vars),
                  silent: false,
                });
              }
            } catch {}
          } else if (data.type === "history_updated") {
            if (data.entry?.polished_text) {
              setLiveWords(data.entry.polished_text);
            }
            refreshHistory();
          } else if (data.type === "watchdog_event") {
            loadCore();
          } else if (data.type === "auto_learn_candidate") {
            setAutoLearnCandidate({
              id: data.id,
              original: data.original,
              corrected: data.corrected,
              autoSaved: Boolean(data.auto_saved),
              needsReview: Boolean(data.needs_review),
            });
            setVariantsTick((n) => n + 1);
            refreshDictionary();
          } else if (data.type === "auto_learn_removed") {
            setAutoLearnCandidate(null);
            setVariantsTick((n) => n + 1);
            refreshDictionary();
          } else if (data.type === "learned_variants_updated") {
            setVariantsTick((n) => n + 1);
          } else if (data.type === "dictionary_updated") {
            setVariantsTick((n) => n + 1);
            refreshDictionary();
          } else if (data.type === "styles_updated") {
            if (Array.isArray(data.styles)) {
              setStyles(data.styles);
            }
          } else if (
            data.type === "conference_translate_progress"
          ) {
            setTranslateProgress({ id: data.conference_id, done: data.done, total: data.total });
          } else if (
            data.type === "conference_updated" ||
            data.type === "conference_segment" ||
            data.type === "conference_completed" ||
            data.type === "conference_deleted" ||
            data.type === "conference_bookmark_added"
          ) {
            // A new recording and a finished one come to the front; any other change leaves the open meeting.
            const meeting = data.conference;
            if (meeting?.id) {
              const isNew = meeting.status === "recording" && recordingSeenRef.current !== meeting.id;
              if (isNew) recordingSeenRef.current = meeting.id;
              if (isNew || data.type === "conference_completed") setActiveConferenceId(meeting.id);
            }
            refreshConferences();
          } else if (data.type === "context_basket_updated") {
            const items = data.items || data.basket;
            if (Array.isArray(items)) {
              setContextBasket(items);
            }
          } else if (data.type === "voiceprints_updated") {
            if (Array.isArray(data.voiceprints)) {
              setVoiceprints(data.voiceprints);
            } else {
              apiFetch<any>("/api/voiceprints")
                .then((vpRes) => {
                  const vpList = Array.isArray(vpRes) ? vpRes : vpRes?.voiceprints;
                  if (Array.isArray(vpList)) setVoiceprints(vpList);
                })
                .catch(() => {});
            }
          } else if (data.type === "vision_architect_completed") {
            if (data.result) {
              setLastVisionCapture(data.result);
            }
          } else if (data.type === "notes_updated") {
            refreshNotes();
          } else if (data.type === "reload_window") {
            window.location.reload();
          } else if (data.type === "vram_governor_event") {
            loadCore();
          } else if (data.type === "vault_restored") {
            loadAll(true);
          } else if (data.type === "uipi_bridge_updated") {
            if (data.status) setUipiBridgeInfo(data.status);
          }
        } catch {}
      };
      ws.onclose = () => {
        if (!downTimer) downTimer = window.setTimeout(() => setEngineLink("down"), ENGINE_LOST_MS);
        reconnectTimer = window.setTimeout(connect, 1500);
      };
    };

    connect();
    retryEngineRef.current = () => {
      if (ws && ws.readyState <= WebSocket.OPEN) return;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      connect();
    };
    return () => {
      if (downTimer) window.clearTimeout(downTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, []);

  const handleCheckUpdate = async () => {
    // Microsoft Store build: the Store installs updates, never a request to kaona-api.
    if (IS_WINDOWS_STORE) return;
    setCheckingUpdate(true);
    setUpdateBanner(null);
    setUpdateSearchFailed(false);
    const sayNoAnswer = () => {
      setUpdateSearchFailed(true);
      setUpdateBanner(t("upd.noAnswer"));
    };
    // macOS: the app updates itself (electron/mac-updater.cjs asks, installs and relaunches).
    const macUpdate = (window as any).kaonaElectron?.checkMacUpdate;
    if (Boolean(settings?.strict_local_only)) {
      setUpdateBanner(t("upd.strictLocal"));
      setCheckingUpdate(false);
      return;
    }
    if (IS_MAC && macUpdate) {
      try {
        const r = await macUpdate();
        if (r === "not-asked") return sayNoAnswer();
        setUpdateSearchFailed(!["up-to-date", "later", "installed"].includes(r));
        setUpdateBanner(
          r === "up-to-date"
            ? t("upd.upToDate", { version: versionInfo.version })
            : r === "later"
              ? t("upd.later")
              : r === "installed"
                ? t("upd.restarting")
                : t("upd.checkFailed", { reason: String(r) })
        );
      } finally {
        setCheckingUpdate(false);
      }
      return;
    }
    try {
      let remoteData: any = null;
      try {
        if (!API_BASE) throw new Error("update server not configured");
        const r = await fetch(
          `${API_BASE}/v1/updates/speech/check?version=${encodeURIComponent(versionInfo.version)}&platform=${IS_MAC ? "darwin-aarch64" : IS_LINUX ? "linux-x86_64" : "windows-x86_64"}`,
          { signal: AbortSignal.timeout(3500) }
        );
        if (r.ok) remoteData = await r.json();
      } catch {
        // fallback local engine
      }
      const res = await apiFetch("/api/version/check-update", { method: "POST" }).catch(() => null);
      if (res?.version) {
        setVersionInfo((prev) => ({ ...prev, version: res.version, build_date: res?.build_date || prev.build_date }));
      }
      const found = updateAnswer(remoteData, res, versionInfo.version);
      if (!found) {
        sayNoAnswer();
      } else if (found.available) {
        // The installer is never opened from a browser download (it would skip the Ed25519 check):
        // the engine downloads it, checks its SHA-256 and signature, and only
        // then runs it. On macOS, mac-updater.cjs does the same and asks before installing.
        setAvailableUpdate({ version: found.version.slice(0, 32), notes: found.notes.slice(0, 400) });
        if (IS_MAC) {
          setUpdateBanner(t("win.updateAvailable", { version: found.version }));
          const kaonaEl = (window as unknown as { kaonaElectron?: { checkMacUpdate?: () => Promise<string> } }).kaonaElectron;
          void kaonaEl?.checkMacUpdate?.().catch(() => {});
        } else {
          setUpdatePhase("idle");
          setUpdateError("");
          setUpdateOffer({ version: found.version, notes: found.notes.slice(0, 400) });
        }
      } else {
        // A plain "up to date" state, nothing offered to reinstall.
        setUpdateBanner(`${BRAND.app} · ${t("updates.upToDate", { version: found.version })}`);
      }
      // Sans moteur, le chargement du démarrage l'attend déjà.
      if (!engineMissing) await loadAll();
    } catch {
      sayNoAnswer();
    } finally {
      setCheckingUpdate(false);
    }
  };

  // The small "update available" icon next to Minimize: shown from the moment a newer version is
  // known (button, automatic check below, or mac-updater.cjs), even after "Later" on the banner.
  useEffect(() => {
    const off = window.kaonaElectron?.onUpdateAvailable?.((info) => {
      const version = String(info?.version || "").slice(0, 32);
      if (version) setAvailableUpdate((prev) => prev ?? { version, notes: "" });
    });
    if (IS_MAC || IS_WINDOWS_STORE) return () => off?.();
    let stopped = false;
    const run = async () => {
      if (stopped) return;
      try {
        // As mac-updater.cjs: the engine's own answer, read now. No answer (engine not
        // ready) or 100 % Strict Local: no request this time.
        // Moteur jamais lancé : personne à interroger, et le mode local strict n'a pas pu être activé.
        const neverRan = (await window.kaonaElectron?.engineNeverRan?.()) === true;
        const [engineSettings, engineVersion] = neverRan
          ? [{ strict_local_only: false }, { version: window.kaonaElectron?.appVersion }]
          : await Promise.all([
              apiFetch<Record<string, unknown>>("/api/settings"),
              apiFetch<{ version?: unknown }>("/api/version"),
            ]);
        const version = String(engineVersion?.version || "");
        if (stopped || engineSettings?.strict_local_only !== false || !version || !API_BASE) return;
        const r = await fetch(
          `${API_BASE}/v1/updates/speech/check?version=${encodeURIComponent(version)}&platform=${IS_LINUX ? "linux-x86_64" : "windows-x86_64"}`,
          { signal: AbortSignal.timeout(5000) }
        );
        if (!r.ok) return;
        const data = await r.json();
        if (!stopped && data?.updateAvailable && data?.url && data?.latestVersion) {
          setAvailableUpdate({ version: String(data.latestVersion).slice(0, 32), notes: String(data.notes || "").slice(0, 400) });
        }
      } catch {}
    };
    const cancelFirst = afterStartup(run, UPDATE_CHECK_AFTER_MS);
    const every = window.setInterval(run, UPDATE_AUTO_EVERY_MS);
    return () => {
      stopped = true;
      off?.();
      cancelFirst();
      window.clearInterval(every);
    };
  }, []);

  const openAvailableUpdate = () => {
    if (!availableUpdate) return;
    if (IS_MAC) {
      // mac-updater.cjs asks « Installer et relancer » / « Plus tard » itself.
      void window.kaonaElectron?.checkMacUpdate?.().catch(() => {});
      return;
    }
    if (!updateOffer) {
      setUpdatePhase("idle");
      setUpdateError("");
      setUpdateOffer(availableUpdate);
    }
    contentRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Windows, Linux : sans le moteur qui installe la mise à jour, la page de l'appli s'ouvre dans le navigateur.
  const handleOpenDownloadPage = async () => {
    const opened = await window.kaonaElectron?.openDownloadPage?.().catch(() => false);
    setUpdateError(opened ? "" : t("upd.downloadFailed"));
    setUpdatePhase(opened ? "idle" : "error");
  };

  // One step: download, verify (SHA-256 + Ed25519, in the engine), install over the current version, restart.
  const handleInstallUpdateNow = async () => {
    if (!updateOffer || IS_WINDOWS_STORE) return;
    setUpdateError("");
    setUpdatePhase("downloading");
    setUpdatePct(0);
    const poll = window.setInterval(async () => {
      try {
        const v = await apiFetch<any>("/api/version");
        const pct = Number(v?.ota_state?.progress_pct);
        if (Number.isFinite(pct)) setUpdatePct(Math.max(0, Math.min(100, Math.round(pct))));
      } catch {}
    }, 700);
    try {
      const dl = await apiFetch<any>("/api/version/download-update", { method: "POST" });
      if (!dl?.ok) throw new Error(String(dl?.error || t("upd.downloadFailed")));
      setUpdatePct(100);
      setUpdatePhase("installing");
      const ap = await apiFetch<any>("/api/version/apply-update?silent=true", { method: "POST" });
      if (!ap?.ok) throw new Error(String(ap?.error || "Installation impossible."));
      // The installer now closes this window, replaces the files and starts the new version.
    } catch (e: any) {
      setUpdateError(String(e?.message || e));
      setUpdatePhase("error");
    } finally {
      window.clearInterval(poll);
    }
  };

  const handleQuickSaveGemini = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickGeminiInput.trim()) return;
    const res = await apiFetch("/api/keys", {
      method: "PUT",
      body: JSON.stringify({ GEMINI_API_KEY: quickGeminiInput.trim() }),
    });
    setMaskedKeys(res);
    setQuickGeminiInput("");
    setQuickGeminiSaved(true);
    setTimeout(() => setQuickGeminiSaved(false), 4000);
    await apiFetch("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ llm_provider: "gemini", pipeline_mode: "hybrid_turbo" }),
    });
    loadAll();
  };

  // The engine's socket: « connecting » until it answers, « down » when it has not for a while.
  const [engineLink, setEngineLink] = useState<"connecting" | "up" | "down">("connecting");
  const retryEngineRef = useRef<() => void>(() => {});
  const retryEngine = (patienceMs = ENGINE_LOST_MS) => {
    setEngineLink("connecting");
    window.setTimeout(() => setEngineLink((now) => (now === "connecting" ? "down" : now)), patienceMs);
    retryEngineRef.current();
  };
  // Not installed yet (EngineSetupCard asks, then installs): the card already says it, no alert.
  // Just installed: the engine has its first start before it, so the wait begins again.
  const [engineSetup, setEngineSetup] = useState<EngineSetupState>("ready");
  const engineSetupBefore = useRef<EngineSetupState>("ready");
  const onEngineSetup = useCallback((state: EngineSetupState) => {
    const installed = engineSetupBefore.current !== "ready" && state === "ready";
    engineSetupBefore.current = state;
    setEngineSetup(state);
    if (installed) retryEngine(ENGINE_START_MS);
  }, []);
  const engineMissing = engineSetup !== "ready";
  // The web demo has no engine: the browser writes the text.
  const engineDown = engineLink === "down" && !engineMissing && !webDictation();
  const engineWaiting = engineLink === "connecting" && !engineMissing && !webDictation();
  const noMicrophone = Array.isArray(audioData?.devices) && audioData.devices.length === 0 && !webDictation();

  // Kaona Kit 1.2.0: a deleted row leaves at once (dissolve), the real deletion waits for the
  // « Undo » bar (undoBar). Keys: "history:<id>", "dict:<id>", "snippet:<id>", "note:<id>".
  const [pendingDelete, setPendingDelete] = useState<Set<string>>(() => new Set());
  const markPendingDelete = (key: string, on: boolean) =>
    setPendingDelete((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const rowOf = (el?: Element | null) => (el ? el.closest("[data-kcascade-key]") : null);
  const historyListRef = useRef<HTMLDivElement | null>(null);
  const dictListRef = useRef<HTMLDivElement | null>(null);
  const snippetListRef = useRef<HTMLDivElement | null>(null);
  const noteListRef = useRef<HTMLDivElement | null>(null);

  const handleCopy = async (entry: HistoryEntry, fromEl?: Element | null) => {
    await navigator.clipboard.writeText(entry.polished_text);
    playKaonaSound("copy");
    flyToClipboardChip(fromEl || null);
    setCopiedId(entry.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleRetry = async (entryId: string) => {
    setRetryingId(entryId);
    try {
      await apiFetch(`/api/history/${entryId}/retry`, { method: "POST" });
      await refreshHistory();
    } finally {
      setRetryingId(null);
    }
  };

  const handleDeleteHistory = (entryId: string, fromEl?: Element | null) => {
    const key = `history:${entryId}`;
    deleteWithUndo(rowOf(fromEl), {
      text: t("undo.dictationDeleted"),
      undoLabel: t("undo.undo"),
      hide: () => markPendingDelete(key, true),
      restore: () => markPendingDelete(key, false),
      commit: async () => {
        await apiFetch(`/api/history/${entryId}`, { method: "DELETE" });
        setHistory((prev) => prev.filter((h) => h.id !== entryId));
        markPendingDelete(key, false);
        refreshHistory();
      },
    });
  };

  const handleSaveHistoryEdit = async (entryId: string) => {
    if (!editingHistoryText.trim()) return;
    await apiFetch(`/api/history/${entryId}`, {
      method: "PUT",
      body: JSON.stringify({ polished_text: editingHistoryText.trim(), learn_diff: true }),
    });
    try {
      await navigator.clipboard.writeText(editingHistoryText.trim());
      setCopiedId(entryId);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {}
    setEditingHistoryId(null);
    setEditingHistoryText("");
    refreshHistory();
  };

  const handleAddDictionary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWord.trim()) return;
    await apiFetch("/api/dictionary", {
      method: "POST",
      body: JSON.stringify({
        word: newWord.trim(),
        replacement: newReplacement.trim() || null,
        category: newCategory,
      }),
    });
    setNewWord("");
    setNewReplacement("");
    refreshDictionary();
  };

  const handleDeleteDictionary = (id: string, fromEl?: Element | null) => {
    const key = `dict:${id}`;
    if (editingDictId === id) {
      setEditingDictId(null);
    }
    deleteWithUndo(rowOf(fromEl), {
      text: t("undo.wordDeleted"),
      undoLabel: t("undo.undo"),
      hide: () => markPendingDelete(key, true),
      restore: () => markPendingDelete(key, false),
      commit: async () => {
        await apiFetch(`/api/dictionary/${id}`, { method: "DELETE" });
        setDictionary((prev) => prev.filter((d) => d.id !== id));
        markPendingDelete(key, false);
      },
    });
  };

  const handleToggleDictionaryActive = async (item: DictionaryItem) => {
    const active = !item.is_active;
    setDictionary((prev) => prev.map((d) => (d.id === item.id ? { ...d, is_active: active ? 1 : 0 } : d)));
    try {
      await apiFetch(`/api/dictionary/${encodeURIComponent(item.id)}/active`, {
        method: "PUT",
        body: JSON.stringify({ active }),
      });
    } catch {
      refreshDictionary();
    }
  };

  const handleStartEditDictionary = (item: DictionaryItem) => {
    setEditingDictId(item.id);
    setEditingDictOrigWord(item.word);
    setEditingDictWord(item.word);
    setEditingDictReplacement(item.replacement || "");
    setEditingDictCategory(item.category || "tech");
  };

  const handleSaveEditDictionary = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const w = editingDictWord.trim();
    if (!w || !editingDictId) return;
    if (w.toLowerCase() !== editingDictOrigWord.trim().toLowerCase()) {
      await apiFetch(`/api/dictionary/${editingDictId}`, { method: "DELETE" });
    }
    await apiFetch("/api/dictionary", {
      method: "POST",
      body: JSON.stringify({
        word: w,
        replacement: editingDictReplacement.trim() || null,
        category: editingDictCategory,
      }),
    });
    setEditingDictId(null);
    refreshDictionary();
  };

  const handleExportDictionary = async (fmt: "csv" | "json") => {
    try {
      const r = await fetch(`${ENGINE_HTTP}/api/dictionary/export?format=${fmt}`, {
        headers: engineHeaders(),
      });
      if (!r.ok) return;
      const content = fmt === "csv" ? await r.text() : JSON.stringify(await r.json(), null, 2);
      const blob = new Blob([content], {
        type: fmt === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kaona-dictionary.${fmt}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {}
  };

  const handleImportDictionaryFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const rawText = await file.text();
      let bodyPayload: Record<string, any> = { csv: rawText };
      if (file.name.toLowerCase().endsWith(".json") || rawText.trim().startsWith("{") || rawText.trim().startsWith("[")) {
        try {
          const parsed = JSON.parse(rawText);
          bodyPayload = Array.isArray(parsed) ? { items: parsed } : { data: parsed };
        } catch {}
      }
      const res = await apiFetch<{ imported?: number }>("/api/dictionary/import", {
        method: "POST",
        body: JSON.stringify(bodyPayload),
      });
      setDictIoFlash(t("dict.imported", { count: res?.imported ?? 0 }));
      window.setTimeout(() => setDictIoFlash(null), 4000);
      refreshDictionary();
    } catch {}
  };

  const handleAddSnippet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTrigger.trim() || !newExpansion.trim()) return;
    await apiFetch("/api/snippets", {
      method: "POST",
      body: JSON.stringify({
        trigger_phrase: newTrigger.trim(),
        expansion: newExpansion.trim(),
        category: "general",
      }),
    });
    setNewTrigger("");
    setNewExpansion("");
    refreshSnippets();
  };

  const handleDeleteSnippet = (id: string, fromEl?: Element | null) => {
    const key = `snippet:${id}`;
    deleteWithUndo(rowOf(fromEl), {
      text: t("undo.snippetDeleted"),
      undoLabel: t("undo.undo"),
      hide: () => markPendingDelete(key, true),
      restore: () => markPendingDelete(key, false),
      commit: async () => {
        await apiFetch(`/api/snippets/${id}`, { method: "DELETE" });
        setSnippets((prev) => prev.filter((s) => s.id !== id));
        markPendingDelete(key, false);
      },
    });
  };

  const handleExportSnippets = async (fmt: "csv" | "json") => {
    try {
      const r = await fetch(`${ENGINE_HTTP}/api/snippets/export?format=${fmt}`, {
        headers: engineHeaders(),
      });
      if (!r.ok) return;
      const content = fmt === "csv" ? await r.text() : JSON.stringify(await r.json(), null, 2);
      const blob = new Blob([content], {
        type: fmt === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kaona-snippets.${fmt}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {}
  };

  const handleImportSnippetsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const rawText = await file.text();
      let bodyPayload: Record<string, any> = { csv: rawText };
      if (file.name.toLowerCase().endsWith(".json") || rawText.trim().startsWith("{") || rawText.trim().startsWith("[")) {
        try {
          const parsed = JSON.parse(rawText);
          bodyPayload = Array.isArray(parsed) ? { items: parsed } : { data: parsed };
        } catch {}
      }
      const res = await apiFetch<{ imported?: number }>("/api/snippets/import", {
        method: "POST",
        body: JSON.stringify(bodyPayload),
      });
      setSnipIoFlash(t("snip.importedN", { n: res?.imported ?? 0 }));
      window.setTimeout(() => setSnipIoFlash(null), 4000);
      refreshSnippets();
    } catch {}
  };

  const handleCreateStyle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStyleName.trim()) return;
    const patterns = newStylePatterns
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const created = await apiFetch<StyleProfile>("/api/styles", {
      method: "POST",
      body: JSON.stringify({
        name: newStyleName.trim(),
        description: newStyleDesc.trim(),
        app_patterns: patterns,
        tone_prompt:
          newStylePrompt.trim() ||
          t("sty.defaultPrompt"),
        language: newStyleLang || "default",
      }),
    });
    setNewStyleName("");
    setNewStyleDesc("");
    setNewStylePatterns("");
    setNewStylePrompt("");
    setNewStyleLang("default");
    setShowNewStyleForm(false);
    if (created?.id) {
      setStyleSavedFlash(created.id);
      window.setTimeout(() => {
        setStyleSavedFlash((prev) => (prev === created.id ? null : prev));
      }, 3500);
    }
    const styls = await apiFetch<StyleProfile[]>("/api/styles").catch(() => null);
    if (styls) setStyles(styls);
  };

  const handleDeleteStyle = (profileId: string) => {
    if (profileId === "default") return;
    const key = `style:${profileId}`;
    deleteWithUndo(null, {
      text: t("sty.deleted"),
      undoLabel: t("undo.undo"),
      hide: () => markPendingDelete(key, true),
      restore: () => markPendingDelete(key, false),
      commit: async () => {
        await apiFetch(`/api/styles/${profileId}`, { method: "DELETE" });
        setStyles((prev) => prev.filter((s) => s.id !== profileId));
        markPendingDelete(key, false);
      },
    });
  };

  const handleSaveStyle = async (profileId: string) => {
    const patterns = stylePatternsDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    await apiFetch(`/api/styles/${profileId}`, {
      method: "PUT",
      body: JSON.stringify({
        tone_prompt: stylePromptDraft,
        app_patterns: patterns,
        language: styleLangDraft || "default",
      }),
    });
    setEditingStyleId(null);
    setStyleSavedFlash(profileId);
    window.setTimeout(() => {
      setStyleSavedFlash((prev) => (prev === profileId ? null : prev));
    }, 3500);
    const styls = await apiFetch<StyleProfile[]>("/api/styles").catch(() => null);
    if (styls) setStyles(styls);
  };

  const handleUpdateSetting = async (key: string, value: any) => {
    const next = { ...settings, [key]: value };
    setSettings(next);
    if (key === "whisper_language") {
      window.kaonaElectron?.setDictationLanguage?.(String(value));
    }
    try {
      localStorage.setItem("kaona_cached_settings", JSON.stringify(next));
    } catch {}
    const updated = await apiFetch<Record<string, any>>("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ [key]: value }),
    }).catch(() => null);
    if (updated && typeof updated === "object") {
      setSettings(updated);
      try {
        localStorage.setItem("kaona_cached_settings", JSON.stringify(updated));
      } catch {}
    }
    if (key === "preferred_mic_substring") {
      refreshAudioDevices();
    } else if (key === "whisper_model" || key === "llm_provider") {
      loadCore();
    }
  };

  const handleUpdateSettings = async (updates: Record<string, any>) => {
    const next = { ...settings, ...updates };
    setSettings(next);
    if ("whisper_language" in updates) {
      window.kaonaElectron?.setDictationLanguage?.(String(updates.whisper_language));
    }
    const updated = await apiFetch<Record<string, any>>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(updates),
    }).catch(() => null);
    const finalSettings = updated && typeof updated === "object" ? updated : next;
    if (updated && typeof updated === "object") setSettings(updated);
    try {
      localStorage.setItem("kaona_cached_settings", JSON.stringify(finalSettings));
    } catch {}
    if ("whisper_model" in updates || "llm_provider" in updates) loadCore();
  };

  const handleSaveKeys = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(keyInputs)) {
      if (v.trim()) payload[k] = v.trim();
    }
    const res = await apiFetch("/api/keys", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    setMaskedKeys(res);
    setKeyInputs({
      GEMINI_API_KEY: "",
      XAI_API_KEY: "",
      DEEPSEEK_API_KEY: "",
      ANTHROPIC_API_KEY: "",
      OPENAI_API_KEY: "",
    });
  };

  const handleTestLlm = async () => {
    setTestingLlm(true);
    try {
      const res = await apiFetch("/api/keys/test", { method: "POST" });
      setTestResult(res);
    } finally {
      setTestingLlm(false);
    }
  };

  const handleSaveNote = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!noteContentDraft.trim()) return;
    const saved = await apiFetch<NoteItem>("/api/notes", {
      method: "POST",
      body: JSON.stringify({
        id: activeNoteId,
        title: noteTitleDraft.trim() || null,
        content: noteContentDraft,
      }),
    });
    setActiveNoteId(saved.id);
    setNoteTitleDraft(saved.title);
    loadAll();
  };

  const handleDeleteNote = (id: string, fromEl?: Element | null) => {
    const key = `note:${id}`;
    deleteWithUndo(rowOf(fromEl), {
      text: t("undo.noteDeleted"),
      undoLabel: t("undo.undo"),
      hide: () => markPendingDelete(key, true),
      restore: () => markPendingDelete(key, false),
      commit: async () => {
        await apiFetch(`/api/notes/${id}`, { method: "DELETE" });
        markPendingDelete(key, false);
        if (activeNoteId === id) {
          setActiveNoteId(null);
          setNoteTitleDraft("");
          setNoteContentDraft("");
        }
        loadAll();
      },
    });
  };

  // ------------------------------------------------------------------
  // Meetings
  // ------------------------------------------------------------------
  // Escape closes what was opened last: a window, a drawer, or the edit in progress.
  useEscapeLayer(bugModalOpen, () => setBugModalOpen(false));
  useEscapeLayer(activeTab === "styles" && showNewStyleForm, () => setShowNewStyleForm(false));
  useEscapeLayer(activeTab === "styles" && editingStyleId !== null, () => setEditingStyleId(null));
  useEscapeLayer(activeTab === "home" && editingHistoryId !== null, () => setEditingHistoryId(null));

  const activeConference = React.useMemo(
    () => conferences.find((c) => c.id === activeConferenceId) || conferences[0] || null,
    [conferences, activeConferenceId]
  );
  // The conference being recorded, whichever one is open in the detail panel.
  const recordingConference = React.useMemo(
    () =>
      conferences.find((c) => c.id === activeConferenceId && c.status === "recording") ||
      conferences.find((c) => c.status === "recording") ||
      null,
    [conferences, activeConferenceId]
  );

  const replaceMeeting = useCallback(
    (m: ConferenceItem) => setConferences((prev) => prev.map((c) => (c.id === m.id ? m : c))),
    []
  );
  // The engine names the owner of the microphone « Vous »; expected names are shared by the other voices.
  const expectedPeople = [(settings.user_display_name || "").trim() || "Vous", ...new Set(meetingSetup.people.split(",").map((x) => x.trim()).filter(Boolean))];
  if (expectedPeople.length === 1) expectedPeople.push("Interlocuteur 2");

  const handleStartConference = async () => {
    playSoundCue("start");
    const res = await apiFetch<ConferenceItem>("/api/conferences/start", {
      method: "POST",
      body: JSON.stringify({
        title: meetingSetup.title.trim() || t("meet.defaultTitle"),
        title_by_user: Boolean(meetingSetup.title.trim()),
        participants: expectedPeople,
      }),
    });
    if (res?.id) {
      recordingSeenRef.current = res.id;
      setActiveConferenceId(res.id);
      setMeetingSetup({ title: "", people: "" });
    }
    void loadAll();
    await refreshConferences();
  };

  const handleStopConference = async () => {
    playSoundCue("stop");
    const res = await apiFetch<ConferenceItem>("/api/conferences/stop", {
      method: "POST",
    });
    if (res?.id) {
      setActiveConferenceId(res.id);
    }
    void loadAll();
    await refreshConferences();
  };

  const handleDeleteConference = async (confId: string, title: string) => {
    // Deleting cannot be undone: say how much goes, and whether the other devices lose it too.
    // When the account state cannot be read, announce the wider effect.
    const account = await apiFetch<{ connected?: boolean; sync_meetings_notes?: boolean }>("/api/kaona-id").catch(() => null);
    const synced = !account || Boolean(account.connected && account.sync_meetings_notes);
    if (!window.confirm(t(synced ? "confirm.meetingDeleteSynced" : "confirm.meetingDelete", { title }))) return;
    await apiFetch(`/api/conferences/${confId}`, { method: "DELETE" });
    await refreshConferences();
  };

  const openExternalUrl = (url: string) => {
    if (window.kaonaElectron?.openExternal) {
      window.kaonaElectron.openExternal(url);
    } else {
      window.open(url, "_blank");
    }
  };

  const filteredDictionary = dictionary.filter((d) => {
    if (pendingDelete.has(`dict:${d.id}`)) return false;
    // "Learned" also shows the rules learned automatically from two corrections.
    const category = d.category === "auto_learn" ? "learned" : d.category;
    if (dictFilter !== "all" && category !== dictFilter) return false;
    if (dictOnlyReplacements && !d.replacement) return false;
    const q = dictSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      d.word.toLowerCase().includes(q) ||
      (d.replacement || "").toLowerCase().includes(q) ||
      (d.category || "").toLowerCase().includes(q)
    );
  });

  const mmInfo = audioData?.mmdevice;

  const groupedHistory = React.useMemo(() => {
    const groups: { label: string; items: HistoryEntry[] }[] = [];
    for (const item of history) {
      if (pendingDelete.has(`history:${item.id}`)) continue;
      const label = formatDayGroupLabel(item.timestamp_ms, lang);
      const last = groups[groups.length - 1];
      if (!last || last.label !== label) {
        groups.push({ label, items: [item] });
      } else {
        last.items.push(item);
      }
    }
    return groups;
  }, [history, lang, pendingDelete]);
  useKaonaCascade(historyListRef, groupedHistory);

  // The dictation shown in the details island: the one clicked, else the most recent.
  const inspEntry: HistoryEntry | null = React.useMemo(() => {
    const visible = history.filter((h) => !pendingDelete.has(`history:${h.id}`));
    return visible.find((h) => h.id === selectedHistoryId) || visible[0] || null;
  }, [history, pendingDelete, selectedHistoryId]);
  const inspStyle = inspEntry?.style_id ? styles.find((s) => s.id === inspEntry.style_id) : undefined;
  const inspTone = inspStyle ? styleName(inspStyle, t) : "";
  const formatEntryTime = (tsMs: number) => {
    try {
      return new Date(tsMs).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });
    } catch {
      return new Date(tsMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
  };
  const formatDuration = (sec: number) => {
    const s = Math.max(0, Math.round(sec || 0));
    if (!s) return "";
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  useKaonaCascade(dictListRef, filteredDictionary.length + "|" + dictSearch + "|" + dictFilter);
  useKaonaCascade(snippetListRef, snippets);
  useKaonaCascade(noteListRef, notes);

  // Dictionary category label in the interface language (brand names stay as they are).
  const dictCategoryLabel = (id: string, short = false): string => {
    switch (id) {
      case "all":
        return t("dict.cat.all");
      case "kaona":
        return BRAND.brand;
      case "uppwind":
        return "Uppwind";
      case "music":
        return t("dict.cat.music");
      case "video_photo":
        return t("dict.cat.videoPhoto");
      case "tech":
        return t("dict.cat.tech");
      case "personal":
        return t("dict.cat.personal");
      case "learned":
        return short ? t("dict.cat.learnedShort") : t("dict.cat.learned");
      case "auto_learn":
        return t("dict.cat.autoLearned");
      default:
        return id;
    }
  };

  // Kaolu Suite Semantic Tokens (matching Kaolu Capture & Kaolu Player)
  const bgMain = isDark
    ? "bg-[#0b0c10] text-[#f3f4f8]"
    : "bg-[#f3f4f8] text-[#14151a]";
  const bgSidebar = isDark ? "kaona-glass-dock-dark" : "kaona-glass-dock-light";
  const bgCard = isDark
    ? "kaona-glass-card-dark rounded-2xl"
    : "kaona-glass-card-light rounded-2xl";
  const bgSubtle = isDark
    ? "kaona-glass-subtle-dark rounded-xl"
    : "kaona-glass-subtle-light rounded-xl";
  const bgHoverRow = isDark ? "hover:bg-white/[0.04]" : "hover:bg-black/[0.4]";
  const textPrimary = isDark ? "text-[#f3f4f8]" : "text-[#14151a]";
  const textSecondary = isDark ? "text-[#b6bad0]" : "text-[#545863]";
  const textMuted = isDark ? "text-[#7d8299]" : "text-[#5f626c]";
  // Main button: the app colour as a faint fill and a thin edge, never a solid block.
  // A shortcut as the text shows it; an empty setting means no shortcut.
  // Shortcuts set in Settings: a combination added to an action must not duplicate one of them.
  const builtinShortcutOwners = Object.keys(SHORTCUT_DEFAULTS)
    .filter((k) => typeof settings[k] === "string" && settings[k])
    .map((k) => ({ id: `setting:${k}`, label: t(`sc.${k}` as TranslationKey), combo: String(settings[k]) }));
  const pttShown = shortcutLabel(settings.shortcut_ptt || shortcutDefault("shortcut_ptt"));
  const btnPrimary = "k-liquid k-liquid--accent k-liquid--sm";
  const btnSecondary = "k-liquid k-liquid--sm";
  const calloutLumen = isDark
    ? "kaona-glass-lumen-dark text-[#f3f4f8] rounded-2xl"
    : "kaona-glass-lumen-light text-[#14151a] rounded-2xl";
  const inputStyle = isDark
    ? "bg-white/[0.04] border border-white/[0.12] text-[#f3f4f8] placeholder:text-[#7d8299] focus:border-(--kg-tint)"
    : "bg-black/45 border border-white/[0.14] text-[#1c1e24] placeholder:text-[#6b6e78] focus:border-(--kg-tint)";

  // A newer version is installed from here, over the current one, then Kaolu Voice restarts.
  // Shown on top of a page, and beside the button in Settings > Updates.
  const updateNotice = (updateOffer || updateBanner) && (
        <div className="space-y-2">
          {updateOffer && (
            <div className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 text-xs ${calloutLumen}`}>
              <div className="flex items-center gap-2 min-w-0">
                <RefreshCw className={`w-4 h-4 text-[#68bdb0] shrink-0 ${updatePhase === "downloading" || updatePhase === "installing" ? "animate-spin" : ""}`} />
                <div className="min-w-0">
                  <div className="font-medium">
                    {updatePhase === "downloading"
                      ? t("updates.downloading", { version: updateOffer.version, pct: updatePct })
                      : updatePhase === "installing"
                        ? t("updates.installing", { version: updateOffer.version })
                        : t("updates.offer", { version: updateOffer.version, current: versionInfo.version })}
                  </div>
                  {updatePhase === "error" && <div className="text-red-400 mt-0.5 break-words">{updateError}</div>}
                  {updatePhase === "idle" && updateOffer.notes && (
                    <div className={`${textSecondary} mt-0.5 line-clamp-2`}>{updateOffer.notes}</div>
                  )}
                </div>
              </div>
              {(updatePhase === "idle" || updatePhase === "error") && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={engineMissing ? handleOpenDownloadPage : handleInstallUpdateNow}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${btnSecondary}`}
                  >
                    <span className="k-lab">{engineMissing ? t("updates.download") : t("updates.installNow")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setUpdateOffer(null)}
                    className={`${textSecondary} hover:underline text-xs cursor-pointer`}
                  >
                    {t("updates.later")}
                  </button>
                </div>
              )}
            </div>
          )}

          {updateBanner && (
            <div className={`p-3.5 rounded-xl border flex items-center justify-between text-xs ${calloutLumen}`}>
              <div className="flex items-center gap-2">
                {updateSearchFailed ? (
                  <WifiOff className={`w-4 h-4 shrink-0 ${textSecondary}`} />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#68bdb0] shrink-0" />
                )}
                <span className="font-medium">{updateBanner}</span>
              </div>
              <button
                onClick={() => setUpdateBanner(null)}
                className={`${textSecondary} hover:underline text-xs cursor-pointer`}
              >
                {t("common.close")}
              </button>
            </div>
          )}

        </div>
  );

  const advancedCard = {
    isDark,
    bgCard,
    bgSubtle,
    textPrimary,
    textSecondary,
    btnPrimary,
    btnSecondary,
    settings,
    onUpdateSetting: handleUpdateSetting,
  };

  const geminiConfigured = Boolean(maskedKeys["GEMINI_API_KEY"]?.configured);
  const geminiKeyFormatInvalid = Boolean(
    geminiConfigured &&
      maskedKeys["GEMINI_API_KEY"]?.masked &&
      !maskedKeys["GEMINI_API_KEY"].masked.startsWith("AIza") &&
      !maskedKeys["GEMINI_API_KEY"].masked.startsWith("AQ.")
  );


  return (
    <div
      className={`kaona-shell${activeTab === "home" ? " has-insp" : ""}${sideCollapsed ? " is-rail" : ""}${IS_MAC ? " is-mac" : ""}`}
      style={{
        ["--side-w" as any]: sideCollapsed ? "var(--ku-rail-w)" : `${sideWidth}px`,
        ["--insp-w" as any]: `${inspWidth}px`,
      }}
    >
      {/* ─── LIVING COVER AMBIENT GLOW (matching Kaolu Capture & Kaolu Player) ─── */}
      <div className={`living-cover ${livingCoverOn ? "is-on" : ""}`}>
        <div className="living-cover__blob living-cover__blob--0" />
        <div className="living-cover__blob living-cover__blob--1" />
        <div className="living-cover__blob living-cover__blob--2" />
      </div>

      {roundWindow && <WindowResizeHandles />}

      {/* Window drag strip above the content and details islands */}
      <div className="k-winbar" aria-hidden="true" />

      {/* Window buttons, top corner: thin strokes on Windows and Linux, three soft dots on macOS */}
      <div className={`k-winbtns${IS_MAC ? " k-winbtns--mac" : ""}`}>
        {availableUpdate && !IS_WINDOWS_STORE && (
          <button
            type="button"
            className="k-winbtn k-winbtn--update"
            title={t("win.updateAvailable", { version: availableUpdate.version })}
            aria-label={t("win.updateAvailable", { version: availableUpdate.version })}
            onClick={openAvailableUpdate}
          >
            <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 1.5v6.2" />
              <path d="M3.4 5.2 6 7.8l2.6-2.6" />
              <path d="M1.8 10.4h8.4" />
            </svg>
            <span className="k-winbtn__dot" aria-hidden="true" />
          </button>
        )}
        {IS_MAC ? (
          <>
            <button
              type="button"
              className="k-dot k-dot--g"
              title={t("win.maximize")}
              aria-label={t("win.maximize")}
              onClick={() => window.kaonaElectron?.maximizeDashboard()}
            >
              <svg viewBox="0 0 6 6" aria-hidden="true">
                <path d="M1 3h4M3 1v4" />
              </svg>
            </button>
            <button
              type="button"
              className="k-dot k-dot--y"
              title={t("win.minimize")}
              aria-label={t("win.minimize")}
              onClick={() => window.kaonaElectron?.minimizeDashboard()}
            >
              <svg viewBox="0 0 6 6" aria-hidden="true">
                <path d="M1 3h4" />
              </svg>
            </button>
            <button
              type="button"
              className="k-dot k-dot--r"
              title={t("win.close")}
              aria-label={t("win.close")}
              onClick={() => window.kaonaElectron?.closeDashboard()}
            >
              <svg viewBox="0 0 6 6" aria-hidden="true">
                <path d="m1.2 1.2 3.6 3.6M4.8 1.2 1.2 4.8" />
              </svg>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="k-winbtn k-winbtn--min"
              title={t("win.minimize")}
              aria-label={t("win.minimize")}
              onClick={() => window.kaonaElectron?.minimizeDashboard()}
            >
              <svg viewBox="0 0 11 11" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1">
                <path d="M0.5 5.5h10" />
              </svg>
            </button>
            <button
              type="button"
              className="k-winbtn k-winbtn--max"
              title={t("win.maximize")}
              aria-label={t("win.maximize")}
              onClick={() => window.kaonaElectron?.maximizeDashboard()}
            >
              <svg viewBox="0 0 11 11" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1">
                <rect x="0.5" y="0.5" width="10" height="10" />
              </svg>
            </button>
            <button
              type="button"
              className="k-winbtn k-winbtn--close"
              title={t("win.close")}
              aria-label={t("win.close")}
              onClick={() => window.kaonaElectron?.closeDashboard()}
            >
              <svg viewBox="0 0 11 11" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1">
                <path d="m0.5 0.5 10 10" />
                <path d="m10.5 0.5-10 10" />
              </svg>
            </button>
          </>
        )}
      </div>

      <VoiceSidebar
        items={[
          { id: "home", label: t("nav.home"), icon: Clock, badge: history.length },
          { id: "conference", label: t("nav.conference"), icon: Users, badge: conferences.length },
          { id: "styles", label: t("nav.styles"), icon: Wand2, badge: styles.length },
          { id: "dictionary", label: t("nav.dictionary"), icon: BookOpen, badge: dictionary.length },
          { id: "snippets", label: t("nav.snippets"), icon: Zap, badge: snippets.length },
          { id: "notes", label: t("nav.notes"), icon: FileText, badge: notes.length },
          ...(window.kaonaElectron?.clipboard
            ? [{ id: "clipboard", label: t("nav.clipboard"), icon: ClipboardList, received: clipUnseen }]
            : []),
        ]}
        active={activeTab === "audio" ? "settings" : activeTab}
        onTab={(id) => setActiveTab(id as TabId)}
        dictation={{
          state: engineState === "listening" ? "listening" : engineDown || engineMissing ? "off" : "ready",
          text:
            engineState === "listening"
              ? engineMode === "conference"
                ? t("conf.end")
                : t("home.stopDictation")
              : engineDown || engineMissing
                ? t("eng.stopped")
                : engineWaiting
                  ? t("eng.connecting")
                  : t("status.ready"),
          title:
            engineState === "listening"
              ? engineMode === "conference"
                ? t("conf.end")
                : t("home.stopDictation")
              : t("home.startDictation", { shortcut: pttShown }),
          keys: engineWaiting ? "" : pttShown,
          onClick: async () => {
            if (engineState === "listening" && engineMode === "conference") {
              await handleStopConference();
            } else if (engineState === "listening") {
              playSoundCue("stop");
              await apiFetch("/api/dictation/stop", { method: "POST" });
            } else if (engineDown) {
              retryEngine();
            } else if (!engineMissing && !engineWaiting) {
              playSoundCue("start");
              await apiFetch("/api/dictation/toggle-handsfree", { method: "POST" });
            }
          },
        }}
        onAskMemory={() => setAskMemoryOpen(true)}
        strictLocal={Boolean(settings.strict_local_only)}
        onStrictLocal={() => openSetting("strict-local")}
        shortcuts={GUIDE_SHORTCUTS.map((k) => ({ label: t(`sc.${k}` as TranslationKey), keys: shortcutLabel(settings[k] || shortcutDefault(k)) }))}
        onEditShortcuts={() => openSetting("shortcuts")}
        onTutorial={() => setOnboardingOpen(true)}
        onQuit={() => window.kaonaElectron?.quitApp()}
        updateReady={Boolean(availableUpdate) && !IS_WINDOWS_STORE}
        rail={sideCollapsed}
        onLayout={({ width, rail }) => {
          setSideWidth(width);
          setSideCollapsed(rail);
        }}
      />

      {/* ─── MAIN WORKSPACE CONTENT (.kaona__main) ─── */}
      <main className="ku-main kaona__main">
        <div className={activeTab === "conference" ? "kaona__content is-vm" : "kaona__content space-y-6"} ref={contentRef}>
          {engineDown ? (
            <SystemNotice
              icon={MicOff}
              title={t("eng.down")}
              hint={t("eng.downHint")}
              action={t("eng.retry")}
              onAction={() => retryEngine()}
              className={bgCard}
              textPrimary={textPrimary}
              textSecondary={textSecondary}
              btnSecondary={btnSecondary}
            />
          ) : noMicrophone ? (
            <SystemNotice
              icon={MicOff}
              title={t("mic.none")}
              hint={t("mic.noneHint")}
              action={t("eng.retry")}
              onAction={() => void loadExtras()}
              className={bgCard}
              textPrimary={textPrimary}
              textSecondary={textSecondary}
              btnSecondary={btnSecondary}
            />
          ) : null}
          {sideCollapsed && (
            <div className="brand brand--main app-drag-region" data-no-i18n="true">
              <img src="./kaona-flow.png" alt="" className="brand__dot object-contain" />
              <span className="brand__name">
                {BRAND.brand} <span className="brand__light">{BRAND.app.slice(BRAND.brand.length + 1)}</span>
              </span>
            </div>
          )}
          {/* The local engine is installed only once the user asks for it */}
          <EngineSetupCard onState={onEngineSetup} />
          <AccountDataQuestion btnSecondary={btnSecondary} />
          <MeetingsNotesQuestion btnSecondary={btnSecondary} />
          {/* s7·d5 — Network offline / Wi-Fi restored banner */}
          {netBanner && (
            <div
              role="status"
              className={`kf-net-banner max-w-4xl mx-auto px-4 py-2.5 rounded-2xl border flex items-center gap-2.5 text-xs font-medium ${
                netBanner === "offline"
                  ? "bg-amber-500/12 border-amber-400/35 text-amber-200"
                  : "bg-emerald-500/12 border-emerald-400/35 text-emerald-200"
              }`}
            >
              {netBanner === "offline" ? (
                <WifiOff className="w-4 h-4 shrink-0" />
              ) : (
                <Wifi className="w-4 h-4 shrink-0 kf-wifi-back" />
              )}
              <span>{netBanner === "offline" ? t("net.offline") : t("net.online")}</span>
            </div>
          )}
          {/* Automatic Call Detection Banner (Discord / WhatsApp / Zoom / Meet / Teams) */}
          {detectedCall && engineState === "idle" && (
            <div className="max-w-5xl mx-auto p-4 rounded-2xl bg-emerald-950/60 border border-emerald-400/45 text-[#faf9f7] flex items-center justify-between gap-4 flex-wrap shadow-lg">
              <div className="flex items-center gap-3">
                <span className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-emerald-200">
                    <InlineIcon icon={PhoneCall} size={12} />{t("call.detected", { app: detectedCall.app_name })}
                    {detectedCall.window_title ? ` (${detectedCall.window_title})` : ""}
                  </div>
                  <div className="text-note text-emerald-100/80">
                    {t("call.question")}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    const appLabel = detectedCall.app_name;
                    setDetectedCall(null);
                    setActiveTab("conference");
                    await apiFetch("/api/conferences/start", {
                      method: "POST",
                      body: JSON.stringify({
                        title: t("call.title", { app: appLabel }),
                        participants: expectedPeople,
                      }),
                    });
                    loadAll();
                  }}
                  className="k-liquid k-liquid--sm flex items-center gap-1.5 cursor-pointer transition k-liquid--accent"
                >
                  <Mic className="w-3.5 h-3.5" /> <span className="k-lab">{t("call.start")}</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setDetectedCall(null);
                    await apiFetch("/api/conferences/dismiss-call-prompt", { method: "POST" });
                  }}
                  className={`px-3 py-1.5 text-xs cursor-pointer ${btnSecondary}`}
                >
                  <span className="k-lab">{t("common.ignore")}</span>
                </button>
              </div>
            </div>
          )}

          {/* Recoverable Dictations Banner */}
          {recoverableList.length > 0 && (
            <div className="max-w-4xl mx-auto p-4 rounded-2xl bg-[#18211f] border border-[#68bdb0]/45 text-[#faf9f7] space-y-3 shadow-lg">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <img src="./orb-soft.png" alt="" className="w-5 h-5 object-contain" />
                  <span className="text-xs font-semibold text-[#9fd9cf]">
                    {t("home.recoverableCount", { count: recoverableList.length })}
                  </span>
                </div>
                <button
                  onClick={async () => {
                    await apiFetch("/api/recovery", { method: "DELETE" });
                    setRecoverableList([]);
                  }}
                  className="k-liquid k-liquid--sm cursor-pointer transition"
                >
                  <span className="k-lab">{t("home.clearAll")}</span>
                </button>
              </div>
              <div className="space-y-2">
                {recoverableList.slice(0, 3).map((rec) => (
                  <div
                    key={rec.id}
                    className="p-3 rounded-xl bg-[#111514] border border-white/10 flex items-center justify-between gap-3 flex-wrap text-xs"
                  >
                    <div className="flex items-center gap-3">
                      <span className="px-2 py-0.5 rounded-md bg-[#263834] text-[#9fd9cf] font-mono text-note">
                        {Number(rec.duration_sec || 0).toFixed(1)}s
                      </span>
                      <div>
                        <div className="font-medium text-white">
                          {rec.reason || "Interrupted"}{" "}
                          {rec.app_name ? <span className="text-[#9d9c98]">• {rec.app_name}</span> : null}
                        </div>
                        {rec.partial_text && (
                          <div className="text-note text-[#9d9c98] line-clamp-1 mt-0.5 select-text">
                            {t("common.quote", { text: rec.partial_text })}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {rec.audio_path && (
                        <audio
                          controls
                          preload="none"
                          src={`${ENGINE_HTTP}/${rec.audio_path}`}
                          className="h-7 w-40 opacity-85"
                        />
                      )}
                      <button
                        onClick={async () => {
                          setRetrievingId(rec.id);
                          try {
                            const entry = await apiFetch<HistoryEntry>(
                              `/api/recovery/${rec.id}/retrieve?inject=false`,
                              { method: "POST" }
                            );
                            if (entry?.polished_text) {
                              await navigator.clipboard.writeText(entry.polished_text);
                              setCopiedId(entry.id);
                              setTimeout(() => setCopiedId(null), 2500);
                            }
                            await refreshHistory();
                          } finally {
                            setRetrievingId(null);
                          }
                        }}
                        disabled={retrievingId === rec.id}
                        className="k-liquid k-liquid--sm flex items-center gap-1.5 cursor-pointer transition k-liquid--accent"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${retrievingId === rec.id ? "animate-spin" : ""}`} />
                        <span className="k-lab">
                          {retrievingId === rec.id ? t("home.recovering") : t("home.recoverAndCopy")}
                        </span>
                      </button>
                      <button
                        onClick={async () => {
                          await apiFetch(`/api/recovery/${rec.id}`, { method: "DELETE" });
                          await refreshHistory();
                        }}
                        title={t("home.delete")}
                        className="k-aura k-aura--sm k-aura--icon k-aura--ghost cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {activeTab !== "settings" && updateNotice}

          {/* Auto-Learn Banner if detected */}
          {autoLearnCandidate && (
            <div className={`p-3.5 rounded-xl border flex items-center justify-between ${calloutLumen}`}>
              <div className="flex items-center gap-2.5 text-xs">
                <Sparkles className="w-4 h-4 text-[#68bdb0]" />
                {autoLearnCandidate.autoSaved ? (
                  <span>
                    {t("learn.learned")}{" "}
                    <del className={`${textMuted} mx-1`}>{autoLearnCandidate.original}</del> →{" "}
                    <strong className="underline">{autoLearnCandidate.corrected}</strong>
                  </span>
                ) : (
                  <span>
                    {autoLearnCandidate.needsReview
                      ? t("learn.review")
                      : t("learn.detected")}{" "}
                    <del className={`${textMuted} mx-1`}>{autoLearnCandidate.original}</del> →{" "}
                    <strong>{autoLearnCandidate.corrected}</strong> {t("learn.question")}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {autoLearnCandidate.autoSaved ? (
                  <button
                    onClick={async () => {
                      const snap = autoLearnCandidate;
                      setAutoLearnCandidate(null);
                      try {
                        const targetKey = encodeURIComponent(snap.id || snap.original);
                        const wordParam = encodeURIComponent(snap.original || "");
                        await apiFetch(`/api/dictionary/${targetKey}?word=${wordParam}`, {
                          method: "DELETE",
                        });
                      } catch {}
                      loadAll();
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${btnSecondary}`}
                  >
                    <span className="k-lab">{t("common.cancel")}</span>
                  </button>
                ) : (
                  <button
                    onClick={async () => {
                      await apiFetch("/api/dictionary", {
                        method: "POST",
                        body: JSON.stringify({
                          word: autoLearnCandidate.original,
                          replacement: autoLearnCandidate.corrected,
                          category: "learned",
                        }),
                      });
                      setAutoLearnCandidate(null);
                      loadAll();
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${btnPrimary}`}
                  >
                    <span className="k-lab">{t("learn.add")}</span>
                  </button>
                )}
                <button
                  onClick={() => setAutoLearnCandidate(null)}
                  className={`${textSecondary} text-xs cursor-pointer`}
                >
                  {t("common.close")}
                </button>
              </div>
            </div>
          )}

          {/* =========================================================
              TAB 1: HOME
             ========================================================= */}
          {activeTab === "home" && (
            <div className="max-w-4xl mx-auto space-y-5">
              {/* Top Header + Compact Stat Pills */}
              <div className="flex items-center justify-between flex-wrap gap-4">
                <div>
                  <h1 className={`text-xl font-semibold tracking-tight ${textPrimary}`}>
                    {t("home.title")}
                  </h1>
                  <p className={`text-xs mt-0.5 ${textSecondary}`}>
                    {t("home.subtitle", { shortcut: shortcutLabel(settings.shortcut_ptt || shortcutDefault("shortcut_ptt")) })}
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {Boolean(stats?.avg_wpm && stats?.total_words) && (
                    <div className="k-note">
                      <Flame className="w-3.5 h-3.5 text-[#f57c00]" />
                      <span>{stats?.avg_wpm} {t("hist.wpm")}</span>
                    </div>
                  )}
                  {stats && (
                    <div className="k-note">
                      <Sparkles className="w-3.5 h-3.5 text-[#68bdb0]" />
                      <span>
                        {(stats.total_words || 0).toLocaleString(lang)} {t("home.words")}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <HomeDictationCard
                listening={engineState === "listening" && engineMode !== "conference"}
                processing={["processing", "transcribing", "polishing"].includes(engineState)}
                text={liveWords}
                shortcut={settings.shortcut_ptt || shortcutDefault("shortcut_ptt")}
                levelRef={voiceLevelRef}
                onToggle={async () => {
                  if (engineState === "listening") {
                    playSoundCue("stop");
                    await apiFetch("/api/dictation/stop", { method: "POST" });
                  } else if (engineDown) {
                    retryEngine();
                  } else if (!engineMissing && !engineWaiting) {
                    playSoundCue("start");
                    setLiveWords("");
                    await apiFetch("/api/dictation/toggle-handsfree", { method: "POST" });
                  }
                }}
              />

              {/* Search Bar */}
              <div className="flex items-center justify-between gap-4 pt-1">
                <div className={`text-sm font-semibold ${textPrimary}`}>
                  {t("home.recent")}{history.length > 0 && ` (${history.length})`}
                </div>
                <div className="relative w-72 shrink-0">
                  <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${textMuted}`} />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t("home.searchPlaceholder")}
                    className={`w-full pl-8 pr-3 py-1.5 rounded-xl border text-xs focus:outline-none ${bgCard} ${textPrimary}`}
                  />
                </div>
              </div>

              {/* Chronological History Feed Grouped by Day */}
              {groupedHistory.length === 0 ? (
                <div className={`p-12 rounded-2xl border text-center text-xs space-y-1 ${bgCard} ${textSecondary}`}>
                  {stats || webDictation() ? (
                    <>
                      <div className={`font-medium ${textPrimary}`}>{t("home.emptyTitle")}</div>
                      <div>{t("home.emptyHint", { shortcut: shortcutLabel(settings.shortcut_ptt || shortcutDefault("shortcut_ptt")) })}</div>
                    </>
                  ) : (
                    <div>{engineDown || engineMissing ? t("eng.historyWaits") : t("eng.connecting")}</div>
                  )}
                </div>
              ) : (
                <div ref={historyListRef} className="space-y-5">
                  {groupedHistory.map((group) => (
                    <div key={group.label} className="space-y-2">
                      <div className={`text-note font-medium px-1 ${textMuted}`}>
                        {group.label}
                      </div>
                      <div
                        className={`border rounded-2xl divide-y overflow-hidden ${bgCard} ${
                          isDark ? "divide-[#262624]" : "divide-[#eeebe3]"
                        }`}
                      >
                        {group.items.map((item) => {
                          const showRaw = Boolean(showRawMap[item.id]);
                          const timeStr = new Date(item.timestamp_ms).toLocaleTimeString("fr-FR", {
                            hour: "2-digit",
                            minute: "2-digit",
                          });
                          const audioUrl = item.audio_path ? `${ENGINE_HTTP}/${item.audio_path}` : null;

                          return (
                            <div
                              key={item.id}
                              data-kcascade-key={item.id}
                              data-kaona-survol=""
                              tabIndex={0}
                              onClick={() => setSelectedHistoryId(item.id)}
                              onKeyDown={(e) => {
                                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                                  e.preventDefault();
                                  setSelectedHistoryId(item.id);
                                }
                              }}
                              className={`k-row px-5 py-3.5 transition group space-y-2 ${bgHoverRow}${
                                inspEntry?.id === item.id ? " is-selected" : ""
                              }`}
                            >
                              <div className="flex items-start gap-4">
                                {/* Left Time Column */}
                                <div className="w-20 shrink-0 pt-0.5">
                                  <div className={`text-xs font-medium ${textSecondary}`}>{timeStr}</div>
                                  <div className={`text-note leading-snug line-clamp-2 break-words mt-0.5 ${textMuted}`}>
                                    {appLabel(item.app_name, t)}
                                  </div>
                                </div>

                                {/* Center Dictated Text */}
                                <div className="flex-1 min-w-0 space-y-2">
                                  {editingHistoryId === item.id ? (
                                    <div className="space-y-2">
                                      <textarea
                                        value={editingHistoryText}
                                        onChange={(e) => setEditingHistoryText(e.target.value)}
                                        rows={3}
                                        className={`w-full rounded-xl border p-2.5 text-item leading-relaxed focus:outline-none ${bgSubtle} ${textPrimary}`}
                                      />
                                      <div className="flex items-center justify-between gap-2 text-note">
                                        <span className={textSecondary}>
                                          {t("hist.editHint")}
                                        </span>
                                        <div className="flex items-center gap-1.5">
                                          <button
                                            onClick={() => {
                                              setEditingHistoryId(null);
                                              setEditingHistoryText("");
                                            }}
                                            className={`px-2.5 py-1 rounded-lg cursor-pointer ${btnSecondary}`}
                                          >
                                            <span className="k-lab">{t("common.cancel")}</span>
                                          </button>
                                          <button
                                            onClick={() => handleSaveHistoryEdit(item.id)}
                                            className={`px-3 py-1 rounded-lg font-semibold cursor-pointer ${btnPrimary}`}
                                          >
                                            <span className="k-lab">{t("hist.saveCopy")}</span>
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className={`text-item leading-relaxed select-text whitespace-pre-wrap ${textPrimary}`}>
                                      <KaonaHighlight text={item.polished_text} query={searchQuery} />
                                    </div>
                                  )}

                                  {showRaw && (
                                    <div className={`p-3 rounded-xl border text-xs space-y-1 ${bgSubtle}`}>
                                      <div className={`text-note font-semibold uppercase tracking-wider ${textSecondary}`}>
                                        {t("hist.raw", { ms: item.asr_latency_ms })}
                                      </div>
                                      <div className={`font-mono select-text ${textPrimary}`}>
                                        {item.raw_text}
                                      </div>
                                      <div className={`text-note pt-1 ${textMuted}`}>
                                        {t("hist.engineTotal", { engine: item.llm_provider, ms: item.total_latency_ms })}
                                      </div>
                                    </div>
                                  )}

                                  {audioUrl && showRaw && (
                                    <div className="pt-1 flex items-center gap-2.5">
                                      <Volume2 className={`w-3.5 h-3.5 shrink-0 ${textSecondary}`} />
                                      <audio
                                        controls
                                        preload="none"
                                        src={audioUrl}
                                        className="h-7 w-full max-w-sm"
                                      />
                                      <span className={`text-note font-mono ${textMuted}`}>
                                        {item.duration_sec}s
                                      </span>
                                    </div>
                                  )}
                                </div>

                                {/* Row actions: copy and rephrase; the other tools are in the details island */}
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleCopy(item, e.currentTarget);
                                    }}
                                    className={`k-aura k-aura--sm k-aura--icon k-aura--ghost ${textMuted}`}
                                    title={copiedId === item.id ? t("home.copied") : t("home.copy")}
                                    aria-label={t("home.copy")}
                                  >
                                    {copiedId === item.id ? <KaonaCheck className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRetry(item.id);
                                    }}
                                    disabled={retryingId === item.id}
                                    className={`k-aura k-aura--sm k-aura--icon k-aura--ghost ${textMuted}`}
                                    title={t("home.rephrase")}
                                    aria-label={t("home.rephrase")}
                                  >
                                    <RotateCcw className={`w-4 h-4 ${retryingId === item.id ? "animate-spin" : ""}`} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "conference" && (
            <MeetingsPage
              meetings={conferences}
              active={activeConference}
              live={recordingConference}
              onPick={setActiveConferenceId}
              onReplace={replaceMeeting}
              refresh={refreshConferences}
              setup={meetingSetup}
              onSetup={setMeetingSetup}
              peopleExpected={expectedPeople}
              onStart={handleStartConference}
              onStop={handleStopConference}
              settings={settings}
              onSetting={handleUpdateSetting}
              keys={maskedKeys}
              ollama={Boolean(ollamaStatus?.available)}
              voices={voiceprints}
              onForgetVoice={handleDeleteVoiceprint}
              onDelete={(m) => void handleDeleteConference(m.id, m.title)}
              markShortcut={shortcutLabel(settings.shortcut_conference_bookmark || "")}
              progress={translateProgress}
            />
          )}

          {/* =========================================================
              TAB 3: DICTIONARY
             ========================================================= */}

          {activeTab === "dictionary" && (
            <div className="max-w-4xl mx-auto space-y-6">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h2 className={`text-xl font-semibold ${textPrimary}`}>{t("dict.title")}</h2>
                  <p className={`text-xs mt-1 ${textSecondary}`}>
                    {t("dict.subtitle")}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {dictIoFlash && (
                    <span className="k-note k-note--ok">
                      {dictIoFlash}
                    </span>
                  )}
                  <input
                    ref={dictImportRef}
                    type="file"
                    accept=".csv,.json,.txt"
                    className="hidden"
                    onChange={handleImportDictionaryFile}
                  />
                  <button
                    type="button"
                    onClick={() => dictImportRef.current?.click()}
                    className={`px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer ${btnSecondary}`}
                  >
                    <Upload className="w-3.5 h-3.5" /> <span className="k-lab">{t("io.importCsvJson")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportDictionary("csv")}
                    className={`px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer ${btnSecondary}`}
                  >
                    <Download className="w-3.5 h-3.5" /> <span className="k-lab">CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportDictionary("json")}
                    className={`px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer ${btnSecondary}`}
                  >
                    <Download className="w-3.5 h-3.5" /> <span className="k-lab">JSON</span>
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleAddDictionary}
                className={`p-4 rounded-2xl border grid grid-cols-12 gap-3 items-end ${bgCard}`}
              >
                <div className="col-span-6">
                  <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
                    {t("dict.wordLabel")}
                  </label>
                  <input
                    type="text"
                    value={newWord}
                    onChange={(e) => setNewWord(e.target.value)}
                    placeholder={t("dict.wordPlaceholder")}
                    className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${bgSubtle} ${textPrimary}`}
                  />
                </div>
                <div className="col-span-6">
                  <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
                    {t("dict.replacementLabel")}
                  </label>
                  <input
                    type="text"
                    value={newReplacement}
                    onChange={(e) => setNewReplacement(e.target.value)}
                    placeholder={t("dict.replacementPlaceholder")}
                    className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${bgSubtle} ${textPrimary}`}
                  />
                </div>
                <div className="col-span-6">
                  <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
                    {t("dict.categoryLabel")}
                  </label>
                  <KaonaSelect
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-none ${bgSubtle} ${textPrimary}`}
                  >
                    {DICT_CATEGORIES.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {dictCategoryLabel(cat.id)}
                      </option>
                    ))}
                  </KaonaSelect>
                </div>
                <div className="col-span-6">
                  <button
                    type="submit"
                    className={`w-full py-2 px-3 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${btnPrimary}`}
                  >
                    <Plus className="w-3.5 h-3.5" /> <span className="k-lab">{t("dict.add")}</span>
                  </button>
                </div>
              </form>

              <div className="flex items-center gap-2.5 flex-wrap">
                <div className="relative grow basis-full xl:basis-[430px]">
                  <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${textMuted}`} />
                  <input
                    type="text"
                    value={dictSearch}
                    onChange={(e) => setDictSearch(e.target.value)}
                    placeholder={t("dict.searchPlaceholder")}
                    className={`w-full pl-8 pr-8 py-2 rounded-xl border text-xs focus:outline-none ${bgSubtle} ${textPrimary}`}
                  />
                  {dictSearch && (
                    <button
                      type="button"
                      onClick={() => setDictSearch("")}
                      className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-white/10 cursor-pointer ${textMuted}`}
                      title={t("dict.clearSearch")}
                      aria-label={t("dict.clearSearch")}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setDictOnlyReplacements((v) => !v)}
                  className={`${dictOnlyReplacements ? btnPrimary : btnSecondary}`}
                  title={t("dict.onlyReplacementsHint")}
                >
                  <span className="k-lab">{t("dict.onlyReplacements")}</span>
                </button>
                <span className={`text-xs font-mono px-2 ${textMuted}`}>
                  {filteredDictionary.length} / {dictionary.length}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {["all", ...DICT_CATEGORIES.map((c) => c.id), "learned"].map((id) => (
                  <button
                    key={id}
                    onClick={() => setDictFilter(id)}
                    className={`px-3 py-1 text-xs font-medium cursor-pointer transition ${
                      dictFilter === id ? btnPrimary : btnSecondary
                    }`}
                  >
                    <span className="k-lab">{dictCategoryLabel(id)}</span>
                  </button>
                ))}
              </div>

              {filteredDictionary.length === 0 ? (
                <div className={`p-6 rounded-2xl border text-center text-xs ${bgCard} ${textMuted}`}>
                  {t("dict.empty", { query: dictSearch || dictCategoryLabel(dictFilter) })}
                </div>
              ) : (
                <div ref={dictListRef} className="grid grid-cols-3 gap-2.5">
                  {filteredDictionary.map((item) =>
                    editingDictId === item.id ? (
                      <form
                        key={item.id}
                        onSubmit={handleSaveEditDictionary}
                        className={`p-3 rounded-xl border space-y-2 col-span-1 ${bgCard}`}
                      >
                        <input
                          type="text"
                          value={editingDictWord}
                          onChange={(e) => setEditingDictWord(e.target.value)}
                          placeholder={t("dict.editWordPlaceholder")}
                          autoFocus
                          className={`w-full px-2.5 py-1.5 rounded-lg border text-xs focus:outline-none ${bgSubtle} ${textPrimary}`}
                        />
                        <input
                          type="text"
                          value={editingDictReplacement}
                          onChange={(e) => setEditingDictReplacement(e.target.value)}
                          placeholder={t("dict.editReplacementPlaceholder")}
                          className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono focus:outline-none ${bgSubtle} ${textPrimary}`}
                        />
                        <div className="flex items-center gap-1.5">
                          <KaonaSelect
                            value={editingDictCategory}
                            onChange={(e) => setEditingDictCategory(e.target.value)}
                            className={`flex-1 px-2 py-1 rounded-lg border text-note focus:outline-none ${bgSubtle} ${textPrimary}`}
                          >
                            {[...DICT_CATEGORIES.map((c) => c.id), "learned"].map((id) => (
                              <option key={id} value={id}>
                                {dictCategoryLabel(id, true)}
                              </option>
                            ))}
                          </KaonaSelect>
                          <button
                            type="submit"
                            className={`px-2.5 py-1 rounded-lg text-note font-medium cursor-pointer flex items-center gap-1 ${btnPrimary}`}
                          >
                            <Check className="w-3 h-3" /> <span className="k-lab">OK</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingDictId(null)}
                            className={`px-2 py-1 rounded-lg text-note cursor-pointer ${btnSecondary}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div
                        key={item.id}
                        data-kcascade-key={item.id}
                        data-kaona-survol=""
                        onClick={() => handleStartEditDictionary(item)}
                        className={`p-3 rounded-xl border flex items-center justify-between group cursor-pointer transition hover:border-(--kg-tint)/40 ${bgCard} ${item.is_active ? "" : "opacity-60"}`}
                        title={t("dict.editHint")}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <KaonaHighlight
                              className={`text-xs font-semibold truncate ${textPrimary}`}
                              text={item.word}
                              query={dictSearch}
                            />
                            {item.replacement && (
                              <span className="text-xs text-[#68bdb0] font-mono">
                                → <KaonaHighlight text={item.replacement} query={dictSearch} />
                              </span>
                            )}
                          </div>
                          <div className={`flex items-center gap-2 mt-0.5 text-note ${textMuted}`}>
                            <span className="uppercase">{dictCategoryLabel(item.category, true)}</span>
                            {!item.is_active && <span>• {t("dict.paused")}</span>}
                            {item.frequency_used > 0 && (
                              <span>• {t("dict.usedCount", { count: item.frequency_used })}</span>
                            )}
                          </div>
                        </div>
                        <span className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleDictionaryActive(item);
                          }}
                          className={`opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 rounded transition cursor-pointer ${textMuted}`}
                          title={item.is_active ? t("dict.pause") : t("dict.resume")}
                          aria-label={item.is_active ? t("dict.pause") : t("dict.resume")}
                        >
                          {item.is_active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteDictionary(item.id, e.currentTarget);
                          }}
                          className={`opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-[#c62828]/20 hover:text-[#ef5350] transition cursor-pointer ${textMuted}`}
                          title={t("dict.delete")}
                          aria-label={t("dict.delete")}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        </span>
                      </div>
                    )
                  )}
                </div>
              )}
            </div>
          )}

          {/* =========================================================
              TAB 4: SNIPPETS
             ========================================================= */}
          {activeTab === "snippets" && (
            <div className="max-w-4xl mx-auto space-y-6">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h2 className={`text-xl font-semibold ${textPrimary}`}>{t("snip.title")}</h2>
                  <p className={`text-xs mt-1 ${textSecondary}`}>
                    {t("snip.subtitle")}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {snipIoFlash && (
                    <span className="k-note k-note--ok">
                      {snipIoFlash}
                    </span>
                  )}
                  <input
                    ref={snipImportRef}
                    type="file"
                    accept=".csv,.json,.txt"
                    className="hidden"
                    onChange={handleImportSnippetsFile}
                  />
                  <button
                    type="button"
                    onClick={() => snipImportRef.current?.click()}
                    className={`px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer ${btnSecondary}`}
                  >
                    <Upload className="w-3.5 h-3.5" /> <span className="k-lab">{t("io.importCsvJson")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportSnippets("csv")}
                    className={`px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer ${btnSecondary}`}
                  >
                    <Download className="w-3.5 h-3.5" /> <span className="k-lab">CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportSnippets("json")}
                    className={`px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer ${btnSecondary}`}
                  >
                    <Download className="w-3.5 h-3.5" /> <span className="k-lab">JSON</span>
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleAddSnippet}
                className={`p-4 rounded-2xl border grid grid-cols-12 gap-3 items-end ${bgCard}`}
              >
                <div className="col-span-4">
                  <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
                    {t("snip.trigger")}
                  </label>
                  <input
                    type="text"
                    value={newTrigger}
                    onChange={(e) => setNewTrigger(e.target.value)}
                    placeholder={t("snip.triggerPlaceholder")}
                    className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
                  />
                </div>
                <div className="col-span-6">
                  <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
                    {t("snip.expansion")}
                  </label>
                  <input
                    type="text"
                    value={newExpansion}
                    onChange={(e) => setNewExpansion(e.target.value)}
                    placeholder={t("snip.expansionPlaceholder")}
                    className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
                  />
                </div>
                <div className="col-span-2">
                  <button
                    type="submit"
                    className={`w-full py-2 px-3 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${btnPrimary}`}
                  >
                    <Plus className="w-3.5 h-3.5" /> <span className="k-lab">{t("common.create")}</span>
                  </button>
                </div>
              </form>

              <div
                ref={snippetListRef}
                className={`border rounded-2xl divide-y ${bgCard} ${
                  isDark ? "divide-[#262624]" : "divide-[#eeebe3]"
                }`}
              >
                {snippets.filter((snip) => !pendingDelete.has(`snippet:${snip.id}`)).map((snip) => (
                  <div
                    key={snip.id}
                    data-kcascade-key={snip.id}
                    data-kaona-survol=""
                    className={`p-4 flex items-center justify-between gap-4 ${bgHoverRow}`}
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <span className={`px-2.5 py-0.5 rounded-md border text-xs font-semibold ${bgSubtle} ${textPrimary}`}>
                        {t("common.quote", { text: snip.trigger_phrase })}
                      </span>
                      <div className={`text-xs leading-relaxed line-clamp-2 select-text pt-1 ${textSecondary}`} title={snip.expansion}>
                        {snip.expansion}
                      </div>
                    </div>
                    <button
                      onClick={(e) => handleDeleteSnippet(snip.id, e.currentTarget)}
                      title={t("common.delete")}
                      aria-label={t("common.delete")}
                      className={`k-aura k-aura--sm k-aura--icon k-aura--ghost cursor-pointer ${textMuted}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* =========================================================
              TAB 5: STYLES & TONS PAR APPLICATION
             ========================================================= */}
          {activeTab === "styles" && (
            <div className="max-w-4xl mx-auto space-y-6">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h2 className={`text-xl font-semibold ${textPrimary}`}>{t("styles.title")}</h2>
                  <p className={`text-xs mt-1 ${textSecondary}`}>
                    {t("styles.subtitle")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewStyleForm((prev) => !prev)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${btnPrimary}`}
                >
                  <Plus className="w-3.5 h-3.5" /> <span className="k-lab">{t("sty.new")}</span>
                </button>
              </div>

              {showNewStyleForm && (
                <form
                  onSubmit={handleCreateStyle}
                  className={`p-5 rounded-2xl border space-y-3 ${bgCard}`}
                >
                  <div className="flex items-center justify-between">
                    <h3 className={`text-sm font-semibold ${textPrimary}`}>
                      {t("sty.newTitle")}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowNewStyleForm(false)}
                      title={t("common.close")}
                      aria-label={t("common.close")}
                      className={`k-aura k-aura--sm k-aura--icon k-aura--ghost cursor-pointer ${textMuted}`}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
                        {t("sty.name")}
                      </label>
                      <input
                        type="text"
                        required
                        value={newStyleName}
                        onChange={(e) => setNewStyleName(e.target.value)}
                        placeholder={t("sty.namePlaceholder")}
                        className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
                      />
                    </div>
                    <div>
                      <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
                        {t("sty.apps")}
                      </label>
                      <input
                        type="text"
                        value={newStylePatterns}
                        onChange={(e) => setNewStylePatterns(e.target.value)}
                        placeholder={t("sty.appsPlaceholder")}
                        className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
                      />
                    </div>
                    <div>
                      <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
                        {t("sty.lang")}
                      </label>
                      <KaonaSelect
                        value={newStyleLang}
                        onChange={(e) => setNewStyleLang(e.target.value)}
                        className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
                      >
                        <option value="default">{t("sty.langDefault")}</option>
                        <option value="auto">{t("sty.langAuto")}</option>
                        <option value="fr+en">FR+EN · Français + English</option>
                        <option value="fr">FR · Français</option>
                        <option value="en">EN · English</option>
                        <option value="es">ES · Español</option>
                        <option value="de">DE · Deutsch</option>
                        <option value="it">IT · Italiano</option>
                        <option value="pt">PT · Português</option>
                        <option value="nl">NL · Nederlands</option>
                        <option value="pl">PL · Polski</option>
                        <option value="tr">TR · Türkçe</option>
                        <option value="ru">RU · Русский</option>
                        <option value="ar">AR · العربية</option>
                        <option value="sv">SV · Svenska</option>
                        <option value="ja">JA · 日本語</option>
                        <option value="ko">KO · 한국어</option>
                        <option value="zh">ZH · 简体中文</option>
                      </KaonaSelect>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={newStyleDesc}
                    onChange={(e) => setNewStyleDesc(e.target.value)}
                    placeholder={t("sty.descPlaceholder")}
                    className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
                  />
                  <textarea
                    rows={3}
                    value={newStylePrompt}
                    onChange={(e) => setNewStylePrompt(e.target.value)}
                    placeholder={t("sty.promptPlaceholder")}
                    className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewStyleForm(false)}
                      className={`px-3 py-1.5 rounded-xl text-xs cursor-pointer ${btnSecondary}`}
                    >
                      <span className="k-lab">{t("common.cancel")}</span>
                    </button>
                    <button
                      type="submit"
                      className={`px-4 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${btnPrimary}`}
                    >
                      <span className="k-lab">{t("sty.create")}</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-3">
                {styles.filter((prof) => !pendingDelete.has(`style:${prof.id}`)).map((prof) => {
                  const isEditing = editingStyleId === prof.id;
                  const profLang = prof.language && prof.language !== "default" ? prof.language : null;
                  const isCustom = !prof.is_builtin && prof.id !== "default";
                  return (
                    <div
                      key={prof.id}
                      className={`p-5 rounded-2xl border space-y-3 ${bgCard}`}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className={`text-sm font-semibold ${textPrimary}`}>{styleName(prof, t)}</h3>
                            <span className="k-count">
                              {prof.id}
                            </span>
                            {profLang && (
                              <span className="k-count">
                                {profLang}
                              </span>
                            )}
                            {styleSavedFlash === prof.id && (
                              <span className="k-state k-state--ok">
                                <Check className="h-3 w-3" /> {t("sty.saved")}
                              </span>
                            )}
                          </div>
                          <p className={`text-xs mt-0.5 ${textSecondary}`}>{styleDescription(prof, t)}</p>
                        </div>

                        {!isEditing ? (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                setEditingStyleId(prof.id);
                                setStylePromptDraft(prof.tone_prompt);
                                setStylePatternsDraft((prof.app_patterns || []).join(", "));
                                setStyleLangDraft(prof.language || "default");
                              }}
                              className={`px-3 py-1.5 rounded-xl text-xs cursor-pointer ${btnSecondary}`}
                            >
                              <span className="k-lab">{t("sty.customize")}</span>
                            </button>
                            {isCustom && (
                              <button
                                onClick={() => handleDeleteStyle(prof.id)}
                                title={t("sty.delete")}
                                className={`k-aura k-aura--sm k-aura--icon k-aura--ghost cursor-pointer ${textMuted}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleSaveStyle(prof.id)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${btnPrimary}`}
                            >
                              <span className="k-lab">{t("common.save")}</span>
                            </button>
                            <button
                              onClick={() => setEditingStyleId(null)}
                              className={`px-3 py-1.5 rounded-xl text-xs cursor-pointer ${btnSecondary}`}
                            >
                              <span className="k-lab">{t("common.cancel")}</span>
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`text-note mr-1 ${textMuted}`}>{t("sty.appsLabel")}</span>
                        {(prof.app_patterns || []).length === 0 ? (
                          <span className={`text-note italic ${textMuted}`}>
                            {t("sty.allOther")}
                          </span>
                        ) : (
                          prof.app_patterns.map((pat) => (
                            <span
                              key={pat}
                              className={`px-2 py-0.5 rounded-md border text-note font-mono ${bgSubtle} ${textPrimary}`}
                            >
                              {pat}
                            </span>
                          ))
                        )}
                      </div>

                      {isEditing ? (
                        <div className="space-y-3 pt-2">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                            <div className="sm:col-span-8">
                              <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
                                {t("sty.apps")}
                              </label>
                              <input
                                type="text"
                                value={stylePatternsDraft}
                                onChange={(e) => setStylePatternsDraft(e.target.value)}
                                className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
                              />
                            </div>
                            <div className="sm:col-span-4">
                              <label className={`block text-note font-medium mb-1 ${textSecondary}`}>
                                {t("sty.lang")}
                              </label>
                              <KaonaSelect
                                value={styleLangDraft}
                                onChange={(e) => setStyleLangDraft(e.target.value)}
                                className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
                              >
                                <option value="default">{t("sty.langDefault")}</option>
                                <option value="auto">{t("sty.langAuto")}</option>
                                <option value="fr+en">FR+EN · Français + English</option>
                                <option value="fr">FR · Français</option>
                                <option value="en">EN · English</option>
                                <option value="es">ES · Español</option>
                                <option value="de">DE · Deutsch</option>
                                <option value="it">IT · Italiano</option>
                                <option value="pt">PT · Português</option>
                                <option value="nl">NL · Nederlands</option>
                                <option value="pl">PL · Polski</option>
                                <option value="tr">TR · Türkçe</option>
                                <option value="ru">RU · Русский</option>
                                <option value="ar">AR · العربية</option>
                                <option value="sv">SV · Svenska</option>
                                <option value="ja">JA · 日本語</option>
                                <option value="ko">KO · 한국어</option>
                                <option value="zh">ZH · 简体中文</option>
                              </KaonaSelect>
                            </div>
                          </div>
                          <textarea
                            rows={3}
                            value={stylePromptDraft}
                            onChange={(e) => setStylePromptDraft(e.target.value)}
                            className={`w-full px-3 py-2 rounded-xl border text-xs ${bgSubtle} ${textPrimary}`}
                          />
                        </div>
                      ) : (
                        <div className={`p-3 rounded-xl border text-xs ${bgSubtle} ${textSecondary}`}>
                          {prof.tone_prompt}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* =========================================================
              TAB 6: NOTES / SCRATCHPAD VOCAL
             ========================================================= */}
          {activeTab === "clipboard" && (
            <KaonaClipboardPanel
              theme={{ textPrimary, textSecondary, textMuted, bgCard, bgSubtle, btnPrimary, btnSecondary, inputStyle }}
            />
          )}

          {activeTab === "notes" && (
            <div className="max-w-4xl mx-auto space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className={`text-xl font-semibold ${textPrimary}`}>{t("notes.title")}</h2>
                  <p className={`text-xs mt-1 ${textSecondary}`}>
                    {t("notes.subtitle")}
                  </p>
                </div>
                <button
                  onClick={() => {
                    setActiveNoteId(null);
                    setNoteTitleDraft("");
                    setNoteContentDraft("");
                  }}
                  className={`px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${btnPrimary}`}
                >
                  <Plus className="w-3.5 h-3.5" /> <span className="k-lab">{t("notes.new")}</span>
                </button>
              </div>

              <div className="grid grid-cols-12 gap-4">
                <div ref={noteListRef} className="col-span-4 space-y-2 max-h-[65vh] overflow-y-auto pr-1">
                  {notes.length === 0 ? (
                    <div className={`p-6 rounded-2xl border text-xs text-center ${bgCard} ${textSecondary}`}>
                      {t("note.empty")}
                    </div>
                  ) : (
                    notes.filter((n) => !pendingDelete.has(`note:${n.id}`)).map((n) => (
                      <div
                        key={n.id}
                        data-kcascade-key={n.id}
                        data-kaona-survol=""
                        onClick={() => {
                          setActiveNoteId(n.id);
                          setNoteTitleDraft(n.title);
                          setNoteContentDraft(n.content);
                        }}
                        className={`p-3.5 rounded-2xl border transition cursor-pointer flex items-start justify-between gap-2 ${
                          activeNoteId === n.id ? calloutLumen : `${bgCard} ${bgHoverRow}`
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-xs font-semibold truncate">{n.title}</div>
                          <div className={`text-note line-clamp-2 ${textSecondary}`}>{n.content}</div>
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteNote(n.id, e.currentTarget);
                          }}
                          title={t("common.delete")}
                          aria-label={t("common.delete")}

                          className={`k-aura k-aura--sm k-aura--icon k-aura--ghost cursor-pointer ${textMuted}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <form
                  onSubmit={handleSaveNote}
                  className={`col-span-8 p-5 rounded-2xl border space-y-3 flex flex-col ${bgCard}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <input
                      type="text"
                      value={noteTitleDraft}
                      onChange={(e) => setNoteTitleDraft(e.target.value)}
                      placeholder={t("note.title")}
                      className={`flex-1 h-8 px-3 rounded-xl border text-xs font-medium focus:outline-none ${bgSubtle} ${textPrimary}`}
                    />
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText(noteContentDraft)}
                      className={`px-3 py-2 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer ${btnSecondary}`}
                    >
                      <Copy className="w-3.5 h-3.5" /> <span className="k-lab">{t("common.copy")}</span>
                    </button>
                    <button
                      type="submit"
                      className={`px-4 py-2 rounded-xl text-xs font-medium cursor-pointer ${btnPrimary}`}
                    >
                      <span className="k-lab">{t("common.save")}</span>
                    </button>
                  </div>
                  <textarea
                    value={noteContentDraft}
                    onChange={(e) => setNoteContentDraft(e.target.value)}
                    rows={14}
                    placeholder={t("note.body")}
                    className={`w-full flex-1 p-3.5 rounded-xl border text-sm leading-relaxed focus:outline-none resize-none ${bgSubtle} ${textPrimary}`}
                  />
                </form>
              </div>
            </div>
          )}

          {/* =========================================================
              SETTINGS: one page, in the order common to the Kaolu apps
             ========================================================= */}
          {(activeTab === "settings" || activeTab === "audio") && (
            <div className="ku-set vk-set" ref={settingsPage}>
              <h1 className="vk-set__h1">{t("settings.title")}</h1>

              {/* ─── 1. Startup ─── */}
              <SetTitle icon={Power}>{t("settings.startup.startupSystemTray")}</SetTitle>
              <div className="ku-card">
                {IS_WINDOWS_STORE ? (
                  // Store build: start-up apps are Windows' choice (no Startup shortcut written).
                  <SetRow id="launch" title={t("settings.pill.openAtLogin")} note={t("settings.storeStartup")} />
                ) : (
                  <SetSwitch
                    id="launch"
                    title={t("settings.pill.openAtLogin")}
                    checked={Boolean(settings.open_at_login)}
                    onChange={(on) => handleUpdateSetting("open_at_login", on)}
                  />
                )}
                <SetSwitch
                  id="minimized"
                  title={t("settings.startup.startMinimizedInSystemTray")}
                  checked={settings.start_minimized !== false}
                  onChange={(on) => handleUpdateSetting("start_minimized", on)}
                />
                {/* Window behaviour, kept by the main process (electron/window-prefs.cjs) */}
                {windowPrefs && (
                  <>
                    <SetSwitch
                      id="background"
                      title={t("settings.window.closeToBackground")}
                      note={windowPrefs.trayAvailable ? t(IS_MAC ? "settings.window.trayHintMac" : "settings.window.trayHint") : undefined}
                      checked={windowPrefs.closeToBackground}
                      onChange={(on) => updateWindowPrefs({ closeToBackground: on })}
                    />
                    <SetSwitch
                      id="dock"
                      title={t(IS_MAC ? "settings.window.hideDockMac" : "settings.window.hideTaskbar")}
                      note={windowPrefs.trayAvailable ? undefined : t("settings.window.noTray")}
                      checked={windowPrefs.hideFromDockWhenMinimized && windowPrefs.trayAvailable}
                      disabled={!windowPrefs.trayAvailable}
                      onChange={(on) => updateWindowPrefs({ hideFromDockWhenMinimized: on })}
                    />
                  </>
                )}
              </div>

              {/* ─── 2. Language and look ─── */}
              <SetTitle icon={Palette}>{t("ku.look")}</SetTitle>
              <div className="ku-card">
                <SetRow id="language" title={t("settings.lang.title")}>
                  <KuWheel
                    label={t("settings.lang.title")}
                    value={uiLanguageSetting}
                    items={[
                      { id: "auto", name: t("ku.system"), note: getLanguageOption(detectedSystemLang).nativeName },
                      ...UI_LANGUAGES.map((l) => ({ id: l.code, name: l.nativeName, alt: l.englishName })),
                    ]}
                    art={<FlagArt />}
                    onChange={(id) => setUiLanguage(id as UiLanguageSetting)}
                  />
                </SetRow>
                <SetRow id="theme" title={t("settings.theme.title")}>
                  <KuWheel
                    label={t("settings.theme.title")}
                    value={kaonaTheme}
                    items={KAONA_THEMES.map((th) => ({
                      id: th.id,
                      name: t(`theme.${th.i18nKey}.label` as TranslationKey),
                      art: window.KaoluUI.themeChip(th.swatchBg, th.accent),
                    }))}
                    onTick={showKaonaTheme}
                    onChange={selectKaonaTheme}
                  />
                </SetRow>
                <SetRow id="window" title={t("ku.window")} stack>
                  <KuWindowStyle
                    label={t("ku.window")}
                    value={windowStyle}
                    labels={{
                      sheet: [t("ku.window.sheet"), t("ku.window.sheetNote")],
                      full: [t("ku.window.full"), t("ku.window.fullNote")],
                      concentric: [t("ku.window.concentric"), t("ku.window.concentricNote")],
                    }}
                    onChange={(id) => setWindowStyle(saveWindowStyle(id))}
                  />
                </SetRow>
                <SetRow id="accent" title={t("settings.accent.title")}>
                  <KuAccents
                    label={t("settings.accent.title")}
                    value={accentHex}
                    choices={ACCENT_CHOICES}
                    names={{ ...Object.fromEntries(ACCENT_CHOICES.map((c) => [c.id, t(c.labelKey)])), custom: t("ku.accentCustom") }}
                    onInput={(hex) => applyAccentColor(hex)}
                    onChange={(hex) => {
                      setAccentHex(hex);
                      setAccentColor(hex);
                    }}
                  />
                </SetRow>
                <SetSwitch
                  id="animated-background"
                  title={t("settings.animBg.title")}
                  note={t("settings.animBg.desc")}
                  checked={livingCoverOn}
                  onChange={toggleLivingCover}
                />
                <SetSwitch
                  id="calm"
                  title={t("settings.calm.title")}
                  note={t("settings.calm.desc")}
                  checked={calmMode}
                  onChange={toggleCalmMode}
                  testId="kaona-calm-toggle"
                />
              </div>

              {/* ─── 3. Dictation ─── */}
              <SetTitle icon={Mic}>{t("ku.dictation")}</SetTitle>
              <div className="ku-card">
                <SetRow
                  id="audio"
                  title={t("settings.audio.micLabel")}
                  note={`${audioData?.status?.active_device?.name || "Auto"} · ${mmInfo?.sample_rate_hz || 48000} Hz`}
                >
                  <KaonaSelect
                    value={settings.preferred_mic_substring || "auto"}
                    onChange={(e) => handleUpdateSetting("preferred_mic_substring", e.target.value)}
                    className="vk-select"
                    aria-label={t("settings.audio.micLabel")}
                  >
                    <option value="auto">{t("settings.audio.micAuto")}</option>
                    {(audioData?.devices || []).map((dev: any) => (
                      <option key={dev.index} value={dev.name}>
                        {dev.name} ({dev.default_samplerate} Hz)
                      </option>
                    ))}
                  </KaonaSelect>
                  <button
                    type="button"
                    className="ku-btn ku-btn--icon"
                    aria-label={t("settings.audio.refresh")}
                    data-ku-tip={t("settings.audio.refresh")}
                    data-ku-tip-side="top"
                    onClick={async () => {
                      await apiFetch("/api/audio/reopen", { method: "POST" }).catch(() => {});
                      refreshAudioDevices();
                    }}
                  >
                    <RefreshCw />
                  </button>
                </SetRow>
                <SetRow
                  id="model"
                  title={t("settings.audio.modelLabel")}
                  note={
                    !whisperStatus?.loaded
                      ? t("wh.idle")
                      : `${/cpu/i.test(whisperStatus.device || "") ? t("wh.cpu") : t("wh.gpu")} · ${whisperStatus.model_name || "large-v3-turbo"}`
                  }
                >
                  <KaonaSelect
                    value={settings.whisper_model || "large-v3-turbo"}
                    onChange={(e) => handleUpdateSetting("whisper_model", e.target.value)}
                    className="vk-select"
                    aria-label={t("settings.audio.modelLabel")}
                  >
                    <option value="large-v3-turbo">
                      {osText(
                        "Large-v3-Turbo (CUDA GPU) / Small Int8 (CPU)",
                        "Large-v3-Turbo (Apple Silicon MLX)",
                        "Large-v3-Turbo (CUDA GPU) / Small Int8 (CPU)"
                      )}
                    </option>
                    <option value="small">Small Int8 (~460 MB • CPU/GPU)</option>
                    <option value="base">Base Int8 (~145 MB • CPU)</option>
                  </KaonaSelect>
                  <button
                    type="button"
                    className={`ku-btn${whisperStatus?.loaded ? "" : " ku-btn--accent"}`}
                    onClick={async () => {
                      await apiFetch(whisperStatus?.loaded ? "/api/whisper/unload" : "/api/whisper/preload", { method: "POST" });
                      loadCore();
                    }}
                  >
                    {whisperStatus?.loaded ? t("settings.audio.unload") : t("settings.audio.preload")}
                  </button>
                </SetRow>
                <SetRow id="dictation-language" title={t("settings.pipeline.dictLang")}>
                  <KaonaSelect
                    value={settings.whisper_language || "auto"}
                    onChange={(e) => handleUpdateSetting("whisper_language", e.target.value)}
                    className="vk-select"
                    aria-label={t("settings.pipeline.dictLang")}
                  >
                    <option value="auto">{t("set.langAuto")}</option>
                    <option value="fr+en">FR+EN · Français + English</option>
                    <option value="en">EN · English</option>
                    <option value="fr">FR · Français</option>
                    <option value="es">ES · Español</option>
                    <option value="de">DE · Deutsch</option>
                    <option value="it">IT · Italiano</option>
                    <option value="pt">PT · Português</option>
                    <option value="nl">NL · Nederlands</option>
                    <option value="pl">PL · Polski</option>
                    <option value="tr">TR · Türkçe</option>
                    <option value="ru">RU · Русский</option>
                    <option value="ar">AR · العربية</option>
                    <option value="sv">SV · Svenska</option>
                    <option value="ja">JA · 日本語</option>
                    <option value="ko">KO · 한국어</option>
                    <option value="zh">ZH · 中文</option>
                  </KaonaSelect>
                </SetRow>
                <SetRow id="keyboard" title={t("settings.pipeline.kbLayout")}>
                  <KaonaSelect
                    value={settings.keyboard_layout || "qwerty"}
                    onChange={(e) => handleUpdateSetting("keyboard_layout", e.target.value)}
                    className="vk-select"
                    aria-label={t("settings.pipeline.kbLayout")}
                  >
                    <option value="qwerty">QWERTY (International / US)</option>
                    <option value="azerty">AZERTY (FR / BE)</option>
                  </KaonaSelect>
                </SetRow>
                <SetRow id="pipeline" title={t("settings.pipeline.mode")}>
                  <KaonaSelect
                    value={settings.pipeline_mode || "hybrid_turbo"}
                    onChange={(e) => handleUpdateSetting("pipeline_mode", e.target.value)}
                    className="vk-select"
                    aria-label={t("settings.pipeline.mode")}
                  >
                    <option value="hybrid_turbo">{t("set.pipe.hybrid_turbo")}</option>
                    <option value="multimodal_audio">{t("set.pipe.multimodal_audio")}</option>
                    <option value="local_offline">{t("set.pipe.local_offline")}</option>
                  </KaonaSelect>
                </SetRow>
                <SetFold id="cleanup" title={t("settings.localDict.title")} note={t("settings.localDict.desc")}>
                  <LocalDictationCard
                    isDark={isDark}
                    bgSubtle={bgSubtle}
                    textPrimary={textPrimary}
                    textSecondary={textSecondary}
                    btnPrimary={btnPrimary}
                    btnSecondary={btnSecondary}
                    settings={settings}
                    ollamaStatus={ollamaStatus}
                    historyRevision={`${history.length}:${history[0]?.id ?? ""}`}
                    learnedRevision={String(variantsTick)}
                    onUpdateSetting={handleUpdateSetting}
                    onUpdateSettings={handleUpdateSettings}
                  />
                </SetFold>
              </div>

              <div className="ku-card">
                <SetSwitch
                  id="live-typing"
                  title={t("settings.options.liveCursorTyping")}
                  note={t("settings.options.liveCursorTypingDesc")}
                  checked={Boolean(settings.live_cursor_typing)}
                  onChange={(on) => handleUpdateSetting("live_cursor_typing", on)}
                />
                <SetSwitch
                  id="self-repair"
                  title={t("settings.options.selfRepair")}
                  checked={settings.resolve_backtracking !== false}
                  onChange={(on) => handleUpdateSetting("resolve_backtracking", on)}
                />
                <SetSwitch
                  id="intonation"
                  title={t("settings.options.intonation")}
                  checked={settings.detect_intonation !== false}
                  onChange={(on) => handleUpdateSetting("detect_intonation", on)}
                />
                <SetSwitch
                  id="tap"
                  title={t("settings.options.tapToggle")}
                  checked={settings.tap_ptt_to_toggle !== false}
                  onChange={(on) => handleUpdateSetting("tap_ptt_to_toggle", on)}
                />
                <SetSwitch
                  id="notepad"
                  title={t("settings.options.floatingNotepad")}
                  checked={settings.unfocused_floating_notepad !== false}
                  onChange={(on) => handleUpdateSetting("unfocused_floating_notepad", on)}
                />
                <SetSwitch
                  id="calls"
                  title={t("ku.calls")}
                  checked={settings.auto_detect_calls !== false}
                  onChange={(on) => handleUpdateSetting("auto_detect_calls", on)}
                />
                <SetSwitch
                  id="whisper"
                  title={t("settings.options.whisperMode")}
                  checked={Boolean(settings.whispering_mode)}
                  onChange={(on) => handleUpdateSetting("whispering_mode", on)}
                />
                <SetSwitch
                  id="duck"
                  title={t("settings.options.autoDuck")}
                  checked={Boolean(settings.auto_duck_audio)}
                  onChange={(on) => handleUpdateSetting("auto_duck_audio", on)}
                >
                  {Boolean(settings.auto_duck_audio) && (
                    <KaonaSelect
                      value={String(settings.auto_duck_level ?? 0.15)}
                      onChange={(e) => handleUpdateSetting("auto_duck_level", parseFloat(e.target.value))}
                      className="vk-select vk-select--short"
                      aria-label={t("settings.options.autoDuck")}
                    >
                      <option value="0.15">15%</option>
                      <option value="0.1">10%</option>
                      <option value="0.25">25%</option>
                      <option value="0">0%</option>
                    </KaonaSelect>
                  )}
                </SetSwitch>
                <SetSwitch
                  id="studio-voice"
                  title={t("ku.voiceFilter")}
                  note={t("adv.suppressesFanHumKeyboardClicks")}
                  checked={Boolean(settings.studio_voice_enabled)}
                  onChange={(on) => handleUpdateSetting("studio_voice_enabled", on)}
                />
                {Boolean(settings.studio_voice_enabled) && (
                  <StudioVoiceSettings {...advancedCard} />
                )}
              </div>

              <SetTitle icon={Languages}>{t("ku.translation")}</SetTitle>
              <div className="ku-card">
                <SetRow id="translate-dictation" title={t("settings.options.translateDict")}>
                  <KaonaSelect
                    value={settings.translate_dictation_to || "off"}
                    onChange={(e) => handleUpdateSetting("translate_dictation_to", e.target.value)}
                    className="vk-select"
                    aria-label={t("settings.options.translateDict")}
                  >
                    <option value="off">{t("settings.options.translateOff")}</option>
                    <option value="en">EN · English</option>
                    <option value="fr">FR · Français</option>
                    <option value="es">ES · Español</option>
                    <option value="de">DE · Deutsch</option>
                    <option value="it">IT · Italiano</option>
                    <option value="pt">PT · Português</option>
                    <option value="ja">JA · 日本語</option>
                  </KaonaSelect>
                </SetRow>
                <SetRow id="translate-meetings" title={t("settings.options.translateConf")}>
                  <KaonaSelect
                    value={settings.conference_live_translate_to || "en"}
                    onChange={(e) => handleUpdateSetting("conference_live_translate_to", e.target.value)}
                    className="vk-select"
                    aria-label={t("settings.options.translateConf")}
                  >
                    <option value="off">{t("settings.options.translateOff")}</option>
                    <option value="en">EN · English</option>
                    <option value="fr">FR · Français</option>
                    <option value="es">ES · Español</option>
                    <option value="de">DE · Deutsch</option>
                  </KaonaSelect>
                </SetRow>
                <SetSwitch
                  id="translate-voice"
                  title={t("settings.options.voiceTransCmds")}
                  checked={settings.voice_translation_commands !== false}
                  onChange={(on) => handleUpdateSetting("voice_translation_commands", on)}
                />
              </div>

              {/* ─── The pill ─── */}
              <SetTitle icon={AppWindow}>{t("settings.pill.title")}</SetTitle>
              <div className="ku-card">
                <SetSwitch
                  id="pill-dictation"
                  title={t("settings.pill.inDictation")}
                  checked={settings.show_pill_in_dictation !== false && !settings.streamer_discreet_mode}
                  disabled={Boolean(settings.streamer_discreet_mode)}
                  onChange={(on) => handleUpdateSetting("show_pill_in_dictation", on)}
                />
                <SetSwitch
                  id="pill-rest"
                  title={t("settings.pill.outsideDictation")}
                  checked={
                    Boolean(settings.show_pill_outside_dictation ?? settings.oled_auto_hide === false) && !settings.streamer_discreet_mode
                  }
                  disabled={Boolean(settings.streamer_discreet_mode)}
                  onChange={(on) => {
                    const patch = { show_pill_outside_dictation: on, oled_auto_hide: !on };
                    setSettings((prev: any) => ({ ...prev, ...patch }));
                    apiFetch("/api/settings", { method: "PUT", body: JSON.stringify(patch) }).catch(() => {});
                  }}
                />
                <SetSwitch
                  id="pill-meeting"
                  title={t("settings.pill.inConference")}
                  checked={settings.show_pill_in_conference !== false && !settings.streamer_discreet_mode}
                  disabled={Boolean(settings.streamer_discreet_mode)}
                  onChange={(on) => handleUpdateSetting("show_pill_in_conference", on)}
                />
                <SetSwitch
                  id="pill-words"
                  title={t("set.livePreview")}
                  checked={settings.live_pill_streaming !== false}
                  onChange={(on) => handleUpdateSetting("live_pill_streaming", on)}
                />
                <SetSwitch
                  id="pill-discreet"
                  title={t("settings.pill.streamerMode")}
                  checked={Boolean(settings.streamer_discreet_mode)}
                  onChange={(on) => handleUpdateSetting("streamer_discreet_mode", on)}
                />
                <SetSwitch
                  id="pill-capture"
                  title={t("ku.hideCapture")}
                  checked={Boolean(settings.hide_pill_in_screen_capture)}
                  onChange={(on) => {
                    handleUpdateSetting("hide_pill_in_screen_capture", on);
                    window.kaonaElectron?.setPillCaptureProtection?.(on);
                  }}
                />
                <SetRow id="pill-position" title={t("settings.pill.resetPos")} note={t("settings.pill.desc")}>
                  <button
                    type="button"
                    className="ku-btn"
                    onClick={async () => {
                      await apiFetch("/api/pill/reset-position", { method: "POST" }).catch(() => {});
                      window.kaonaElectron?.resetPillPosition?.();
                      setPillResetFlash(true);
                      window.setTimeout(() => setPillResetFlash(false), 2500);
                    }}
                  >
                    <RotateCcw />
                    <span>{pillResetFlash ? t("settings.pill.resetDone") : t("settings.pill.resetPos")}</span>
                  </button>
                </SetRow>
                <SetFold id="pill-look" title={t("ps.title")} note={t("ps.hint")}>
                  <PillAppearanceStudioCard
                    settings={settings}
                    isDark={isDark}
                    bgSubtle={bgSubtle}
                    bgHoverRow={bgHoverRow}
                    textPrimary={textPrimary}
                    textSecondary={textSecondary}
                    textMuted={textMuted}
                    btnSecondary={btnSecondary}
                    onPatchSettings={async (patch) => {
                      setSettings((prev: any) => ({ ...prev, ...patch }));
                      await apiFetch("/api/settings", {
                        method: "PUT",
                        body: JSON.stringify(patch),
                      }).catch(() => {});
                    }}
                  />
                </SetFold>
              </div>

              {/* ─── Voice commands, sounds, models ─── */}
              <div className="ku-card">
                <SetFold
                  id="voice-commands"
                  title={t("settings.vc.title")}
                  note={t("settings.vc.activeCount", {
                    enabled: voiceCommandsCatalog.filter((c) => c.enabled !== false).length,
                    total: voiceCommandsCatalog.length || 26,
                  })}
                >
                  <div className="vk-body">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <p className={`text-note ${textSecondary}`}>{t("settings.vc.desc")}</p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleAllVoiceCommands(true)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${btnSecondary}`}
                      >
                        <span className="k-lab">{t("settings.vc.enableAll")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleAllVoiceCommands(false)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${btnSecondary}`}
                      >
                        <span className="k-lab">{t("settings.vc.disableAll")}</span>
                      </button>
                    </div>
                  </div>
                  <div className="space-y-3.5">
                    {(["punctuation", "formatting", "ai_modes", "quick_actions"] as const).map((cat) => {
                      const groupCmds = voiceCommandsCatalog.filter((c) => c.category === cat);
                      if (groupCmds.length === 0) return null;
                      return (
                        <div key={cat} className={`p-3.5 rounded-2xl border space-y-2.5 ${bgSubtle}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-xs font-semibold ${textPrimary}`}>
                              {t(`settings.vc.cat.${cat}` as TranslationKey)}
                            </span>
                            <div className="flex items-center gap-2 text-note">
                              <button
                                type="button"
                                onClick={() => handleToggleAllVoiceCommands(true, cat)}
                                className="text-[#9fd9cf] hover:underline cursor-pointer"
                              >
                                {t("settings.vc.enableCat")}
                              </button>
                              <span className={textMuted}>•</span>
                              <button
                                type="button"
                                onClick={() => handleToggleAllVoiceCommands(false, cat)}
                                className={`${textMuted} hover:underline cursor-pointer`}
                              >
                                {t("settings.vc.disableCat")}
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {groupCmds.map((cmd) => {
                              const isOn = cmd.enabled !== false;
                              return (
                                <label
                                  key={cmd.id}
                                  className={`p-2.5 rounded-xl border flex items-start justify-between gap-2.5 cursor-pointer select-none transition ${
                                    isOn
                                      ? `${bgCard} border-white/15`
                                      : "bg-white/15 border-white/5 opacity-60"
                                  }`}
                                >
                                  <div className="flex items-start gap-2 min-w-0">
                                    <KaonaToggleCheckbox
                                      checked={isOn}
                                      onChange={(e) =>
                                        handleToggleVoiceCommand(cmd.id, e.target.checked)
                                      }
                                      className="w-4 h-4 mt-0.5 rounded cursor-pointer shrink-0 accent-(--kg-tint)"
                                    />
                                    <div className="min-w-0">
                                      <div className={`text-xs font-semibold ${textPrimary}`}>
                                        {voiceCommandName(cmd, t)}
                                      </div>
                                      <div className={`text-note mt-0.5 ${textSecondary}`}>
                                        {Array.isArray(cmd.triggers) ? cmd.triggers.join(" • ") : ""}
                                      </div>
                                    </div>
                                  </div>
                                  <span
                                    className={`k-note shrink-0 ${isOn ? "k-note--ok" : "k-note--off"}`}
                                  >
                                    {isOn ? "ON" : "OFF"}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  </div>
                </SetFold>
                <SetFold id="models" title={t("adv.hardwareProfileLocalFasterWhisper")} note={t("adv.automaticGpuCpuCalibrationAnd")}>
                  <HardwareModelsSettings {...advancedCard} />
                </SetFold>
                <SetFold id="memory" title={t("settings.vram.title")} note={t("settings.vram.desc")}>
                  <div className="vk-body">
                    {suiteBridgeStatus?.gpu?.available && (
                      <div className={`p-3 rounded-xl border space-y-2 text-xs ${bgSubtle}`}>
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className={`font-semibold ${textPrimary}`}>
                            {suiteBridgeStatus.gpu.gpu_name}
                          </span>
                          <span className="font-mono text-[#68bdb0]">
                            {t("set.vram", {
                                  flow: suiteBridgeStatus.kaona_estimated_vram_mb ?? 0,
                                  used: suiteBridgeStatus.gpu.used_mb,
                                  total: suiteBridgeStatus.gpu.total_mb,
                                })}
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-[#68bdb0] to-(--kg-tint) transition-all"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round(
                                  ((suiteBridgeStatus.gpu.used_mb || 0) /
                                    Math.max(1, suiteBridgeStatus.gpu.total_mb || 1)) *
                                    100
                                )
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}
                    <div>
                      <SetSwitch
                        id="vram-saver"
                        title={t("settings.vram.saverMode")}
                        checked={settings.vram_saver_mode !== false}
                        onChange={(on) => handleUpdateSetting("vram_saver_mode", on)}
                      />
                      <SetSwitch
                        id="vram-yield"
                        title={t("settings.vram.autoYield")}
                        checked={settings.vram_auto_yield_pressure !== false}
                        onChange={(on) => handleUpdateSetting("vram_auto_yield_pressure", on)}
                      />
                      <SetRow id="vram-idle" title={t("settings.vram.idleLabel")}>
                        <KaonaSelect
                          value={String(settings.vram_idle_unload_minutes ?? 0)}
                          onChange={(e) => handleUpdateSetting("vram_idle_unload_minutes", Number(e.target.value))}
                          className="vk-select"
                          aria-label={t("settings.vram.idleLabel")}
                        >
                          <option value="0">{t("settings.vram.idleNever")}</option>
                          <option value="5">{t("settings.vram.idleMin", { min: 5 })}</option>
                          <option value="10">{t("settings.vram.idleMin", { min: 10 })}</option>
                          <option value="20">{t("settings.vram.idleMin", { min: 20 })}</option>
                        </KaonaSelect>
                        <button
                          type="button"
                          className="ku-btn"
                          onClick={async () => {
                            await apiFetch("/api/suite/vram/release", { method: "POST" }).catch(() => {});
                            setVramFreedFlash(true);
                            window.setTimeout(() => setVramFreedFlash(false), 2000);
                            loadCore();
                          }}
                        >
                          {vramFreedFlash ? t("settings.vram.freed") : t("settings.vram.freeNow")}
                        </button>
                      </SetRow>
                      <SetSwitch
                        id="suite-bridge"
                        title={t("settings.vram.suiteBridge")}
                        checked={settings.suite_bridge_enabled !== false}
                        onChange={(on) => handleUpdateSetting("suite_bridge_enabled", on)}
                      />
                    </div>
                  </div>
                </SetFold>
                <SetFold id="kept-audio" title={t("adv.opusAudioCompressionDiskRetention")} note={t("adv.automaticallyCompressesDictationsMeeting")}>
                  <AudioStorageSettings {...advancedCard} />
                </SetFold>
              </div>
              <div className="ku-card">
                <div className="vk-sounds">
                  <KaonaSoundSettings
                    className={`kf-sound-settings text-xs ${textPrimary}`}
                    labels={{
                      title: t("settings.sounds.title"),
                      desc: t("settings.sounds.desc"),
                      types: t("settings.sounds.types"),
                      extras: t("settings.sounds.dictation"),
                      groups: {
                        hover: t("settings.sounds.group.hover"),
                        click: t("settings.sounds.group.click"),
                        toggles: t("settings.sounds.group.toggles"),
                        notify: t("settings.sounds.group.notify"),
                        feedback: t("settings.sounds.group.feedback"),
                        windows: t("settings.sounds.group.windows"),
                      },
                    }}
                    extras={KAONA_DICTATION_SOUNDS.map((g) => ({
                      id: g.id,
                      label: t(`settings.sounds.group.${g.id}` as Parameters<typeof t>[0]),
                      son: g.sound,
                      action: g.action,
                    }))}
                    langue={lang}
                    onChange={(state) => setSoundsEnabled(!state.coupe)}
                  />
                </div>
              </div>

              {/* ─── 4. General ─── */}
              <SetTitle icon={SlidersHorizontal}>{t("ku.general")}</SetTitle>
              <div className="ku-card" data-setting="account">
                <KaonaIdCard textPrimary={textPrimary} textSecondary={textSecondary} textMuted={textMuted} />
              </div>
              {IS_MAC ? (
                <div className="ku-card" data-setting="permissions">
                  <MacPermissionsCard textPrimary={textPrimary} textSecondary={textSecondary} btnSecondary={btnSecondary} />
                </div>
              ) : IS_LINUX ? (
                <div className="ku-card" data-setting="permissions">
                  <LinuxPermissionsCard bgSubtle={bgSubtle} textPrimary={textPrimary} textSecondary={textSecondary} btnSecondary={btnSecondary} />
                </div>
              ) : null}
              <div className="ku-card">
                <SetFold id="shortcuts" title={t("settings.shortcuts.title")} note={t("settings.shortcuts.desc")}>
                  <div className="vk-body">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={async () => {
                        const defaults = { ...SHORTCUT_DEFAULTS, ...(IS_MAC ? SHORTCUT_DEFAULTS_MAC : {}) };
                        setSettings((prev: any) => ({ ...prev, ...defaults }));
                        await apiFetch("/api/settings", {
                          method: "PUT",
                          body: JSON.stringify(defaults),
                        }).catch(() => {});
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs cursor-pointer ${btnSecondary}`}
                    >
                      <span className="k-lab">{t("settings.shortcuts.reset")}</span>
                    </button>
                  </div>
                  <div className="divide-y divide-white/[0.06]">
                    {[
                      "shortcut_ptt",
                      "shortcut_handsfree",
                      "shortcut_selection_rewrite",
                      "shortcut_quick_rephrase",
                      "shortcut_quick_rephrase_prev",
                      "shortcut_vision_aware",
                      "shortcut_context_basket",
                      "shortcut_conference_bookmark",
                      "shortcut_ptt_alt",
                      "shortcut_paste_last",
                      "shortcut_dismiss",
                    ].map((scKey) => {
                      const isRecording = recordingShortcutKey === scKey;
                      const isAzerty = (settings.keyboard_layout || "azerty") === "azerty";
                      return (
                        <div
                          key={scKey}
                          className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                        >
                          <span className={`text-xs font-medium ${textPrimary}`}>
                            {t(`sc.${scKey}` as TranslationKey)}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (isRecording) {
                                  setRecordingShortcutKey(null);
                                  setRecordedParts([]);
                                  recordedPartsRef.current = [];
                                } else {
                                  setRecordingShortcutKey(scKey);
                                  setRecordedParts([]);
                                  recordedPartsRef.current = [];
                                }
                              }}
                              onMouseDown={(e) => {
                                if (!isRecording) return;
                                if (e.button === 1 || e.button === 3 || e.button === 4) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const mName =
                                    e.button === 3 ? "Mouse4" : e.button === 4 ? "Mouse5" : "MouseMiddle";
                                  setRecordingShortcutKey(null);
                                  setRecordedParts([]);
                                  recordedPartsRef.current = [];
                                  handleUpdateSetting(scKey, mName);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (!isRecording) return;
                                e.preventDefault();
                                e.stopPropagation();
                                // src/shortcutKeys.ts (tested by scripts/check-shortcuts.mjs).
                                const uniq = recordShortcutParts(e, { os: CURRENT_OS, azerty: isAzerty });
                                if (uniq === null) {
                                  // A key it cannot name (Return, arrows…): keep listening rather
                                  // than save its modifiers alone ("Ctrl").
                                  recordedPartsRef.current = [];
                                  setRecordedParts([]);
                                } else if (uniq.length > 0) {
                                  recordedPartsRef.current = uniq;
                                  setRecordedParts(uniq);
                                }
                              }}
                              onKeyUp={() => {
                                if (!isRecording || recordedPartsRef.current.length === 0) return;
                                const combo = recordedPartsRef.current.join("+");
                                setRecordingShortcutKey(null);
                                setRecordedParts([]);
                                recordedPartsRef.current = [];
                                handleUpdateSetting(scKey, combo);
                              }}
                              className="k-liquid k-liquid--sm transition cursor-pointer" aria-pressed={isRecording}
                            >
                              <span className="k-lab">{isRecording
                                ? recordedParts.length > 0
                                  ? shortcutLabel(recordedParts.join("+"))
                                  : t("settings.shortcuts.listening")
                                : shortcutLabel(settings[scKey]) || t("settings.shortcuts.define")}</span>
                            </button>
                            {/* Applied on blur / Enter, not on every keystroke: a half-typed "Ctrl+"
                                was saved as bare Control and started dictations while typing. */}
                            <button
                              type="button"
                              className="k-aura k-aura--sm k-aura--ghost"
                              disabled={(settings[scKey] || "") === shortcutDefault(scKey)}
                              onClick={() => handleUpdateSetting(scKey, shortcutDefault(scKey))}
                            >
                              <span className="k-lab">{t("settings.shortcuts.resetOne")}</span>
                            </button>
                            <input
                              key={`${scKey}:${settings[scKey] || ""}`}
                              type="text"
                              defaultValue={settings[scKey] || ""}
                              onBlur={(e) => {
                                const next = e.target.value.trim();
                                if (next !== (settings[scKey] || "")) handleUpdateSetting(scKey, next);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                              }}
                              placeholder={t("settings.shortcuts.notSet")}
                              className={`w-36 shrink-0 h-8 px-2 rounded-lg border text-note font-mono text-center focus:outline-none placeholder:font-sans ${bgSubtle} ${textSecondary}`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <AppShortcutsList />
                  </div>
                </SetFold>
                <SetRow id="display-name" title={t("set.displayName")}>
                  <input
                    type="text"
                    value={settings.user_display_name || ""}
                    onChange={(e) => handleUpdateSetting("user_display_name", e.target.value)}
                    placeholder={t("set.displayNamePlaceholder")}
                    aria-label={t("set.displayName")}
                    className="ku-field"
                  />
                </SetRow>
                <SetSwitch
                  id="strict-local"
                  title={t("nav.strictLocal")}
                  note={t("adv.blocks100OfOutboundNetwork")}
                  checked={Boolean(settings.strict_local_only)}
                  onChange={(on) => handleUpdateSetting("strict_local_only", on)}
                />
                <SetFold id="privacy" title={t("settings.privacy.title")}>
                  <p className={`text-note leading-relaxed ${textSecondary}`}>{t("settings.privacy.desc")}</p>
                </SetFold>
                <SetFold id="backup" title={t("ku.backup")} note={t("ku.backupNote")}>
                  <VaultSettings {...advancedCard} onVaultRestored={() => loadAll(true)} />
                </SetFold>
                <AdminWindowsSettings btnPrimary={btnPrimary} btnSecondary={btnSecondary} />
                <SetFold id="phone" title={t("adv.mobileQrPairingWirelessContinuity")} note={t("adv.pairingScanThenCode")}>
                  <MobilePairingSettings {...advancedCard} />
                </SetFold>
                <SetFold id="assistant" title={t("adv.builtInLocalMcpServer")} note={t("ku.assistantNote")}>
                  <McpSettings {...advancedCard} />
                </SetFold>
                <SetFold id="keys" title={t("settings.keys.title")} note={t("settings.keys.desc")}>
                  <form onSubmit={handleSaveKeys} className="vk-body">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div>
                        {Object.keys(maskedKeys || {}).length > 0 &&
                          !Object.values(maskedKeys).some((k: any) => k?.configured) && (
                            <p className={`text-xs mt-1 ${textPrimary}`}>{t("key.missing")}</p>
                          )}
                      </div>
                      <div className="flex items-center gap-2">
                        {Object.values(maskedKeys || {}).some((k: any) => k?.configured) && (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await apiFetch("/api/keys", { method: "DELETE" });
                              setMaskedKeys(res || {});
                              try {
                                localStorage.removeItem("kaona_cached_masked_keys");
                              } catch {}
                              loadCore();
                            }}
                            className={`px-3 py-1.5 rounded-xl text-xs cursor-pointer text-red-300 hover:text-red-200 ${btnSecondary}`}
                          >
                            <span className="k-lab">{t("settings.keys.clear")}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleTestLlm}
                          disabled={testingLlm}
                          className={`px-3 py-1.5 rounded-xl text-xs cursor-pointer ${btnSecondary}`}
                        >
                          <span className="k-lab">{testingLlm ? t("settings.keys.testing") : t("settings.keys.test")}</span>
                        </button>
                        <button
                          type="submit"
                          className={`px-4 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${btnPrimary}`}
                        >
                          <span className="k-lab">{t("settings.keys.save")}</span>
                        </button>
                      </div>
                    </div>

                    {llmStatus?.cloud_warning && (
                      <div className="p-2.5 rounded-xl bg-[#2a1d12]/80 border border-[#f57c00]/40 text-note text-[#ffb74d] flex items-center justify-between gap-3 flex-wrap">
                        <span><InlineIcon icon={AlertTriangle} size={12} />{llmStatus.cloud_warning}</span>
                        {ollamaStatus?.available && settings.llm_provider !== "ollama" && (
                          <button
                            type="button"
                            onClick={() => handleUpdateSetting("llm_provider", "ollama")}
                            className="k-liquid k-liquid--sm cursor-pointer k-liquid--accent"
                          >
                            <span className="k-lab">Ollama Local</span>
                          </button>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {[
                        {
                          key: "GEMINI_API_KEY",
                          label: "Google Gemini",
                          linkLabel: "AI Studio",
                          linkUrl: "https://aistudio.google.com/app/apikey",
                          hint: "AIzaSy…",
                        },
                        {
                          key: "XAI_API_KEY",
                          label: "xAI Grok",
                          linkLabel: "xAI Console",
                          linkUrl: "https://console.x.ai/",
                          hint: "xai-…",
                        },
                        {
                          key: "DEEPSEEK_API_KEY",
                          label: "DeepSeek V3 / R1",
                          linkLabel: "DeepSeek",
                          linkUrl: "https://platform.deepseek.com/api_keys",
                          hint: "sk-…",
                        },
                        {
                          key: "ANTHROPIC_API_KEY",
                          label: "Anthropic Claude",
                          linkLabel: "Anthropic",
                          linkUrl: "https://console.anthropic.com/settings/keys",
                          hint: "sk-ant-…",
                        },
                        {
                          key: "OPENAI_API_KEY",
                          label: "OpenAI GPT-4o",
                          linkLabel: "OpenAI",
                          linkUrl: "https://platform.openai.com/api-keys",
                          hint: "sk-…",
                        },
                      ].map((item) => {
                        const info = maskedKeys[item.key];
                        return (
                          <div key={item.key} className={`p-3 rounded-xl border space-y-2 ${bgSubtle}`}>
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-xs font-semibold ${textPrimary}`}>{item.label}</span>
                              <button
                                type="button"
                                onClick={() => openExternalUrl(item.linkUrl)}
                                className="k-liquid k-liquid--sm inline-flex items-center gap-1 cursor-pointer transition k-liquid--accent"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span className="k-lab">{item.linkLabel}</span>
                              </button>
                            </div>

                            <div className="flex items-center gap-2">
                              <input
                                type="password"
                                value={keyInputs[item.key] || ""}
                                onChange={(e) =>
                                  setKeyInputs((prev) => ({ ...prev, [item.key]: e.target.value }))
                                }
                                placeholder={
                                  info?.configured
                                    ? t("settings.keys.activePlaceholder", { masked: info.masked })
                                    : t("settings.keys.emptyPlaceholder", { hint: item.hint })
                                }
                                className={`flex-1 px-3 py-2 rounded-xl border text-xs ${
                                  info?.configured ? "border-[#68bdb0]/50" : ""
                                } ${bgCard} ${textPrimary}`}
                              />
                              {info?.configured && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await apiFetch(
                                      `/api/keys?key=${encodeURIComponent(item.key)}`,
                                      { method: "DELETE" }
                                    );
                                    setMaskedKeys(res || {});
                                    loadCore();
                                  }}
                                  className={`px-2.5 py-2 rounded-xl text-xs cursor-pointer text-zinc-400 hover:text-red-300 ${btnSecondary}`}
                                >
                                  <span className="k-lab">✕</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {testResult && (
                      <div className={`p-3 rounded-xl border text-xs space-y-1 ${bgSubtle}`}>
                        <div className={`flex items-center justify-between font-semibold ${textPrimary}`}>
                          <span>
                            {testResult.provider} ({testResult.model})
                          </span>
                          <span className="font-mono text-[#68bdb0]">{testResult.latency_ms} ms</span>
                        </div>
                        <div className={textSecondary}>{testResult.input}</div>
                        <div className={`font-medium ${textPrimary}`}>{testResult.output}</div>
                      </div>
                    )}
                  </form>
                </SetFold>
                {/* Administrator (isAdmin of the account): its options, and a preview of the app as a standard
                    account sees it. Never shown to a standard account. */}
                {adminMode.isAdmin && (
                  <SetSwitch
                    id="admin"
                    title={t("settings.admin.previewNonAdmin")}
                    note={t("settings.admin.previewNonAdminDesc")}
                    checked={adminMode.previewNonAdmin}
                    onChange={(on) => setPreviewNonAdmin(on)}
                  />
                )}
              </div>

              {/* ─── 5. Updates ─── */}
              <SetTitle icon={RefreshCw}>{t("ku.updates")}</SetTitle>
              <div className="ku-card">
                <SetRow
                  id="version"
                  title={t("settings.storeVersion", { version: versionInfo.version })}
                  note={IS_WINDOWS_STORE ? t("settings.storeManaged") : t("updates.desc")}
                >
                  {/* Microsoft Store build: the Store checks and installs. */}
                  {!IS_WINDOWS_STORE && (
                    <button type="button" className="ku-btn" disabled={checkingUpdate} onClick={handleCheckUpdate}>
                      <RefreshCw className={checkingUpdate ? "animate-spin" : ""} />
                      <span>{t("ku.check")}</span>
                    </button>
                  )}
                </SetRow>
                {updateNotice && <div className="vk-body vk-sep">{updateNotice}</div>}
              </div>

              {/* ─── 6. Report a Bug, last ─── */}
              <div className="ku-set__last">
                <button type="button" onClick={() => setBugModalOpen(true)} aria-label={t("bug.btn")} className="ku-btn ku-btn--danger">
                  <Bug />
                  <span>{t("bug.btn")}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* ─── DETAILS OF THE SELECTED DICTATION (.kaona__insp) ─── */}
      {activeTab === "home" && (
        <>
        <div
          className="insp-resize"
          onPointerDown={handleStartInspResize}
          onDoubleClick={resetInspWidth}
          title={t("side.resize")}
        />
        <aside className="ku-aside kaona__insp" aria-live="polite">
          {inspEntry ? (
            <>
              <div className="insp__h">
                <b>{t("insp.title", { time: formatEntryTime(inspEntry.timestamp_ms) })}</b>
                <span>
                  {[appLabel(inspEntry.app_name, t), formatDuration(inspEntry.duration_sec)]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <div className="insp__txt">{inspEntry.polished_text || inspEntry.raw_text}</div>
              <div className="insp__acts">
                <button
                  type="button"
                  className="k-liquid k-liquid--sm k-liquid--accent"
                  onClick={(e) => handleCopy(inspEntry, e.currentTarget)}
                >
                  {copiedId === inspEntry.id ? <KaonaCheck /> : <Copy />}
                  <KaonaSwapText className="k-lab" text={copiedId === inspEntry.id ? t("home.copied") : t("home.copy")} />
                </button>
                <button
                  type="button"
                  className="k-liquid k-liquid--sm"
                  onClick={() => handleRetry(inspEntry.id)}
                  disabled={retryingId === inspEntry.id}
                >
                  <RotateCcw className={retryingId === inspEntry.id ? "animate-spin" : ""} />
                  <span className="k-lab">{t("home.rephrase")}</span>
                </button>
                <button
                  type="button"
                  className="k-aura k-aura--sm k-aura--icon k-aura--danger"
                  title={t("common.delete")}
                  aria-label={t("home.delete")}
                  onClick={(e) => {
                    const row = historyListRef.current?.querySelector(`[data-kcascade-key="${CSS.escape(inspEntry.id)}"]`);
                    handleDeleteHistory(inspEntry.id, row || e.currentTarget);
                  }}
                >
                  <Trash2 />
                </button>
              </div>
              <div className="insp__acts insp__acts--more">
                <button
                  type="button"
                  className="k-aura k-aura--sm k-aura--ghost"
                  title={t("hist.edit")}
                  onClick={() => {
                    if (editingHistoryId === inspEntry.id) {
                      setEditingHistoryId(null);
                      setEditingHistoryText("");
                    } else {
                      setEditingHistoryId(inspEntry.id);
                      setEditingHistoryText(inspEntry.polished_text);
                    }
                  }}
                >
                  <Pencil />
                  <span className="k-lab">{editingHistoryId === inspEntry.id ? t("common.close") : t("common.edit")}</span>
                </button>
                <button
                  type="button"
                  className="k-aura k-aura--sm k-aura--ghost"
                  title={t("hist.listen")}
                  onClick={() => setShowRawMap((prev) => ({ ...prev, [inspEntry.id]: !prev[inspEntry.id] }))}
                >
                  <Volume2 />
                  <span className="k-lab">{showRawMap[inspEntry.id] ? t("common.close") : t("common.listen")}</span>
                </button>
              </div>
              <div className="insp__sec">
                {inspTone && (
                  <div className="insp__kv">
                    <span>{t("insp.tone")}</span>
                    <b>{inspTone}</b>
                  </div>
                )}
                {inspEntry.app_name && (
                  <div className="insp__kv">
                    <span>{t("insp.app")}</span>
                    <b>{appLabel(inspEntry.app_name, t)}</b>
                  </div>
                )}
                <div className="insp__kv">
                  <span>{t("insp.words")}</span>
                  <b>{(inspEntry.word_count || 0).toLocaleString(lang)}</b>
                </div>
                {inspEntry.wpm > 0 && (
                  <div className="insp__kv">
                    <span>{t("insp.pace")}</span>
                    <b>{t("insp.paceValue", { n: Math.round(inspEntry.wpm).toLocaleString(lang) })}</b>
                  </div>
                )}
                {inspEntry.duration_sec > 0 && (
                  <div className="insp__kv">
                    <span>{t("insp.duration")}</span>
                    <b>{formatDuration(inspEntry.duration_sec)}</b>
                  </div>
                )}
              </div>
            </>
          ) : (
            <p className="insp__empty">{t("insp.empty")}</p>
          )}
        </aside>
        </>
      )}

      <BugReportModal
        open={bugModalOpen}
        onClose={() => setBugModalOpen(false)}
        version={versionInfo.version}
        isDark={isDark}
        diagnostics={{
          engineState,
          whisperModel: settings.whisper_model || whisperStatus?.model_name,
          whisperDevice: whisperStatus?.device,
          computeType: whisperStatus?.compute_type,
          gpuName: suiteBridgeStatus?.gpu?.gpu_name,
          vramUsedMb: suiteBridgeStatus?.gpu?.used_mb,
          strictLocalOnly: Boolean(settings.strict_local_only),
          uipiBridgeRunning: Boolean(uipiBridgeInfo?.bridge_running || uipiBridgeInfo?.engine_elevated),
          diarizationBackend: diarizationInfo?.active_backend || "cepstral_64",
        }}
      />

      <AskMemoryModal
        open={askMemoryOpen}
        isDark={isDark}
        onClose={() => setAskMemoryOpen(false)}
        onOpenConference={(confId) => {
          setActiveConferenceId(confId);
          setActiveTab("conference");
        }}
        onOpenNotesTab={() => setActiveTab("notes")}
      />

      <AppShortcutsHost
        builtin={builtinShortcutOwners}
        azerty={(settings.keyboard_layout || "azerty") === "azerty"}
        anywhere={{ [`btn:${t("bug.btn")}`]: () => setBugModalOpen(true) }}
      />
      <WisprFlowNotice
        keys={shortcutLabel(settings.shortcut_ptt || shortcutDefault("shortcut_ptt"))}
        onOpenShortcuts={() => {
          openSetting("shortcuts");
        }}
      />

      <OnboardingTour
        open={onboardingOpen}
        isDark={isDark}
        liveBars={liveBars}
        pttShortcut={settings.shortcut_ptt || shortcutDefault("shortcut_ptt")}
        studioVoiceEnabled={Boolean(settings.studio_voice_enabled)}
        userDisplayName={settings.user_display_name || ""}
        onUpdateSetting={handleUpdateSetting}
        onOpenAskMemory={() => {
          setOnboardingOpen(false);
          setAskMemoryOpen(true);
        }}
        onJumpToAccountSettings={() => {
          openSetting("keys");
        }}
        onNavigate={(tab, section) => {
          if (tab === "settings" && section) openSetting(section);
          else setActiveTab(tab as TabId);
        }}
        onCompleteOrSkip={() => {
          setOnboardingOpen(false);
          try {
            localStorage.setItem("kaona_onboarding_seen", "1");
          } catch {}
          if (!settings.onboarding_completed) {
            handleUpdateSetting("onboarding_completed", true);
          }
        }}
      />
    </div>
  );
};
