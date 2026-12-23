import type {
  TerminalExportKind,
  TerminalFontZoom,
  TerminalPromptJump,
} from "../shared/terminal-contract";
import type { LocalImageActivation } from "../shared/local-image";
import type { TerminalFontInput } from "./terminal-font-stack";
import type { RendererContextBudget } from "./renderer-context-budget";
import type {
  OptionKeyMode,
  TerminalPadding,
} from "../shared/user-configuration";
export type { OptionKeyMode } from "../shared/user-configuration";
import type { TerminalTheme } from "../shared/terminal-theme";

// Current CSS-pixel cell metrics and space unavailable to the terminal grid
// (padding, borders, scrollbar, etc.). Unmeasurable/hidden/dead Surfaces return
// undefined; hosts must not infer cell size by dividing an outer box by a grid.
export interface TerminalSurfaceGeometry {
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly insetWidth: number;
  readonly insetHeight: number;
}

export interface TerminalSurface {
  geometry(): TerminalSurfaceGeometry | undefined;
  focus(): void;
  // Explicit terminal handoffs bypass an otherwise preserved search-field focus.
  focusInput?(): void;
  applyConfiguration(configuration: TerminalSurfaceConfiguration): void;
  applyTheme(theme: TerminalTheme): void;
  zoom(command: TerminalFontZoom): void;
  copy(): Promise<void>;
  paste(): Promise<void>;
  inject(text: string, options?: { readonly submit?: boolean }): Promise<void>;
  // Path-only: true requires a receipt for every chunk, not shell consumption.
  injectTracked?(text: string): Promise<boolean>;
  selectAll(): void;
  // Opens the in-memory scrollback search bar, or focuses it when open.
  find(): void;
  // Scrolls the view so the shell's previous or next prompt (OSC 133 marks)
  // is its top row; a prompt on the live screen returns to the bottom. Does
  // nothing when the shell prints no marks.
  jumpToPrompt?(direction: TerminalPromptJump): void;
  // Copies the output of the latest finished command that printed something,
  // without its prompt or command line, as the shell's OSC 133 marks bound
  // it. Leaves the clipboard alone when the shell prints no marks.
  copyLastCommandOutput?(): Promise<void>;
  // Reads selection or retained screen/history without changing interaction state.
  exportText(kind: TerminalExportKind): string;
  // The active screen's rows as text, one line per row, wherever the user
  // scrolled, without changing selection, scroll or cursor. undefined while
  // the Surface has no screen to read.
  readScreen?(): string | undefined;
  // Whether readScreen reads the alternate screen (a full-screen program's).
  // undefined while the Surface has no screen to read.
  isAlternateScreen?(): boolean | undefined;
  // Whether the program enabled bracketed paste (DECSET 2004), the mode a
  // paste is framed by. undefined while the Surface can't take input.
  isBracketedPasteEnabled?(): boolean | undefined;
  // The bytes this key would send now, for the terminal's current cursor and
  // Kitty keyboard modes, exactly as the user's own key press; nothing is
  // sent. undefined while the Surface can't take input.
  encodeKeyPress?(key: TerminalKeyPress): string | undefined;
  dispose(): void;
}

// A key as a DOM key event names it, without the event.
export interface TerminalKeyPress {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

export interface TerminalClipboard {
  writeText(text: string): Promise<void>;
  readText(): Promise<string>;
  confirmPaste(text: string): Promise<boolean>;
  // Local descriptor only: the pane host attaches popup/session identity.
  requestContextMenu(request: TerminalContextMenuDescriptor): void;
}

export type TerminalContextMenuDescriptor =
  | { readonly target: "terminal"; readonly hasSelection: boolean }
  | { readonly target: "field" };

export interface TerminalAppearance {
  readonly fontSize?: number;
  readonly lineHeight?: number;
  readonly ligatures?: boolean;
  readonly systemFont?: {
    readonly family: string;
    readonly available: boolean;
  };
}

// Application-owned text inside the Surface, in the window language.
export interface TerminalSurfaceLabels {
  readonly surfaceRegion: string;
  readonly searchRegion: string;
  readonly searchPlaceholder: string;
  readonly searchMatchAbove: string;
  readonly searchMatchBelow: string;
  readonly searchClose: string;
}

export interface TerminalSurfaceConfiguration {
  readonly labels?: TerminalSurfaceLabels;
  readonly contextMenuEnabled?: boolean;
  readonly scrollbackLines: number;
  readonly optionKeyMode: OptionKeyMode;
  readonly appearance: TerminalAppearance & {
    readonly fontSize: number;
    readonly lineHeight: number;
    readonly ligatures: boolean;
  };
  readonly padding: TerminalPadding;
  readonly theme: TerminalTheme;
}

export interface TerminalFontInputLease {
  readonly fonts: readonly TerminalFontInput[];
  // The requested fonts, when the Surface had to open before they loaded. It
  // swaps them in live, or reports onFontError and keeps what it opened with.
  readonly settled?: Promise<readonly TerminalFontInput[]>;
  release(): void;
}

// The host localizes the application-owned frame; technical cause detail stays
// diagnostic text. Keep identity after disposal so visible notices can relabel.
export type TerminalSurfaceFailure =
  | { readonly kind: "initialization"; readonly detail: string }
  | { readonly kind: "backend-loss" };

export interface TerminalSurfaceOptions {
  readonly labels?: TerminalSurfaceLabels;
  // Standalone Surfaces focus their initial pane by default. Window/tab owners
  // disable this implicit construction side effect and call focus() explicitly.
  readonly focus?: boolean;
  // A window host may paint one shared tint behind Surface, padding and chrome.
  // Otherwise the Surface paints its own opaque default background.
  readonly background?: "surface" | "host";
  readonly abortSignal?: AbortSignal;
  readonly acquireFontInputs?: (
    family: string | undefined,
    abortSignal?: AbortSignal,
  ) => Promise<TerminalFontInputLease>;
  // One per window: past it, hidden Surfaces give their WebGL context back and
  // create a new one when shown (#1202). Without it a Surface keeps its own.
  readonly rendererContexts?: RendererContextBudget;
  readonly scrollbackLines?: number;
  readonly optionKeyMode?: OptionKeyMode;
  readonly appearance?: TerminalAppearance;
  readonly padding?: TerminalPadding;
  readonly theme?: TerminalTheme;
  readonly clipboard?: TerminalClipboard;
  // Defaults to true. Only terminal content/padding, not the search query.
  readonly contextMenuEnabled?: boolean;
  // Retain host pane focus even when the terminal popup is disabled.
  readonly onContextMenu?: () => void;
  readonly onClipboardError?: () => void;
  // The Surface keeps running with the fonts it opened with.
  readonly onFontError?: (detail: string) => void;
  // The requested fonts are on screen, at mount or after a late swap.
  readonly onFontsLoaded?: () => void;
  // Core host only: final encoded genuine-key bytes, never parser/pointer input.
  // Returning true owns delivery, including a later revocation refusal.
  readonly routeKeyInput?: (text: string) => boolean;
  // Synchronous admission before native reads, raw DOM filtering or injection.
  readonly onSemanticInput?: () => void;
  readonly onTitleRequest?: (request: string) => void;
  readonly onBell?: () => void;
  // OSC 9;4: true while the program reports progress, false when it clears.
  readonly onProgress?: (active: boolean) => void;
  // OSC 9 / OSC 777 notify, already bounded and sanitized as plain text.
  readonly onDesktopNotification?: (
    notification: import("../shared/terminal-attention").TerminalNotification,
  ) => void;
  readonly linkHoverAvailability?: {
    isEnabled(): boolean;
    subscribe(listener: () => void): () => void;
  };
  readonly onExternalLink?: (url: string) => void;
  readonly onLocalImageActivation?: (source: LocalImageActivation) => void;
  readonly onFatalError?: (failure: TerminalSurfaceFailure) => void;
  // The CSS box the container will fill once laid out. A Surface mounted
  // without a layout box (a background tab) sizes its first grid from it.
  readonly estimatedBox?: () =>
    { readonly width: number; readonly height: number } | undefined;
}

export { mountResttyTerminalSurface as mountTerminalSurface } from "./restty-terminal-surface";
