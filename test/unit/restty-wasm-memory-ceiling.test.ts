import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { loadResttyWasm } from "restty/internal";

const wasmPage = 64 * 1024;
const wasm32Pages = 65_536;
const outOfMemory = 2;

type ResizeExport = (handle: number, cols: number, rows: number) => number;
type RenderExport = (handle: number) => number;

setFlagsFromString("--expose-gc");
const collectGarbage = runInNewContext("gc") as () => void;

// Windows commits all 4 GiB of a memory grown to the ceiling, so cores that
// were dropped but not collected use up its commit limit and the next grow
// fails. Collect them before loading another.
async function loadCore() {
  collectGarbage();
  return loadResttyWasm();
}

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
  const wasm = await loadCore();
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

  // Distinct colors overflow a page's style table, so the pane's page moves
  // to the heap and resetting it gives no page back to the shared pool.
  // Another pane then takes every free page, so the resize must fail before
  // touching anything.
  it("leaves a pane as it was when its resize can't reserve pages to recover", async () => {
    const colors = Array.from(
      { length: 22 },
      (_, row) =>
        Array.from({ length: 80 }, (_, col) => {
          const n = row * 80 + col;
          return `\u001b[38;2;${n & 255};${n >> 8};${(n * 7) & 255}mX`;
        }).join("") + "\u001b[0m",
    ).join("\r\n");
    for (const headroom of [0, 16, 40]) {
      const wasm = await loadCore();
      const resize = wasm.exports.restty_resize as unknown as ResizeExport;
      const pane = wasm.create(80, 24, 10_000_000);
      const sibling = wasm.create(80, 24, 10_000_000);
      wasm.write(pane, `first row\r\n${colors}`);
      wasm.renderUpdate(pane);
      wasm.memory.grow(
        wasm32Pages - 1 - headroom - wasm.memory.buffer.byteLength / wasmPage,
      );
      for (let index = 0; index < 400; index += 1)
        wasm.write(sibling, `${"y".repeat(79)}\r\n`.repeat(200));

      expect(resize(pane, 120, 40)).toBe(outOfMemory);
      wasm.renderUpdate(pane);
      wasm.destroy(sibling);
      expect(wasm.getSelectionText(pane, 0, 0, 0, 8)).toBe("first row");
    }
  });

  it("returns no address instead of trapping when the last page fills", async () => {
    const wasm = await loadCore();
    wasm.memory.grow(
      wasm32Pages - 1 - wasm.memory.buffer.byteLength / wasmPage,
    );
    let count = 0;
    while (wasm.exports.restty_alloc(16) !== 0) count += 1;
    expect(count).toBeLessThan(wasmPage);
  });
});
