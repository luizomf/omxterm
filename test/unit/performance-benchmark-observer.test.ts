// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { TerminalSize } from "../../src/shared/terminal-contract";
import { harness } from "../fixtures/restty-surface-harness";

type Observer = typeof import("../fixtures/performance-benchmark-surface");
let observer: Observer;

beforeAll(async () => {
  // jsdom has no WebGL2; the fixture counts draws on its prototype at import.
  class FakeWebGL2 {}
  for (const name of [
    "clear",
    "drawArrays",
    "drawElements",
    "drawArraysInstanced",
    "drawElementsInstanced",
    "bufferData",
    "bufferSubData",
    "texImage2D",
    "texSubImage2D",
    "deleteTexture",
  ])
    Object.defineProperty(FakeWebGL2.prototype, name, {
      configurable: true,
      value: () => undefined,
    });
  vi.stubGlobal("WebGL2RenderingContext", FakeWebGL2);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("omxterm", {
    terminal: { configuration: () => new Promise(() => {}) },
  });
  observer = await import("../fixtures/performance-benchmark-surface");
  observer.installPerformanceBenchmark();
});

afterEach(() => harness.setConnectGrid(undefined));

// Tabs stay for the whole file: the observer pairs the nth tab with the nth
// recorded session.
const tabs = document.createElement("div");
tabs.id = "terminal-tabs";
document.body.append(tabs);

// One tab whose canvas is laid out at 100×50 CSS pixels, over the real Surface
// and a bridge that records sizes as the benchmark's renderer entry does.
async function mountTab(session: string) {
  const tab = document.createElement("div");
  tab.className = "terminal-tab";
  const container = document.createElement("main");
  tab.append(container);
  tabs.append(tab);
  const box = { width: 100, height: 50 };
  vi.spyOn(container, "getBoundingClientRect").mockReturnValue(box as DOMRect);
  harness.setConnectGrid({ cols: 12, rows: 3, cellW: 8, cellH: 16 });
  observer.recordSession(session);
  const surface = await observer.mountResttyTerminalSurface(container, {
    start: async () => {},
    write: () => {},
    resize: (size: TerminalSize) => observer.recordSize(session, size),
    close: () => {},
  });
  const restty = harness.instances.at(-1)!;
  restty.canvas.width = 100;
  restty.canvas.height = 50;
  vi.spyOn(restty.canvas, "getBoundingClientRect").mockImplementation(
    () => box as DOMRect,
  );
  const visible = () => window.performanceBenchmark.frames().surfaces.at(-1)!;
  return { box, container, restty, surface, visible };
}

it("observes the negotiated grid without refitting the Surface", async () => {
  const { container, restty, surface, visible } = await mountTab("s1");
  restty.updateSize.mockClear();
  // 100 / 8 is 12.5 columns: the terminal has 12, not a rounded 13.
  for (let probe = 0; probe < 3; probe += 1)
    expect(visible()).toMatchObject({
      visible: true,
      columns: 12,
      rows: 3,
      cellWidth: 8,
      cellHeight: 16,
    });
  window.performanceBenchmark.textHash(0);
  expect(restty.updateSize).not.toHaveBeenCalled();
  // Control: this harness does see the refit the host's own read causes.
  surface.geometry();
  expect(restty.updateSize).toHaveBeenCalledWith(true);
  container.hidden = true;
  expect(visible()).toMatchObject({ visible: false, columns: 0, rows: 0 });
});

it("reports no grid while a resize is still pending", async () => {
  const { box, restty, visible } = await mountTab("s2");
  expect(visible()).toMatchObject({ columns: 12, rows: 3 });
  // Laid out smaller, canvas not refitted yet.
  box.height = 34;
  expect(visible()).toMatchObject({ columns: 0, rows: 0 });
  // Canvas refitted, new grid not negotiated yet.
  restty.canvas.height = 34;
  expect(visible()).toMatchObject({ columns: 0, rows: 0 });
  observer.recordSize("s2", {
    cols: 12,
    rows: 2,
    pixelWidth: 96,
    pixelHeight: 32,
  });
  expect(visible()).toMatchObject({ columns: 12, rows: 2 });
});
