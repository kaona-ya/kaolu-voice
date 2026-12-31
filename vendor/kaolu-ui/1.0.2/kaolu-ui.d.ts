/** Types of Kaolu UI 1.0.2 (window.KaoluUI). */
export type WindowStyle = "sheet" | "full" | "concentric";
export interface Part { destroy(): void }
export interface WheelItem { id: string; name: string; note?: string; alt?: string; art?: string | Node }
export interface AccentChoice { id: string; hex: string }
export interface GuideRow { label: string; keys?: string[] | null }

export interface KaoluUIApi {
  readonly version: "1.0.2";
  reducedMotion: () => boolean;

  WINDOW_STYLES: WindowStyle[];
  DEFAULT_WINDOW_STYLE: WindowStyle;
  setWindowStyle(id: string | undefined, root?: HTMLElement): WindowStyle;
  windowStyle(host: HTMLElement, options: {
    value?: string;
    label: string;
    labels: Record<WindowStyle, [name: string, note: string]>;
    onChange(id: WindowStyle): void;
  }): Part & { set(id: string | undefined): void };

  KAOLU_ACCENT: string;
  ACCENTS: AccentChoice[];
  accents(host: HTMLElement, options: {
    value?: string;
    label: string;
    choices?: AccentChoice[];
    names: Record<string, string>;
    onInput?(hex: string): void;
    onChange(hex: string): void;
  }): Part & { set(hex: string | undefined): void };

  themeChip(background: string, accent: string): string;
  wheel(host: HTMLElement, options: {
    items: WheelItem[];
    value: string;
    label: string;
    bounds?: Element | null;
    /** Lower rows and no dial marks, for a wheel in a toolbar. */
    compact?: boolean;
    sound?: () => boolean;
    onTick?(id: string): void;
    onChange?(id: string): void;
  }): Part & {
    readonly value: string;
    readonly isOpen: boolean;
    set(id: string): void;
    update(items: WheelItem[], value?: string): void;
    label(text: string): void;
    close(): void;
  };

  sidebar(side: HTMLElement, options: {
    edge: HTMLElement;
    width?: number;
    min?: number;
    max?: number;
    foldAt?: number;
    shortcut?: boolean;
    apply?: boolean;
    keys?: { width?: string; rail?: string };
    onChange?(state: { width: number; rail: boolean; dragging: boolean }): void;
  }): Part & { toggle(): void; set(next: { width?: number; rail?: boolean }): void; readonly state: { width: number; rail: boolean } };
  slide(nav: HTMLElement): Part & { place(): void };
  foot(foot: HTMLElement, options: { name: string; ask: string; ms?: number; onQuit(): void }): Part & {
    calm(): void;
    texts(next: { name: string; ask: string }): void;
  };

  tips: (() => Part) & { refresh(target: Element): void; hide(): void };
  guide(anchor: HTMLElement, options: {
    title: string;
    rows: GuideRow[];
    none?: string;
    tutorial?: { label: string; onClick(): void };
    edit?: { label: string; onClick(): void };
    onClose?(): void;
  }): Part & { close(back?: boolean): void };
  guideKey(open: () => void): () => void;

  code(host: HTMLElement, options: {
    length?: 6 | 8;
    label: string;
    texts: { wait: string; ok: string; wrong: string };
    autofocus?: boolean;
    verify(code: string): Promise<boolean | { ok: boolean; message?: string }>;
    onMessage?(text: string, isError: boolean): void;
    onDone?(code: string): void;
  }): Part & { field: HTMLInputElement; fill(code: string): void; clear(): void; focus(): void };
}

declare global {
  interface Window { KaoluUI: KaoluUIApi }
}
