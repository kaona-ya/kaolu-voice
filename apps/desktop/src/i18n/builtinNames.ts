import type { TranslationKey } from "./translations";

type Translate = (key: TranslationKey) => string;

/** Built-in styles, by the id the engine gives them. */
const BUILTIN_STYLES = ["code", "chat", "email", "creative", "default"];

/** Names the engine sends for its built-in styles (it sends the name only, with the pill's state). */
const STYLE_ID_BY_NAME: Record<string, string> = {
  "Code & AI Agents": "code",
  "Discord & Messagerie": "chat",
  "Mail & Rédaction Pro": "email",
  "MAO & Montage Vidéo": "creative",
  "Universel (Par défaut)": "default",
  Universel: "default",
};

/** A style's name: translated for a built-in one, as written by its author otherwise. */
export function styleName(style: { id: string; name: string }, t: Translate): string {
  return BUILTIN_STYLES.includes(style.id) ? t(`sty.n.${style.id}` as TranslationKey) : style.name;
}

export function styleDescription(style: { id: string; description?: string }, t: Translate): string {
  return BUILTIN_STYLES.includes(style.id) ? t(`sty.d.${style.id}` as TranslationKey) : style.description || "";
}

/** The style shown in the pill, where only its name is known. */
export function styleLabel(name: string, t: Translate): string {
  const id = STYLE_ID_BY_NAME[name];
  return id ? t(`sty.n.${id}` as TranslationKey) : name;
}

/** A built-in voice command's name, by its id. An id the app does not know keeps the engine's name. */
export function voiceCommandName(cmd: { id: string; title?: string; label?: string }, t: Translate): string {
  const key = `vc.t.${cmd.id}`;
  const name = t(key as TranslationKey);
  return name === key ? cmd.title || cmd.label || cmd.id : name;
}

/** The application in front, as the engine names it; the desktop itself when there is none. */
export function appLabel(name: string | undefined, t: Translate): string {
  return !name || /^Bureau (Windows|macOS|Ubuntu)$/.test(name) ? t("pill.desktop") : name;
}
