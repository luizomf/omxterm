/* eslint-disable max-lines -- Keep the Surface's runtime wiring and the methods it returns in one mount scope. */
import { surfaceTransport } from "./surface-transport";
import {
  PatchedRestty,
  type PatchedResttyPane,
  type PatchedResttyTerminalConfig,
} from "./restty-runtime-contract";
import { createSurfaceGeometry } from "./surface-geometry";
import type {
  ReleasedRendererContext,
  RendererContextLease,
} from "./renderer-context-budget";
import type { TerminalSize } from "../shared/terminal-contract";
import {
  createSemanticInputDelivery,
  type SemanticInputDelivery,
} from "./semantic-input-delivery";
import {
  DEFAULT_SCROLLBACK_LINES,
  DEFAULT_TERMINAL_FONT_LIGATURES,
  DEFAULT_TERMINAL_FONT_SIZE,
  DEFAULT_TERMINAL_LINE_HEIGHT,
  DEFAULT_TERMINAL_PADDING,
  MAX_SCROLLBACK_LINES,
  MAX_TERMINAL_LINE_HEIGHT,
  MAX_TERMINAL_PADDING,
  MIN_TERMINAL_LINE_HEIGHT,
  MIN_TERMINAL_PADDING,
  type OptionKeyMode,
  type TerminalPadding,
} from "../shared/user-configuration";
import {
  DEFAULT_TERMINAL_THEME,
  isTerminalTheme,
  type TerminalTheme,
} from "../shared/terminal-theme";
import type { TerminalSessionAdapter } from "./terminal-session-adapter";
import {
  installResttyVisibleLinks,
  requestVisibleLink,
  type ResttyVisibleLinkController,
} from "./restty-visible-links";
import {
  resttyClipboardActions,
  createResttyContextMenu,
  resttyHostServices,
} from "./restty-host-services";
import { toGhosttyTheme, toResttySearchUiStyle } from "./restty-theme";
import {
  applySearchTheme,
  focusedSearchField,
  focusSurfacePreservingSearch,
  focusSurfaceInput,
  clearSearchOnClose,
  retainSearchEscapeGesture,
  withSearchFieldClipboard,
} from "./restty-search-field";
import type {
  TerminalFontInputLease,
  TerminalSurface,
  TerminalSurfaceConfiguration,
  TerminalSurfaceFailure,
  TerminalSurfaceLabels,
  TerminalSurfaceOptions,
} from "./terminal-surface";
import {
  DEFAULT_TERMINAL_FONT_FAMILY,
  terminalFontInputs,
  type TerminalFontInput,
} from "./terminal-font-stack";
const RESTTY_SCROLLBACK_MAX_BYTES = 10_000_000;
type Labels = TerminalSurfaceLabels;

function resttyTerminalConfig(
  fonts: readonly TerminalFontInput[],
  [fontSize, lineHeight, ligatures]: readonly [number, number, boolean],
  scrollbackLines: number,
  optionKeyMode: OptionKeyMode | undefined,
  theme: TerminalTheme,
): PatchedResttyTerminalConfig {
  return {
    renderer: "webgl2",
    fontSize,
    lineHeight,
    ligatures,
    maxScrollbackBytes: RESTTY_SCROLLBACK_MAX_BYTES,
    scrollbackLines,
    optionKeyMode: optionKeyMode ?? "none",
    fonts: [...fonts],
    theme: toGhosttyTheme(theme),
    showResizeOverlay: false,
  };
}

function resttyDelivery(
  adapter: TerminalSessionAdapter,
  options: TerminalSurfaceOptions,
  isLive: () => boolean,
  isBracketedPasteEnabled: () => boolean,
  revealInput: () => void,
): SemanticInputDelivery {
  return createSemanticInputDelivery({
    isLive,
    isBracketedPasteEnabled,
    ...(options.clipboard
      ? { confirmPaste: options.clipboard.confirmPaste }
      : {}),
    write: (chunk) => {
      revealInput();
      adapter.write(chunk);
    },
    ...(adapter.writeTracked
      ? {
          writeTracked: (chunk: string) => {
            revealInput();
            return adapter.writeTracked!(chunk);
          },
        }
      : {}),
    // Keep large semantic pastes complete through asynchronous IPC and native
    // PTY queues without turning ordinary key input into scheduled work.
    chunkBytes: 512,
    pauseBetweenChunks: () =>
      new Promise((resolve) => globalThis.setTimeout(resolve, 10)),
    ...(options.onClipboardError
      ? { onFailure: options.onClipboardError }
      : {}),
  });
}

function releaseResttyResources(releases: ReadonlyArray<() => void>): void {
  const failures: unknown[] = [];
  for (const release of releases) {
    try {
      release();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1)
    throw new AggregateError(failures, "Terminal Surface cleanup failed");
}

// Hosts place quiet overlays (State Marks) against the first text row.
function paintFontMetrics(
  container: HTMLElement,
  fontSize: number,
  lineHeight: number,
) {
  container.style.setProperty("--terminal-font-size", `${fontSize}px`);
  container.style.setProperty("--terminal-line-height", `${lineHeight}`);
}

// eslint-disable-next-line max-lines-per-function -- Every Surface method closes over the one mounted pane's lifecycle state.
export async function mountResttyTerminalSurface(
  container: HTMLElement,
  adapter: TerminalSessionAdapter,
  options: TerminalSurfaceOptions = {},
): Promise<TerminalSurface> {
  let disposed = false;
  let ended = false;
  const isCancelled = () => options.abortSignal?.aborted === true;
  const isInactive = () => disposed || isCancelled();
  let ready = false;
  // The first grid came from the host's estimate, not a placeholder canvas.
  let estimated = false;
  let settledSize: TerminalSize | undefined;
  let removeRuntimeListener: (() => void) | undefined;
  let showRefit: ReturnType<typeof refitWhenShown>;
  let visibleLinkController: ResttyVisibleLinkController | undefined;
  let restty: PatchedRestty | undefined;
  let fontLease: TerminalFontInputLease | undefined;
  let pane: PatchedResttyPane | undefined;
  // The canvas drawing now; none while the context is released (#1202).
  let canvas: HTMLCanvasElement | undefined;
  let released = false;
  let lease: RendererContextLease | undefined;
  let baselineFontSize = resolveFontSize(options.appearance?.fontSize);
  let currentFontSize = baselineFontSize;
  const initialLineHeight = resolveLineHeight(options.appearance?.lineHeight);
  const initialLigatures =
    options.appearance?.ligatures ?? DEFAULT_TERMINAL_FONT_LIGATURES;
  let terminalTheme = resolveTheme(options.theme);
  let padding = resolvePadding(options.padding);
  const scrollbackLines = validateScrollbackLines(options.scrollbackLines);
  const initialFamily = options.appearance?.systemFont?.family;
  const live = () => (disposed ? undefined : pane?.runtime.interaction);
  const contextMenu = createResttyContextMenu(container, options, live);
  const releaseSearchEscape = retainSearchEscapeGesture(container);
  const releaseSearchClear = clearSearchOnClose(container, () =>
    pane?.clearSearch(),
  );
  const revealInput = () => {
    visibleLinkController?.invalidate();
    pane?.runtime.interaction.scrollToBottom();
  };
  const delivery = resttyDelivery(
    adapter,
    options,
    () => !isInactive() && !ended && ready,
    () => pane?.runtime.terminal.isBracketedPasteEnabled() ?? false,
    revealInput,
  );

  const applyContainerAppearance = () => {
    paintContainer(container, padding, terminalTheme, options.background);
    paintFontMetrics(container, currentFontSize, initialLineHeight);
  };
  const applyRuntimeTheme = (theme: TerminalTheme, labels?: Labels) => {
    pane?.runtime.terminal.applyTheme(toGhosttyTheme(theme), "OMXTerm");
    applySearchTheme(restty, container, theme, labels);
  };
  const isSurfaceVisible = () =>
    !isInactive() && !container.hidden && container.isConnected;
  const applyRuntimeSize = (fontSize: number) => {
    currentFontSize = fontSize;
    paintFontMetrics(container, fontSize, initialLineHeight);
    pane?.runtime.terminal.setFontSize(fontSize);
  };
  const shown = () => container.getBoundingClientRect().width > 0;
  const onContextLost = (event: Event) => {
    event.preventDefault();
    // A released canvas reports its own, deliberate loss later.
    if (event.target === canvas) fail({ kind: "backend-loss" });
  };
  const attachCanvas = (current: PatchedResttyPane) => {
    const next = current.container.querySelector("canvas");
    if (!next) throw new Error("Restty did not create its rendering canvas");
    canvas = next;
    next.addEventListener("webglcontextlost", onContextLost, { once: true });
    if (options.onExternalLink || options.onLocalImageActivation)
      visibleLinkController = installResttyVisibleLinks(
        next,
        current.runtime.interaction,
        (url) => requestVisibleLink(url, options),
        navigator.platform,
        options.linkHoverAvailability,
      );
  };
  // Only a hidden, drawing Surface gives its context up; the core keeps every
  // cell, and showing it draws again on another canvas.
  const releaseContext = () => {
    if (!canvas || isInactive()) return null;
    let context: ReleasedRendererContext | null | undefined;
    try {
      context = pane?.runtime.render.release();
    } catch {
      // A half-swapped renderer can't draw again: end only this Surface.
      fail({ kind: "backend-loss" });
      return null;
    }
    if (!context) return null;
    // The canvas may move to another Surface, which then answers for it.
    canvas.removeEventListener("webglcontextlost", onContextLost);
    canvas = undefined;
    released = true;
    showRefit?.rearm();
    visibleLinkController?.dispose();
    visibleLinkController = undefined;
    return context;
  };
  const restoreContext = (current: PatchedResttyPane) => {
    const handed = lease?.take();
    let restored = false;
    try {
      restored = current.runtime.render.restore(handed);
    } catch {
      // Half-swapped, as above.
    }
    if (!restored) {
      handed?.free();
      fail({ kind: "backend-loss" });
      return false;
    }
    released = false;
    attachCanvas(current);
    return true;
  };
  const refit = () => {
    const current = pane;
    if (!current || disposed) return;
    const restoring = released && shown();
    if (restoring && !restoreContext(current)) return;
    if (!restoring && !released && shown()) lease?.use();
    visibleLinkController?.invalidate();
    current.runtime.interaction.updateSize(true);
    // The canvas is blank: draw it before this frame is presented.
    if (restoring) current.runtime.render.refresh();
  };
  const adoptSettledFonts = async (
    { runtime: { terminal } }: PatchedResttyPane,
    { fonts: opened, settled }: TerminalFontInputLease,
  ) => {
    if (!settled) {
      options.onFontsLoaded?.();
      return;
    }
    let swapping = false;
    try {
      const fonts = await settled;
      if (isInactive()) return;
      swapping = true;
      await terminal.setFonts([...fonts]);
      container.dataset.resttyFont =
        initialFamily ?? DEFAULT_TERMINAL_FONT_FAMILY;
      options.onFontsLoaded?.();
    } catch (cause) {
      if (isInactive()) return;
      options.onFontError?.(errorDetail(cause));
      if (!swapping) return;
      // Restty dropped the old faces first: put back the ones that worked.
      await terminal.setFonts([...opened]);
    }
    refit();
  };
  const geometry = createSurfaceGeometry(container, isSurfaceVisible, refit);
  const applyConfiguration = (configuration: TerminalSurfaceConfiguration) => {
    const nextBaseline = resolveFontSize(configuration.appearance.fontSize);
    resolveLineHeight(configuration.appearance.lineHeight);
    const nextLigatures = configuration.appearance.ligatures;
    const nextPadding = resolvePadding(configuration.padding);
    const nextTheme = resolveTheme(configuration.theme);
    const nextScrollbackLines = validateScrollbackLines(
      configuration.scrollbackLines,
    );
    if (disposed || !pane) return;

    const zoomDelta = currentFontSize - baselineFontSize;
    baselineFontSize = nextBaseline;
    padding = nextPadding;
    contextMenu.setEnabled(configuration.contextMenuEnabled);
    terminalTheme = nextTheme;
    applyContainerAppearance();
    applyRuntimeTheme(terminalTheme, configuration.labels);
    applyRuntimeSize(Math.max(1, baselineFontSize + zoomDelta));
    pane.runtime.terminal.setLigatures(nextLigatures);
    pane.runtime.terminal.setOptionKeyMode(configuration.optionKeyMode);
    pane.runtime.terminal.setScrollbackLines(nextScrollbackLines);
    refit();
  };

  const dispose = (reason?: "rendering-failure") => {
    if (disposed) return;
    disposed = true;
    releaseResttyResources([
      () => delivery.dispose(),
      () => container.removeEventListener("contextmenu", contextMenu.handle),
      () => removeRuntimeListener?.(),
      () => showRefit?.dispose(),
      releaseSearchEscape,
      releaseSearchClear,
      () => visibleLinkController?.dispose(),
      () => lease?.dispose(),
      () => adapter.close(reason),
      () => restty?.destroy(),
      () => fontLease?.release(),
    ]);
    fontLease = undefined;
    removeRuntimeListener = undefined;
    visibleLinkController = undefined;
  };
  const fail = (failure: TerminalSurfaceFailure) => {
    if (isInactive()) return;
    try {
      options.onFatalError?.(failure);
    } finally {
      dispose("rendering-failure");
    }
  };

  const { transport, output, start } = surfaceTransport(
    adapter,
    () => !isInactive() && !ended,
    () => ready,
    (size, meta) => {
      geometry.record(meta);
      settledSize = size;
    },
    () => estimated || container.getBoundingClientRect().width > 0,
  );

  try {
    if (isInactive()) return createDisposedSurface();
    fontLease = await acquireSurfaceFonts(options, initialFamily);
    if (isInactive()) return createDisposedSurface();
    container.classList.add("restty-terminal-surface");
    applyContainerAppearance();
    const terminal = resttyTerminalConfig(
      fontLease.fonts,
      [baselineFontSize, initialLineHeight, initialLigatures],
      scrollbackLines,
      options.optionKeyMode,
      terminalTheme,
    );
    restty = new PatchedRestty({
      root: container,
      surface: resttySurfaceConfig(terminalTheme, options.focus),
      terminal: { ...terminal, isSurfaceVisible },
      services: resttyHostServices(
        transport,
        delivery,
        options,
        revealInput,
        () => !ended && !isInactive(),
      ),
    });
    pane = restty.getActivePane() ?? undefined;
    if (!pane) throw new Error("Restty did not create its terminal pane");
    estimated = presizeHiddenCanvas(
      container,
      pane.container.querySelector("canvas"),
      options.estimatedBox,
    );
    applySearchTheme(restty, container, terminalTheme, options.labels);

    removeRuntimeListener = pane.runtime.events.subscribe((event) => {
      if (isInactive()) return;
      if (event.type === "term-size") {
        visibleLinkController?.invalidate();
        settledSize = { cols: event.cols, rows: event.rows };
      } else if (!ended && event.type === "title")
        options.onTitleRequest?.(event.title);
      else if (!ended && event.type === "bell") options.onBell?.();
    });
    // Hidden Surfaces past the budget release before this context exists.
    lease = options.rendererContexts?.acquire({
      shown,
      release: releaseContext,
    });
    await pane.runtime.lifecycle.init();
    if (isInactive()) return createDisposedSurface();
    if (
      pane.runtime.lifecycle.state() !== "ready" ||
      pane.runtime.render.getBackend() !== "webgl2"
    )
      throw new Error(
        "Restty did not initialize an available rendering backend",
      );

    pane.runtime.io.connectPty();
    attachCanvas(pane);
    showRefit = refitWhenShown(container, refit);
    container.dataset.resttyBackend = "webgl2";
    container.dataset.resttyFont =
      (fontLease.settled ? undefined : initialFamily) ??
      DEFAULT_TERMINAL_FONT_FAMILY;
    container.addEventListener("contextmenu", contextMenu.handle);
    // Ready now: Surfaces that were still starting may release.
    lease?.use();

    // Allow parser replies before startup output can replay synchronously.
    ready = true;
    void adoptSettledFonts(pane, fontLease).catch((cause: unknown) =>
      fail({ kind: "initialization", detail: errorDetail(cause) }),
    );
    await start({
      onOutput(data) {
        if (!isInactive() && !ended) {
          visibleLinkController?.invalidate();
          output(data);
          // Hidden ingestion still retires renderer copies, including pending
          // image decodes, even when the document's RAF is throttled.
          if (!isSurfaceVisible()) pane?.runtime.render.refresh();
        }
      },
      onExit: (exit) => {
        ended = true;
        delivery.dispose();
        if (!exit.retained) dispose();
        // Keep Restty and font resources for local selection/search/refit.
        // No disconnect callback: Restty may clear its display on disconnect.
      },
    });
    if (isInactive()) return createDisposedSurface();
    if (settledSize) transport.resize(settledSize.cols, settledSize.rows);
    pane.runtime.render.refresh();

    return {
      geometry: geometry.measure,
      focus: () => {
        if (!disposed) focusSurfacePreservingSearch(restty, container, refit);
      },
      focusInput: () => {
        if (!disposed) focusSurfaceInput(restty, refit);
      },
      applyConfiguration,
      applyTheme(theme) {
        terminalTheme = resolveTheme(theme);
        if (disposed) return;
        applyContainerAppearance();
        applyRuntimeTheme(terminalTheme);
      },
      zoom(command) {
        if (disposed) return;
        const nextSize =
          command === "reset"
            ? baselineFontSize
            : command === "in"
              ? currentFontSize + 1
              : Math.max(1, currentFontSize - 1);
        if (nextSize === currentFontSize) return;
        applyRuntimeSize(nextSize);
        refit();
      },
      ...withSearchFieldClipboard(
        resttyClipboardActions(delivery, options, live),
        () => (disposed ? undefined : focusedSearchField(restty, container)),
        options,
      ),
      find: () => openSearch(disposed ? undefined : restty),
      jumpToPrompt: (direction) => {
        const interaction = live();
        if (!interaction) return;
        visibleLinkController?.invalidate();
        interaction.scrollToPrompt(direction === "previous" ? -1 : 1);
      },
      encodeKeyPress: (key) =>
        isInactive() || ended || !ready
          ? undefined
          : pane?.runtime.terminal.encodeKeyPress(key),
      isAlternateScreen: () =>
        disposed || !ready ? undefined : pane?.runtime.terminal.isAltScreen(),
      isBracketedPasteEnabled: () =>
        isInactive() || ended || !ready
          ? undefined
          : pane?.runtime.terminal.isBracketedPasteEnabled(),
      dispose,
    };
  } catch (cause) {
    // A removed owner may reject at any pending boundary. It is cancellation,
    // not evidence of a broken backend; live-owner failures still report.
    if (!isCancelled()) throwInitializationFailure(cause, fail);
    return createDisposedSurface();
  } finally {
    // Release late resources after settlement; cleanup errors still propagate.
    if (isCancelled()) dispose();
  }
}

// Without a layout box Restty builds its first grid from the canvas's 300×150
// default, an 18×4 grid on a HiDPI display (#1041). Size the canvas to the
// content box the host expects, as Restty's own refit would; showing the
// Surface refits it to the real box.
function presizeHiddenCanvas(
  container: HTMLElement,
  canvas: HTMLCanvasElement | null,
  estimatedBox: TerminalSurfaceOptions["estimatedBox"],
): boolean {
  if (!canvas || container.getBoundingClientRect().width > 0) return false;
  const box = estimatedBox?.();
  if (!box) return false;
  const style = getComputedStyle(container);
  const px = (value: string) => Number.parseFloat(value) || 0;
  const width = box.width - px(style.paddingLeft) - px(style.paddingRight);
  const height = box.height - px(style.paddingTop) - px(style.paddingBottom);
  if (!(width >= 1 && height >= 1)) return false;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  return true;
}

// Restty ignores font changes (zoom) while hidden and refits on show only if
// the canvas size changed, so a pane shown at the size it was hidden with
// would keep a stale grid. Refit whenever the container is laid out again.
function refitWhenShown(container: HTMLElement, refit: () => void) {
  if (typeof ResizeObserver === "undefined") return undefined;
  let laidOut = container.getBoundingClientRect().width > 0;
  const observer = new ResizeObserver(() => {
    const next = container.getBoundingClientRect().width > 0;
    if (next && !laidOut) refit();
    laidOut = next;
  });
  observer.observe(container);
  return {
    dispose: () => observer.disconnect(),
    // A pane released and shown again within one frame has no size change to
    // report; a fresh observation reports it once it is laid out.
    rearm: () => {
      laidOut = false;
      observer.unobserve(container);
      observer.observe(container);
    },
  };
}

async function acquireSurfaceFonts(
  options: TerminalSurfaceOptions,
  family: string | undefined,
): Promise<TerminalFontInputLease> {
  return options.acquireFontInputs
    ? options.acquireFontInputs(family, options.abortSignal)
    : {
        fonts: terminalFontInputs({ fallbacks: [] }, family),
        release: () => undefined,
      };
}

function validateScrollbackLines(value = DEFAULT_SCROLLBACK_LINES): number {
  if (!Number.isInteger(value) || value < 0 || value > MAX_SCROLLBACK_LINES)
    throw new TypeError(
      `scrollback.lines must be an integer from 0 through ${MAX_SCROLLBACK_LINES}`,
    );
  return value;
}

function resolveFontSize(value = DEFAULT_TERMINAL_FONT_SIZE): number {
  if (!Number.isFinite(value) || value <= 0)
    throw new TypeError("Terminal font size must be a positive number");
  return value;
}

function resolveLineHeight(value = DEFAULT_TERMINAL_LINE_HEIGHT): number {
  if (
    !Number.isFinite(value) ||
    value < MIN_TERMINAL_LINE_HEIGHT ||
    value > MAX_TERMINAL_LINE_HEIGHT
  )
    throw new TypeError(
      `font.lineHeight must be a finite number from ${MIN_TERMINAL_LINE_HEIGHT} through ${MAX_TERMINAL_LINE_HEIGHT}`,
    );
  return value;
}

function resolvePadding(value = DEFAULT_TERMINAL_PADDING): TerminalPadding {
  for (const side of ["top", "right", "bottom", "left"] as const) {
    const sideValue = value[side];
    if (
      !Number.isInteger(sideValue) ||
      sideValue < MIN_TERMINAL_PADDING ||
      sideValue > MAX_TERMINAL_PADDING
    )
      throw new TypeError(
        `terminal.padding.${side} must be an integer from ${MIN_TERMINAL_PADDING} through ${MAX_TERMINAL_PADDING}`,
      );
  }
  return value;
}

function resolveTheme(theme = DEFAULT_TERMINAL_THEME): TerminalTheme {
  if (!isTerminalTheme(theme))
    throw new TypeError("Invalid Terminal Theme update");
  return theme;
}

function errorDetail(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function throwInitializationFailure(
  cause: unknown,
  fail: (failure: TerminalSurfaceFailure) => void,
): never {
  try {
    fail({ kind: "initialization", detail: errorDetail(cause) });
  } catch (cleanupError) {
    throw new AggregateError(
      [cause, cleanupError],
      "Failed to mount and clean the OMXTerm Terminal Surface",
      { cause },
    );
  }
  throw new Error("Failed to mount the OMXTerm Terminal Surface", { cause });
}

function openSearch(restty: PatchedRestty | undefined): void {
  restty?.openSearch({ selectAll: true });
}

function resttySurfaceConfig(theme: TerminalTheme, focus = true) {
  return {
    autoInit: false,
    createInitialPane: { focus },
    defaultContextMenu: false,
    paneStyles: false,
    // Opened only through the application's find keybind and menu item.
    searchUi: { shortcut: false, styles: toResttySearchUiStyle(theme) },
    shortcuts: false,
  };
}

function paintContainer(
  container: HTMLElement,
  padding: TerminalPadding,
  theme: TerminalTheme,
  background: TerminalSurfaceOptions["background"],
): void {
  container.style.backgroundColor =
    background === "host" ? "transparent" : theme.colors.background;
  for (const side of ["top", "right", "bottom", "left"] as const)
    container.style.setProperty(
      `--terminal-padding-${side}`,
      `${padding[side]}px`,
    );
  container.style.setProperty("--terminal-background", theme.colors.background);
}

function createDisposedSurface(): TerminalSurface {
  return {
    geometry: () => undefined,
    focus: () => undefined,
    applyConfiguration: () => undefined,
    applyTheme: () => undefined,
    zoom: () => undefined,
    copy: async () => undefined,
    copyLastCommandOutput: async () => undefined,
    paste: async () => undefined,
    inject: async () => undefined,
    selectAll: () => undefined,
    find: () => undefined,
    exportText: () => "",
    dispose: () => undefined,
  };
}
