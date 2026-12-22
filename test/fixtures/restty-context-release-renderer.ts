import { mountResttyTerminalSurface } from "../../src/terminal-surface/restty-terminal-surface";
import { createRendererContextBudget } from "../../src/terminal-surface/renderer-context-budget";
import { terminalFontInputs } from "../../src/terminal-surface/terminal-font-stack";
import { DEFAULT_TERMINAL_THEME } from "../../src/shared/terminal-theme";
import type { TerminalFontData } from "../../src/shared/terminal-font-data";
import type { TerminalSessionHandlers } from "../../src/terminal-surface/terminal-session-adapter";
import type { TerminalSurface } from "../../src/terminal-surface/terminal-surface";
import type { ContextReleaseProbe } from "./restty-context-release-build";

// The build injects the platform's fallback fonts, as the app loads them.
declare const contextReleaseFallbacks: TerminalFontData["fallbacks"];
declare const contextReleaseProbe: ContextReleaseProbe;

interface Pane {
  readonly container: HTMLElement;
  readonly surface: TerminalSurface;
  readonly output: (text: string) => void;
}
interface Restore {
  // Milliseconds to show the tab, GPU work included.
  readonly total: number;
  readonly probe: ContextReleaseProbe;
  // One digest per pane of the pixels drawn before the task ends.
  readonly pixels: readonly string[];
}
export interface ContextReleaseResult {
  // The same content in a pane that always kept its first context.
  readonly untouched: readonly string[];
  readonly listeners: {
    readonly untouched: readonly string[];
    readonly handed: readonly string[];
  };
  readonly cold: Restore;
  readonly kept: Restore;
  readonly newGlyphs: Restore;
  readonly newGlyphsCold: Restore;
  readonly zoomed: Restore;
  readonly zoomedCold: Restore;
  readonly timings: Record<string, readonly Restore[]>;
  readonly failures: readonly string[];
}

const root = document.querySelector<HTMLElement>("#terminal-tabs")!;
const failures: string[] = [];

// The listeners on each canvas: one that moved between panes must have only
// those of the pane it is in.
const canvasListeners = new WeakMap<EventTarget, Map<string, Set<unknown>>>();
const listenersOf = (target: EventTarget, type: string, options: unknown) => {
  const capture =
    typeof options === "object"
      ? Boolean((options as AddEventListenerOptions | null)?.capture)
      : Boolean(options);
  const all = canvasListeners.get(target) ?? new Map<string, Set<unknown>>();
  canvasListeners.set(target, all);
  const key = `${type}${capture ? " (capture)" : ""}`;
  const listeners = all.get(key) ?? new Set<unknown>();
  all.set(key, listeners);
  return listeners;
};
const { addEventListener, removeEventListener } = EventTarget.prototype;
HTMLCanvasElement.prototype.addEventListener = function (
  this: HTMLCanvasElement,
  ...args: Parameters<EventTarget["addEventListener"]>
) {
  listenersOf(this, args[0], args[2]).add(args[1]);
  addEventListener.apply(this, args);
};
HTMLCanvasElement.prototype.removeEventListener = function (
  this: HTMLCanvasElement,
  ...args: Parameters<EventTarget["removeEventListener"]>
) {
  listenersOf(this, args[0], args[2]).delete(args[1]);
  removeEventListener.apply(this, args);
};
function listeners({ panes }: Tab): string[] {
  const canvas = panes[0]!.container.querySelector("canvas")!;
  return [...(canvasListeners.get(canvas) ?? [])]
    .filter(([, { size }]) => size > 0)
    .map(([type, { size }]) => `${type}: ${size}`)
    .toSorted();
}
const frame = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

function screenful(seed: number): string {
  const lines = ["\u001b[?25l\u001b[2J\u001b[H"];
  const ascii = Array.from({ length: 94 }, (_, i) =>
    String.fromCharCode(33 + i),
  ).join("");
  for (let row = 0; row < 20; row += 1)
    lines.push(
      `\u001b[3${(row + seed) % 8}m${ascii.slice(row, row + 60)}\u001b[0m \u001b[1mbold ${ascii.slice(row * 3, row * 3 + 12)}\u001b[0m\r\n`,
    );
  lines.push("\ue0b0 \uf07b src \ue0a0 main ✓ ➜ 界 é 🙂 ┌─┐│└┘ ▀▄█\r\n");
  return lines.join("");
}

async function mount(
  budget: ReturnType<typeof createRendererContextBudget>,
  parent: HTMLElement,
): Promise<Pane> {
  const container = document.createElement("main");
  container.className = "terminal-surface";
  container.style.cssText = "position:relative;min-width:0;min-height:0";
  parent.append(container);
  let handlers: TerminalSessionHandlers | undefined;
  const surface = await mountResttyTerminalSurface(
    container,
    {
      async start(next) {
        handlers = next;
      },
      write() {},
      resize() {},
      close() {},
    },
    {
      appearance: { fontSize: 13, lineHeight: 1.2, ligatures: true },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      theme: DEFAULT_TERMINAL_THEME,
      rendererContexts: budget,
      estimatedBox: () => ({ width: 640, height: 480 }),
      onFatalError: (failure) => failures.push(failure.kind),
      async acquireFontInputs() {
        return {
          fonts: terminalFontInputs({ fallbacks: contextReleaseFallbacks }),
          release() {},
        };
      },
    },
  );
  return { container, surface, output: (text) => handlers?.onOutput(text) };
}

interface Tab {
  readonly element: HTMLElement;
  readonly panes: Pane[];
}
async function openTab(
  budget: ReturnType<typeof createRendererContextBudget>,
  count: number,
  shown: boolean,
): Promise<Tab> {
  const element = document.createElement("section");
  const columns = Math.ceil(Math.sqrt(count));
  element.style.cssText = `position:absolute;inset:0;display:grid;grid-template-columns:repeat(${columns},1fr);grid-auto-rows:1fr`;
  element.hidden = !shown;
  if (!shown) element.style.display = "none";
  root.append(element);
  const panes: Pane[] = [];
  for (let index = 0; index < count; index += 1) {
    const pane = await mount(budget, element);
    pane.output(screenful(index));
    panes.push(pane);
  }
  return { element, panes };
}
function setShown(tab: Tab, shown: boolean) {
  tab.element.hidden = !shown;
  tab.element.style.display = shown ? "grid" : "none";
}

function digest(bytes: Uint8Array): string {
  const words = new Uint32Array(bytes.buffer);
  let hash = 0x811c9dc5;
  let ink = 0;
  for (const word of words) {
    hash = Math.imul(hash ^ word, 0x01000193) >>> 0;
    if (word !== words[0]) ink += 1;
  }
  return `${hash.toString(16)}:${ink}`;
}

// What the host does on a tab switch: swap the layout boxes, then refit every
// pane of the shown tab in the same task. Reading a pixel of each waits for
// the GPU process, so queued work is counted.
function show(from: Tab, to: Tab): Restore {
  for (const key of Object.keys(contextReleaseProbe) as [
    keyof ContextReleaseProbe,
  ])
    contextReleaseProbe[key] = 0;
  const started = performance.now();
  setShown(from, false);
  setShown(to, true);
  const contexts = to.panes.map((pane) => {
    pane.surface.focus();
    const canvas = pane.container.querySelector("canvas")!;
    const gl = canvas.getContext("webgl2")!;
    const queued = performance.now();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    contextReleaseProbe.wait += performance.now() - queued;
    return { canvas, gl };
  });
  const total = performance.now() - started;
  const probe = { ...contextReleaseProbe };
  const pixels = contexts.map(({ canvas, gl }) => {
    const bytes = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(
      0,
      0,
      canvas.width,
      canvas.height,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      bytes,
    );
    return digest(bytes);
  });
  return { total, probe, pixels };
}

// A pane that never drew has no glyphs yet: its first draw is the uncached
// reference for the same content.
async function behavior() {
  const budget = createRendererContextBudget(0);
  const other = await openTab(budget, 1, true);
  const tab = await openTab(budget, 1, false);
  const reference = await openTab(budget, 1, false);
  const later = await openTab(budget, 1, false);
  const zoomReference = await openTab(budget, 1, false);
  const extra = "\u001b[24;1Hnew: Ωλж ñ \u001b[1mΩ\u001b[0m";
  later.panes[0]!.output(extra);
  zoomReference.panes[0]!.output(extra);
  zoomReference.panes[0]!.surface.zoom("in");
  await frame();
  const visit = async (target: Tab) => {
    const restore = show(other, target);
    await frame();
    show(target, other);
    await frame();
    return restore;
  };
  const cold = await visit(tab);
  await visit(reference);
  const kept = await visit(tab);
  tab.panes[0]!.output(extra);
  const newGlyphs = await visit(tab);
  const newGlyphsCold = await visit(later);
  tab.panes[0]!.surface.zoom("in");
  const zoomed = await visit(tab);
  const zoomedCold = await visit(zoomReference);
  // Mounted hidden like the others, for the same size, but within its budget.
  const first = await openTab(createRendererContextBudget(), 1, false);
  show(other, first);
  await frame();
  const { pixels: untouched } = show(other, first);
  const listening = { untouched: listeners(first), handed: listeners(other) };
  const tabs = [other, tab, reference, later, zoomReference, first];
  for (const { panes, element } of tabs) {
    for (const pane of panes) pane.surface.dispose();
    element.remove();
  }
  return {
    untouched,
    listeners: listening,
    cold,
    kept,
    newGlyphs,
    newGlyphsCold,
    zoomed,
    zoomedCold,
  };
}

const PROMPT = "\u001b[2J\u001b[3J\u001b[H~/src/\u4e2d $ ";
// Pages of distinct ideographs, as reading CJK text for a while would draw.
function* ideographs(pages: number) {
  for (let page = 0; page < pages; page += 1) {
    const first = 0x4e00 + page * 600;
    yield `\u001b[2J\u001b[H${Array.from({ length: 600 }, (_, i) =>
      String.fromCodePoint(first + i),
    ).join("")}`;
  }
}

// `history` is drawn page by page in each pane before it is cleared to a
// prompt: glyphs a pane once drew but no longer shows.
async function timing(
  limit: number,
  counts: [number, number],
  runs: number,
  history?: () => Iterable<string>,
) {
  const budget = createRendererContextBudget(limit);
  const first = await openTab(budget, counts[0], true);
  const second = await openTab(budget, counts[1], false);
  await frame();
  if (history) {
    for (const [tab, other] of [
      [first, second],
      [second, first],
    ] as const) {
      show(other, tab);
      for (const page of history()) {
        for (const pane of tab.panes) pane.output(page);
        await frame();
      }
      for (const pane of tab.panes) pane.output(PROMPT);
      await frame();
    }
    show(second, first);
    await frame();
  }
  const restores: Restore[] = [];
  for (let run = -2; run < runs; run += 1) {
    const there = show(first, second);
    await frame();
    const back = show(second, first);
    await frame();
    if (run >= 0) restores.push(there, back);
  }
  for (const tab of [first, second]) {
    for (const pane of tab.panes) pane.surface.dispose();
    tab.element.remove();
  }
  return restores;
}

declare global {
  var __contextRelease: (runs: number) => Promise<ContextReleaseResult>;
}
globalThis.__contextRelease = async (runs) => {
  const checked = await behavior();
  const timings: Record<string, readonly Restore[]> = {};
  if (runs > 0) {
    timings["1 pane"] = await timing(0, [1, 1], runs);
    timings["4 panes"] = await timing(0, [4, 4], runs);
    // The app's own budget: 20 panes never fit, so each switch restores some.
    timings["12 + 8 panes"] = await timing(12, [12, 8], Math.ceil(runs / 2));
    timings["screen cleared"] = await timing(0, [1, 1], runs, () => []);
    timings["ideographs cleared"] = await timing(0, [1, 1], runs, () =>
      ideographs(5),
    );
  }
  return { ...checked, timings, failures };
};
