import { describe, expect, it } from "vitest";
import { loadResttyWasm } from "restty/internal";

const wasmPage = 64 * 1024;
const wasm32Pages = 65_536;
const outOfMemory = 2;

type ResizeExport = (handle: number, cols: number, rows: number) => number;
type RenderExport = (handle: number) => number;

// Out of memory, a read may fail with an error, but the core must not trap.
function readUnlessOutOfMemory(read: () => string): string | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw error;
    return undefined;
  }
}

// One window's panes share a WASM memory that never shrinks. Growing it from
// JavaScript leaves the core's allocator only `headroom` pages below the
// wasm32 ceiling, so a sweep of headroom runs a resize out of memory before,
// during and after its reflow.
async function resizeAtCeiling(
  headroom: number,
  lineLength: number,
  cols: number,
  rows: number,
): Promise<number> {
  const wasm = await loadResttyWasm();
  const resize = wasm.exports.restty_resize as unknown as ResizeExport;
  const render = wasm.exports.restty_render_update as unknown as RenderExport;
  const pane = wasm.create(80, 24, 10_000_000);
  const sibling = wasm.create(80, 24, 10_000_000);
  wasm.setPixelSize(pane, 800, 480);
  wasm.write(
    pane,
    Array.from({ length: 2_000 }, (_, index) =>
      `line ${index} `.padEnd(lineLength, "x"),
    ).join("\r\n"),
  );
  wasm.write(pane, "\u001b[?1049halt screen\r\n\u001b[?1049l");
  wasm.write(sibling, "sibling\r\n");
  wasm.renderUpdate(pane);
  wasm.renderUpdate(sibling);
  wasm.memory.grow(
    wasm32Pages - 1 - headroom - wasm.memory.buffer.byteLength / wasmPage,
  );

  const code = resize(pane, cols, rows);
  expect([0, outOfMemory]).toContain(code);
  // A resize that runs out of memory keeps the old grid. A render that runs
  // out too reports it and keeps the previous frame.
  const grid = code === 0 ? { cols, rows } : { cols: 80, rows: 24 };
  if (render(pane) === 0) expect(wasm.getRenderState(pane)).toMatchObject(grid);
  wasm.write(pane, "\r\nstill here");
  wasm.renderUpdate(pane);
  const text = readUnlessOutOfMemory(() =>
    wasm.getSelectionText(pane, 0, 0, grid.rows - 1, grid.cols - 1),
  );
  if (text !== undefined) expect(text).toContain("still here");
  resize(pane, 80, 24);
  wasm.renderUpdate(pane);

  // Destroying the pane frees its pages, so every read below must work.
  wasm.destroy(pane);
  wasm.write(sibling, "and here");
  wasm.renderUpdate(sibling);
  expect(wasm.getSelectionText(sibling, 1, 0, 1, 7)).toBe("and here");
  const next = wasm.create(80, 24, 10_000_000);
  wasm.write(next, "new pane");
  wasm.renderUpdate(next);
  expect(wasm.getSelectionText(next, 0, 0, 0, 7)).toBe("new pane");
  return code;
}

describe("prepared Restty core at the wasm32 memory ceiling", () => {
  it.each([
    { direction: "wider", lineLength: 100, cols: 120, rows: 40 },
    { direction: "narrower", lineLength: 80, cols: 60, rows: 20 },
  ])(
    "keeps every pane working when a $direction resize runs out of memory",
    async ({ lineLength, cols, rows }) => {
      const codes = new Set<number>();
      for (let headroom = 0; headroom < 48; headroom += 1)
        codes.add(await resizeAtCeiling(headroom, lineLength, cols, rows));
      // The sweep must cross from failing resizes to succeeding ones.
      expect([...codes].sort()).toEqual([0, outOfMemory]);
    },
    120_000,
  );

  it("returns no address instead of trapping when the last page fills", async () => {
    const wasm = await loadResttyWasm();
    wasm.memory.grow(
      wasm32Pages - 1 - wasm.memory.buffer.byteLength / wasmPage,
    );
    let count = 0;
    while (wasm.exports.restty_alloc(16) !== 0) count += 1;
    expect(count).toBeLessThan(wasmPage);
  });
});
