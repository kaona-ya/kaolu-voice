import React, { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { AccentChoice, Part, WheelItem, WindowStyle } from "../../../../vendor/kaolu-ui/1.0.2/kaolu-ui";
import { UI_LANGUAGES } from "../i18n/languages";
import { KaonaToggleCheckbox } from "./KaonaMotionKit";
import { LanguageFlag } from "./LanguageFlag";

/**
 * React around the shared kit (vendor/kaolu-ui): each part is created once in its host and keeps its
 * own DOM; later changes go through its set/update functions. React renders no child in the hosts.
 */
const kit = () => window.KaoluUI;

/** Always the last function given, without creating the part again. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/** Creates a kit part in the host and again only when `key` changes; the part is given back to update it. */
function useKitPart<P extends Part, H extends HTMLElement>(create: (host: H) => P, key: string) {
  const host = useRef<H>(null);
  const part = useRef<P | null>(null);
  const make = useLatest(create);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const made = make.current(el);
    part.current = made;
    return () => {
      made.destroy();
      part.current = null;
      el.replaceChildren();
    };
  }, [key, make]);
  return { host, part };
}

interface WheelProps {
  items: WheelItem[];
  value: string;
  label: string;
  /** Smaller once open, for a toolbar. */
  compact?: boolean;
  /** Called while the wheel turns, and with the first value again on Escape. */
  onTick?: (id: string) => void;
  onChange: (id: string) => void;
  /** Drawn once, hidden: item id -> picture to clone in the wheel. */
  art?: ReactNode;
}

/** Compact wheel: one line at rest, five lines around the chosen one while it is open. */
export function KuWheel({ items, value, label, compact, onTick, onChange, art }: WheelProps) {
  const pictures = useRef<HTMLSpanElement>(null);
  const calls = useLatest({ onTick, onChange });
  const withArt = (list: WheelItem[]) =>
    list.map((it) => {
      const drawn = pictures.current?.querySelector(`[data-art="${it.id}"]`)?.firstElementChild;
      return drawn ? { ...it, art: drawn.cloneNode(true) } : it;
    });
  const { host, part } = useKitPart<ReturnType<typeof window.KaoluUI.wheel>, HTMLSpanElement>(
    (el) =>
      kit().wheel(el, {
        items: withArt(items),
        value,
        label,
        bounds: el.closest(".kaona__content"),
        compact,
        onTick: (id) => calls.current.onTick?.(id),
        onChange: (id) => calls.current.onChange(id),
      }),
    ""
  );
  const itemsKey = JSON.stringify(items);
  useEffect(() => {
    const wheel = part.current;
    if (!wheel) return;
    wheel.label(label);
    if (!wheel.isOpen) wheel.update(withArt(JSON.parse(itemsKey) as WheelItem[]), value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, label, value]);
  return (
    <>
      <span ref={pictures} hidden>
        {art}
      </span>
      <span ref={host} className="ku-wheel-slot" />
    </>
  );
}

/** The flags of the language wheel. */
export function FlagArt() {
  return (
    <>
      {UI_LANGUAGES.map((l) => (
        <span key={l.code} data-art={l.code}>
          <LanguageFlag code={l.code} className="ku-flag" />
        </span>
      ))}
    </>
  );
}

interface WindowStyleProps {
  value: string | undefined;
  label: string;
  labels: Record<WindowStyle, [name: string, note: string]>;
  onChange: (id: WindowStyle) => void;
}

export function KuWindowStyle({ value, label, labels, onChange }: WindowStyleProps) {
  const change = useLatest(onChange);
  const { host, part } = useKitPart<ReturnType<typeof window.KaoluUI.windowStyle>, HTMLDivElement>(
    (el) => kit().windowStyle(el, { value, label, labels, onChange: (id) => change.current(id) }),
    JSON.stringify([label, labels])
  );
  useEffect(() => part.current?.set(value), [value, part]);
  return <div ref={host} />;
}

interface AccentsProps {
  value: string;
  label: string;
  choices: AccentChoice[];
  names: Record<string, string>;
  onInput: (hex: string) => void;
  onChange: (hex: string) => void;
}

export function KuAccents({ value, label, choices, names, onInput, onChange }: AccentsProps) {
  const calls = useLatest({ onInput, onChange });
  const { host, part } = useKitPart<ReturnType<typeof window.KaoluUI.accents>, HTMLDivElement>(
    (el) =>
      kit().accents(el, {
        value,
        label,
        choices,
        names,
        onInput: (hex) => calls.current.onInput(hex),
        onChange: (hex) => calls.current.onChange(hex),
      }),
    JSON.stringify([label, names])
  );
  useEffect(() => part.current?.set(value), [value, part]);
  return <div ref={host} />;
}

interface CodeProps {
  label: string;
  texts: { wait: string; ok: string; wrong: string };
  verify: (code: string) => Promise<{ ok: boolean; message?: string }>;
  onDone: () => void;
}

/** Code of the account in circles: one real field over them, checked as soon as it is complete. */
export function KuCode({ label, texts, verify, onDone }: CodeProps) {
  const [message, setMessage] = useState<{ text: string; bad: boolean }>({ text: "", bad: false });
  const calls = useLatest({ verify, onDone });
  const { host } = useKitPart<ReturnType<typeof window.KaoluUI.code>, HTMLDivElement>(
    (el) =>
      kit().code(el, {
        length: 6,
        label,
        texts,
        autofocus: true,
        verify: (code) => calls.current.verify(code),
        onMessage: (text, bad) => setMessage({ text, bad }),
        onDone: () => calls.current.onDone(),
      }),
    JSON.stringify([label, texts])
  );
  return (
    <div className="ku-code-box">
      <div ref={host} />
      <p className={`ku-code-say${message.bad ? " is-bad" : ""}`} role="status">
        {message.bad ? message.text : ""}
      </p>
    </div>
  );
}

// ── Settings: section title, card, line, folded lines ──

export function SetTitle({ icon: Icon, children }: { icon: React.ComponentType<{ size?: number }>; children: ReactNode }) {
  return (
    <h2 className="ku-set__title">
      <Icon size={15} />
      <span>{children}</span>
    </h2>
  );
}

interface RowProps {
  title: ReactNode;
  note?: ReactNode;
  children?: ReactNode;
  /** The control goes below the text, on the whole width. */
  stack?: boolean;
  /** The control stays beside the text in a narrow window. */
  keep?: boolean;
  id?: string;
  /** Id of the control: a click on the text works like a click on it. */
  labelFor?: string;
}

export function SetRow({ title, note, children, stack, keep, id, labelFor }: RowProps) {
  const Text = labelFor ? "label" : "div";
  return (
    <div className={`ku-set__row${stack ? " ku-set__row--stack" : ""}${keep ? " ku-set__row--keep" : ""}`} data-setting={id}>
      <Text className="ku-set__text" htmlFor={labelFor}>
        <b>{title}</b>
        {note && <small>{note}</small>}
      </Text>
      {children !== undefined && children !== null && <div className="ku-set__end">{children}</div>}
    </div>
  );
}

interface SwitchProps {
  id: string;
  title: string;
  note?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  testId?: string;
  children?: ReactNode;
}

/** A line with a switch, and what goes before the switch when there is something to choose. */
export function SetSwitch({ id, title, note, checked, disabled, onChange, testId, children }: SwitchProps) {
  return (
    <SetRow id={id} title={title} note={note} labelFor={`set-${id}`} keep>
      {children}
      <KaonaToggleCheckbox
        id={`set-${id}`}
        aria-label={title}
        data-testid={testId}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </SetRow>
  );
}

/** Rare settings on one line. The content exists only while it is unfolded: what it loads waits for that. */
export function SetFold({ title, note, children, id }: { title: ReactNode; note?: ReactNode; children: ReactNode; id?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="ku-fold" data-setting={id} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span className="ku-set__text">
          <b>{title}</b>
          {note && <small>{note}</small>}
        </span>
      </summary>
      {open && <div className="ku-fold__in">{children}</div>}
    </details>
  );
}
