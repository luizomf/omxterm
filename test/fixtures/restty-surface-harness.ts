import { vi } from "vitest";
import type { ResttyRuntimeEvent, ResttyRuntimeLifecycleState } from "restty";
import type {
  PatchedResttyConfig,
  PatchedResttyPane,
} from "../../src/terminal-surface/restty-runtime-contract";
import type { ReleasedRendererContext } from "../../src/terminal-surface/renderer-context-budget";

const harness = vi.hoisted(() => {
  const instances: FakeRestty[] = [];
  // The canvas each released context moves with.
  const releasedCanvases = new WeakMap<
    ReleasedRendererContext,
    HTMLCanvasElement
  >();
  let initError: Error | undefined;
  let initGate: Promise<void> | undefined;
  // Like Restty, connecting reports a grid it already measured. Without
  // cols/rows the grid comes from the canvas, as Restty's first grid does.
  let connectGrid:
    { cols?: number; rows?: number; cellW: number; cellH: number } | undefined;
  class FakeRestty {
    // Like Restty, a release swaps in a fresh canvas.
    canvas = document.createElement("canvas");
    readonly listeners = new Set<(event: ResttyRuntimeEvent) => void>();
    readonly destroy = vi.fn();
    readonly focus = vi.fn();
    readonly sendInput = vi.fn();
    readonly setFontSize = vi.fn();
    readonly setFonts = vi.fn(async (_fonts: readonly unknown[]) => {});
    readonly setLigatures = vi.fn();
    readonly setOptionKeyMode = vi.fn();
    readonly setScrollbackLines = vi.fn();
    readonly encodeKeyPress = vi.fn((key: { key: string }) => `<${key.key}>`);
    readonly isAltScreen = vi.fn(() => false);
    readonly getScreenText = vi.fn((): string | null => "screen\n");
    readonly applyTheme = vi.fn();
    readonly updateSize = vi.fn();
    readonly openSearch = vi.fn();
    readonly isSearchOpen = vi.fn(() => false);
    readonly setSearchUiStyleOptions = vi.fn();
    backend = "webgl2";
    state: ResttyRuntimeLifecycleState = "created";
    readonly pane = {
      container: document.createElement("div"),
      clearSearch: vi.fn(),
      runtime: {
        events: {
          subscribe: (listener: (event: ResttyRuntimeEvent) => void) => {
            this.listeners.add(listener);
            listener({ type: "state", state: this.state });
            return () => this.listeners.delete(listener);
          },
        },
        lifecycle: {
          init: vi.fn(async () => {
            this.state = "initializing";
            this.emit({ type: "state", state: "initializing" });
            if (initGate) await initGate;
            if (initError) throw initError;
            this.emit({ type: "backend", backend: this.backend });
            this.emit({ type: "term-size", cols: 96, rows: 31 });
            this.state = "ready";
            this.emit({ type: "state", state: "ready" });
          }),
          state: () => this.state,
        },
        render: {
          getBackend: () => this.backend,
          refresh: vi.fn(),
          release: vi.fn(() => {
            if (this.state !== "ready" || this.backend !== "webgl2")
              return null;
            const released = this.canvas;
            const fresh = document.createElement("canvas");
            this.canvas.replaceWith(fresh);
            this.canvas = fresh;
            this.backend = "none";
            const context = { free: vi.fn() };
            releasedCanvases.set(context, released);
            return context;
          }),
          restore: vi.fn((handed?: ReleasedRendererContext) => {
            if (this.state !== "ready") return false;
            const moved = handed && releasedCanvases.get(handed);
            if (moved) {
              this.canvas.replaceWith(moved);
              this.canvas = moved;
            }
            this.backend = "webgl2";
            return true;
          }),
        },
        io: {
          connectPty: () => {
            const transport = this.options.services.ptyTransport;
            if (!transport.isConnected())
              void transport.connect({
                url: "",
                callbacks: {
                  onConnect: () => {
                    if (!connectGrid) return;
                    const { cellW, cellH } = connectGrid;
                    const cols =
                      connectGrid.cols ?? Math.floor(this.canvas.width / cellW);
                    const rows =
                      connectGrid.rows ??
                      Math.floor(this.canvas.height / cellH);
                    transport.resize(cols, rows, {
                      widthPx: cols * cellW + 7,
                      heightPx: rows * cellH + 5,
                      cellW,
                      cellH,
                    });
                  },
                  onData: (data) => {
                    this.sendInput(data, "pty");
                  },
                },
              });
          },
        },
        interaction: {
          focus: this.focus,
          getSelectionText: vi.fn(() => ""),
          getBufferText: vi.fn(() => ""),
          getScreenText: this.getScreenText,
          selectAll: vi.fn(() => false),
          scrollToBottom: vi.fn(),
          scrollToPrompt: vi.fn(),
          getLastCommandOutput: vi.fn(() => ""),
          getVisibleLinkAtClientPoint: vi.fn(() => null),
          setVisibleLinkHover: vi.fn(),
          updateSize: this.updateSize,
        },
        terminal: {
          isBracketedPasteEnabled: (): boolean => false,
          encodeKeyPress: this.encodeKeyPress,
          isAltScreen: this.isAltScreen,
          setFontSize: this.setFontSize,
          setFonts: this.setFonts,
          setLigatures: this.setLigatures,
          setOptionKeyMode: this.setOptionKeyMode,
          setScrollbackLines: this.setScrollbackLines,
          applyTheme: this.applyTheme,
        },
      },
    } satisfies PatchedResttyPane;
    constructor(readonly options: PatchedResttyConfig) {
      this.pane.container.append(this.canvas);
      options.root.append(this.pane.container);
      instances.push(this);
    }
    getActivePane() {
      return this.pane;
    }
    emit(event: ResttyRuntimeEvent) {
      for (const listener of this.listeners) listener(event);
    }
  }
  return {
    FakeRestty,
    instances,
    setInitGate: (gate: Promise<void> | undefined) => {
      initGate = gate;
    },
    setInitError: (error: Error | undefined) => {
      initError = error;
    },
    setConnectGrid: (grid: typeof connectGrid) => {
      connectGrid = grid;
    },
  };
});
export { harness };
vi.mock("restty", () => ({ Restty: harness.FakeRestty }));
vi.mock("../../assets/fonts/FiraCodeNerdFontMono-Regular.ttf", () => ({
  default: new Uint8Array([1, 1]),
}));
vi.mock("../../assets/fonts/FiraCodeNerdFontMono-Bold.ttf", () => ({
  default: new Uint8Array([1, 2]),
}));
vi.mock("../../assets/fonts/DejaVuSansMono.ttf", () => ({
  default: new Uint8Array([2, 1]),
}));
vi.mock("../../assets/fonts/DejaVuSansMono-Bold.ttf", () => ({
  default: new Uint8Array([2, 2]),
}));
vi.mock("../../assets/fonts/JetBrainsMonoNerdFontMono-Regular.ttf", () => ({
  default: new Uint8Array([3, 1]),
}));
vi.mock("../../assets/fonts/NotoSansSymbols2-Regular.ttf", () => ({
  default: new Uint8Array([4, 1]),
}));
