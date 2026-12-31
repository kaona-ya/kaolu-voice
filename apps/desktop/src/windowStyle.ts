import type { WindowStyle } from "../../../vendor/kaolu-ui/1.0.2/kaolu-ui";

const KEY = "kaona_window_style";

/** Window style saved on this computer; an unknown one gives the usual one. */
export function readWindowStyle(): WindowStyle {
  let saved: string | undefined;
  try {
    saved = localStorage.getItem(KEY) || undefined;
  } catch {
    /* storage unavailable: the usual style */
  }
  return window.KaoluUI.WINDOW_STYLES.find((id) => id === saved) || window.KaoluUI.DEFAULT_WINDOW_STYLE;
}

/** Applies a window style and keeps it. */
export function saveWindowStyle(id: WindowStyle): WindowStyle {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* the style lasts until the window closes */
  }
  return window.KaoluUI.setWindowStyle(id);
}
