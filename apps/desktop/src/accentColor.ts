import type { TranslationKey } from "./i18n/translations";

/**
 * Accent colours offered in Settings, the same in every Kaolu app. The first one (empty) keeps the
 * colour of the theme. A saved colour that is not in the list stays, shown as the custom one.
 */
export const ACCENT_CHOICES: Array<{ id: string; hex: string; labelKey: TranslationKey }> = [
  { id: "auto", hex: "", labelKey: "acc.default" },
  { id: "kaolu", hex: "#c4a8ff", labelKey: "acc.kaolu" },
  { id: "blue", hex: "#6ea8ff", labelKey: "acc.blue" },
  { id: "cyan", hex: "#5fd4e6", labelKey: "acc.cyan" },
  { id: "pink", hex: "#f472b6", labelKey: "acc.pink" },
  { id: "red", hex: "#f87171", labelKey: "acc.red" },
  { id: "orange", hex: "#fb923c", labelKey: "acc.orange" },
  { id: "amber", hex: "#fbbf24", labelKey: "acc.amber" },
  { id: "silver", hex: "#cbd5e1", labelKey: "acc.silver" },
];

export const ACCENT_STORAGE_KEY = "kaona:flow:accent";

/** The accent saved by the user: a #rrggbb colour, or "" for the colour of the app. */
export function readAccentColor(): string {
  try {
    const v = localStorage.getItem(ACCENT_STORAGE_KEY) || "";
    return /^#[0-9a-f]{6}$/i.test(v) ? v : "";
  } catch {
    return "";
  }
}

/** Applies the accent on the page: it drives --kg-tint (and so --kg-tint-ink) and the kit accent. */
export function applyAccentColor(hex: string | undefined, root: HTMLElement = document.documentElement): void {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "");
  const props = ["--kg-tint", "--k-accent", "--k-accent-rgb"];
  if (!m) {
    props.forEach((p) => root.style.removeProperty(p));
    return;
  }
  root.style.setProperty("--kg-tint", hex as string);
  root.style.setProperty("--k-accent", hex as string);
  root.style.setProperty("--k-accent-rgb", `${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}`);
}

/** Saves the accent and applies it; another window of the app follows through the storage event. */
export function setAccentColor(hex: string): void {
  try {
    if (hex) localStorage.setItem(ACCENT_STORAGE_KEY, hex);
    else localStorage.removeItem(ACCENT_STORAGE_KEY);
  } catch {
    /* storage unavailable: the choice lasts until the window closes */
  }
  applyAccentColor(hex);
}

/** At start: applies the saved accent and follows a change made in another window. */
export function initAccentColor(): void {
  applyAccentColor(readAccentColor());
  window.addEventListener("storage", (e) => {
    if (e.key === ACCENT_STORAGE_KEY) applyAccentColor(readAccentColor());
  });
}
