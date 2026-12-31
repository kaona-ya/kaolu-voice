import React from "react";

const MAC_SYMBOLS = /([⌘⌥⌃⇧])/;

/** "Ctrl+Shift+S" or "⌘K" cut into its keys, with the French name of Shift on a French page. */
export function shortcutParts(value: string): string[] {
  const french = typeof document !== "undefined" && document.documentElement.lang.toLowerCase().startsWith("fr");
  return (value.includes("+") ? value.split(/\s*\+\s*/) : value.split(MAC_SYMBOLS))
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (french && p === "Shift" ? "Maj" : p));
}

/** A shortcut shown as one small key per part ("Ctrl", "Shift", "S"). */
export const ShortcutKeys: React.FC<{ value: string; className?: string; none?: string }> = ({ value, className, none }) => {
  if (!value.trim() && none) return <span className="k-keys-none">{none}</span>;
  const parts = shortcutParts(value);
  return (
    <kbd className={`k-keys ${className || ""}`.trim()}>
      {parts.map((part, i) => (
        <span key={i} className="k-key">
          {part}
        </span>
      ))}
    </kbd>
  );
};

export default ShortcutKeys;
