import { useEffect, useRef } from "react";

type Layer = { close: () => void };

const layers: Layer[] = [];

/** Escape closes the layer opened last, and only that one. A field or a menu that uses the key itself keeps it. */
function onKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat) return;
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
  const top = layers[layers.length - 1];
  if (!top) return;
  event.preventDefault();
  top.close();
}

/** Adds a layer on top; the returned function takes it away. */
export function pushEscapeLayer(close: () => void): () => void {
  const layer: Layer = { close };
  if (layers.length === 0) window.addEventListener("keydown", onKeyDown);
  layers.push(layer);
  return () => {
    const at = layers.indexOf(layer);
    if (at < 0) return;
    layers.splice(at, 1);
    if (layers.length === 0) window.removeEventListener("keydown", onKeyDown);
  };
}

/** While `open`, Escape calls `close`. When the layer goes, the focus returns to where it was. */
export function useEscapeLayer(open: boolean, close: () => void): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement;
    const release = pushEscapeLayer(() => closeRef.current());
    return () => {
      release();
      const lost = !document.activeElement || document.activeElement === document.body;
      if (lost && before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [open]);
}
