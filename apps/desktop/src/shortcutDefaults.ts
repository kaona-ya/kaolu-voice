import { IS_MAC } from "./platform";

// Shortcut defaults: hold Ctrl+Win to dictate, Ctrl+Win+Space for hands-free (Fn and Fn+Space on
// macOS); every other action starts without a shortcut. Same values as engine/storage/db.py.
export const SHORTCUT_DEFAULTS: Record<string, string> = {
  shortcut_ptt: "Ctrl+Win",
  shortcut_ptt_alt: "",
  shortcut_handsfree: "Ctrl+Win+Space",
  shortcut_command: "",
  shortcut_selection_rewrite: "",
  shortcut_quick_rephrase: "",
  shortcut_quick_rephrase_prev: "",
  shortcut_vision_aware: "",
  shortcut_context_basket: "",
  shortcut_conference_bookmark: "",
  shortcut_paste_last: "",
  shortcut_dismiss: "Shift+Escape",
};
export const SHORTCUT_DEFAULTS_MAC: Record<string, string> = {
  shortcut_ptt: "Fn",
  shortcut_handsfree: "Fn+Space",
};

/** The combination an action has before the user changes it; empty when it has none. */
export const shortcutDefault = (key: string): string =>
  (IS_MAC && SHORTCUT_DEFAULTS_MAC[key]) || SHORTCUT_DEFAULTS[key] || "";
