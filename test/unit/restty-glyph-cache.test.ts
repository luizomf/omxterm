// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { createResttyRuntime, loadResttyWasm } from "restty/internal";
import { Font } from "text-shaper";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PatchedResttyPane } from "../../src/terminal-surface/restty-runtime-contract";

type Runtime = PatchedResttyPane["runtime"] & {
  readonly lifecycle: { destroy(): void };
};

// A WebGL2 context that accepts everything and keeps the atlases uploaded.
function fakeContext(uploads: Uint8Array[]) {
  const own = (textures = new Set<object>());
  const answers: Record<string, unknown> = {
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getExtension: () => ({ loseContext: () => (lost += 1) }),
    isContextLost: () => false,
    createProgram: () => ((programs += 1), {}),
    createTexture: () => {
      const texture = {};
      own.add(texture);
      return texture;
    },
    deleteTexture: (texture: object) => own.delete(texture),
    liveTextures: () => own.size,
    texImage2D: (...args: unknown[]) => {
      const pixels = args.at(-1);
      if (pixels instanceof Uint8Array) uploads.push(pixels.slice());
    },
  };
  return new Proxy(
    {},
    {
      get: (_target, name) =>
        answers[String(name)] ??
        (/^[A-Z0-9_]+$/u.test(String(name)) ? 1 : () => ({})),
      has: () => true,
    },
  );
}

const bytes = readFileSync(
  path.resolve(import.meta.dirname, "../../assets/fonts/DejaVuSansMono.ttf"),
);
let uploads: Uint8Array[];
// Not deleted yet, in the newest context.
let textures: Set<object>;
let outlines: number;
let programs: number;
let lost: number;
let runtime: Runtime;
let write: (text: string) => void;

beforeEach(async () => {
  uploads = [];
  outlines = 0;
  programs = 0;
  lost = 0;
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((
    kind: string,
  ) =>
    kind === "webgl2"
      ? fakeContext(uploads)
      : null) as unknown as HTMLCanvasElement["getContext"]);
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect",
  ).mockReturnValue({ width: 640, height: 320 } as DOMRect);

  const font = Font.load(new Uint8Array(bytes).buffer);
  // Rasterizing a glyph reads its outline; drawing a kept one doesn't.
  const readOutline = font.getGlyph.bind(font);
  font.getGlyph = (glyph) => {
    outlines += 1;
    return readOutline(glyph);
  };
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  let connected = false;
  runtime = createResttyRuntime({
    terminal: {
      renderer: "webgl2",
      fonts: [{ data: new Uint8Array(bytes).buffer }],
      fontSize: 16,
      autoResize: false,
      attachWindowEvents: false,
      attachCanvasEvents: false,
    },
    services: {
      ptyTransport: {
        isConnected: () => connected,
        connect({
          callbacks,
        }: {
          callbacks: { onConnect(): void; onData(text: string): void };
        }) {
          connected = true;
          write = (text) => callbacks.onData(text);
          callbacks.onConnect();
        },
        disconnect() {},
        sendInput: () => true,
        resize: () => true,
        destroy() {},
      },
    },
    mount: {
      canvas,
      session: {
        getFontResourceStore: () => ({
          acquire: async () => ({
            faces: [{ font, label: "Fixture" }],
            release() {},
          }),
        }),
        getWasm: () => loadResttyWasm(),
        getWebGPUCore: async () => null,
        addWasmLogListener() {},
        removeWasmLogListener() {},
      },
    },
  } as unknown as Parameters<
    typeof createResttyRuntime
  >[0]) as unknown as Runtime;
  await runtime.lifecycle.init();
  runtime.io.connectPty();
  write("\u001b[?25lHello, glyphs");
  draw();
});

afterEach(() => {
  runtime.lifecycle.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function draw() {
  uploads.length = 0;
  outlines = 0;
  runtime.render.refresh();
  return { uploads: [...uploads], outlines };
}
function releaseAndRestore(whileReleased?: () => void) {
  const released = runtime.render.release();
  expect(released).not.toBeNull();
  released!.free();
  whileReleased?.();
  expect(runtime.render.restore()).toBe(true);
  return draw();
}
// The atlas a pane builds from nothing for what it shows now.
function rebuilt() {
  runtime.terminal.setFontSize(40);
  draw();
  runtime.terminal.setFontSize(16);
  return draw();
}

it("uploads the kept glyphs to the new context without rasterizing them again", () => {
  const first = rebuilt();
  expect(first.outlines).toBeGreaterThan(0);
  expect(first.uploads).toHaveLength(1);
  // Live, an unchanged screen has nothing to upload.
  expect(draw()).toEqual({ uploads: [], outlines: 0 });

  for (let visit = 0; visit < 2; visit += 1) {
    const restored = releaseAndRestore();
    expect(restored.outlines).toBe(0);
    expect(restored.uploads).toEqual(first.uploads);
  }
});

it("draws on a handed-over canvas without another context, cleaned of its last pane", () => {
  const first = releaseAndRestore();
  const handed = runtime.render.release() as unknown as {
    canvas: HTMLCanvasElement;
    state: { gl: { liveTextures(): number } };
    free(): void;
  };
  expect(handed.state.gl.liveTextures()).toBe(0);
  expect(handed.canvas.isConnected).toBe(false);
  handed.canvas.style.transform = "translate3d(0, 4px, 0)";
  programs = 0;
  lost = 0;

  expect(runtime.render.restore(handed)).toBe(true);
  expect(document.querySelector("canvas")).toBe(handed.canvas);
  expect(document.querySelectorAll("canvas")).toHaveLength(1);
  expect(handed.canvas.style.transform).toBe("");
  expect(draw()).toEqual({ uploads: first.uploads, outlines: 0 });
  expect(programs).toBe(0);
  expect(lost).toBe(0);
});

it("creates its own context when the handed-over one was lost", () => {
  const handed = runtime.render.release() as unknown as {
    canvas: HTMLCanvasElement;
    state: { gl: object };
    free(): void;
  };
  handed.state = {
    ...handed.state,
    gl: { isContextLost: () => true },
  };
  programs = 0;
  expect(runtime.render.restore(handed)).toBe(true);
  expect(programs).toBeGreaterThan(0);
  expect(document.querySelector("canvas")).not.toBe(handed.canvas);
});

it("deletes the glyph textures that a zoom, display or font change replaces", async () => {
  draw();
  const live = textures.size;
  expect(live).toBeGreaterThan(0);
  const terminal = runtime.terminal as unknown as {
    setFontSize(size: number): void;
    setFontHinting(enabled: boolean): void;
    setFonts(fonts: readonly { data: ArrayBuffer }[]): Promise<void>;
  };
  const changes = {
    zoom: () => terminal.setFontSize(24),
    display() {
      vi.stubGlobal("devicePixelRatio", 2);
      runtime.interaction.updateSize(true);
    },
    hinting: () => terminal.setFontHinting(true),
    fonts: () => terminal.setFonts([{ data: new Uint8Array(bytes).buffer }]),
  };
  for (const [name, change] of Object.entries(changes)) {
    await change();
    expect(draw().uploads, name).toHaveLength(1);
    expect(textures.size, name).toBe(live);
  }
});

it("draws what changed while the context was released", () => {
  const before = releaseAndRestore();
  const grown = releaseAndRestore(() => write(" ÑΩ"));
  expect(grown.outlines).toBeGreaterThan(0);
  expect(grown.uploads).toHaveLength(1);
  expect(grown.uploads).not.toEqual(before.uploads);
  expect(releaseAndRestore()).toEqual({
    uploads: grown.uploads,
    outlines: 0,
  });

  const zoomed = releaseAndRestore(() => runtime.terminal.setFontSize(24));
  expect(zoomed.outlines).toBeGreaterThan(0);
  expect(zoomed.uploads).toHaveLength(1);
});

it("doesn't upload glyphs the screen mostly stopped using", () => {
  const ascii = Array.from({ length: 90 }, (_, i) =>
    String.fromCharCode(33 + i),
  ).join("");
  write(`\u001b[2J\u001b[H${ascii}`);
  const [everything] = draw().uploads;
  write("\u001b[2J\u001b[H$ ls");
  // Live, the atlas keeps what it has.
  expect(draw()).toEqual({ uploads: [], outlines: 0 });

  const restored = releaseAndRestore();
  expect(restored.uploads).toHaveLength(1);
  expect(restored.uploads[0]!.length).toBeLessThan(everything!.length);
  expect(restored.outlines).toBeGreaterThan(0);
  // From here the atlas is only what the screen shows, so it is kept.
  expect(releaseAndRestore()).toEqual({
    uploads: restored.uploads,
    outlines: 0,
  });
});

it("keeps glyphs through a visit to a blank screen", () => {
  const shown = releaseAndRestore();
  // Nothing on screen needs an atlas, so nothing is uploaded or drawn.
  expect(releaseAndRestore(() => write("\u001b[2J\u001b[H"))).toEqual({
    uploads: [],
    outlines: 0,
  });
  write("Hello, glyphs");
  expect(draw()).toEqual({ uploads: shown.uploads, outlines: 0 });
});
