// A pane of the prepared Restty runtime over a WebGL2 context that only records:
// what is drawn, and from which atlas pixels. The test file needs jsdom.
import { readFileSync } from "node:fs";
import path from "node:path";
import { createResttyRuntime, loadResttyWasm } from "restty/internal";
import { Font } from "text-shaper";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { PatchedResttyPane } from "../../src/terminal-surface/restty-runtime-contract";

type Runtime = PatchedResttyPane["runtime"] & {
  readonly lifecycle: { destroy(): void };
};

// A glyph texture as uploaded: one per font, so one atlas each.
interface Texture {
  width: number;
  height: number;
  pixels: Uint8Array;
}
export const GLYPH_FLOATS = 18;

// A WebGL2 context that accepts everything and keeps the atlases uploaded.
function fakeContext(uploads: Uint8Array[]) {
  let instances: Float32Array = new Float32Array();
  const own = (textures = new Set<object>());
  const atlases = new Map<object, Texture>();
  let bound: object;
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
    bindTexture: (_target: unknown, texture: object) => (bound = texture),
    deleteTexture: (texture: object) => own.delete(texture),
    liveTextures: () => own.size,
    getParameter: () => maxTextureSize,
    texImage2D: (...args: unknown[]) => {
      const pixels = args.at(-1);
      if (!(pixels instanceof Uint8Array)) return;
      uploads.push(pixels.slice());
      const [width, height] = args.slice(3, 5) as [number, number];
      texture = { width, height, pixels: pixels.slice() };
      atlases.set(bound, texture);
    },
    texSubImage2D: (...args: unknown[]) => {
      const [x, y, width, height] = args.slice(2, 6) as number[] as [
        number,
        number,
        number,
        number,
      ];
      const pixels = args.at(-1) as Uint8Array;
      const atlas = atlases.get(bound)!;
      uploads.push(pixels.slice());
      expect(pixels).toHaveLength(width * height * 4);
      expect(x + width).toBeLessThanOrEqual(atlas.width);
      expect(y + height).toBeLessThanOrEqual(atlas.height);
      for (let row = 0; row < height; row += 1)
        atlas.pixels.set(
          pixels.subarray(row * width * 4, (row + 1) * width * 4),
          ((y + row) * atlas.width + x) * 4,
        );
    },
    bufferSubData: (_target: unknown, _offset: unknown, data: Float32Array) => {
      instances = data;
    },
    drawArraysInstanced: (
      _mode: unknown,
      _first: unknown,
      _vertices: unknown,
      count: number,
    ) => {
      // The screen comes first; Restty's resize overlay may follow.
      if (drawn.length || instances.length !== count * GLYPH_FLOATS) return;
      drawn = instances;
      texture = atlases.get(bound)!;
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

export const bytes = readFileSync(
  path.resolve(import.meta.dirname, "../../assets/fonts/DejaVuSansMono.ttf"),
);
let uploads: Uint8Array[];
// Not deleted yet, in the newest context.
export let textures: Set<object>;
export let faces: { font: Font; label: string }[];
export let texture: Texture;
export let drawn: Float32Array;
let maxTextureSize: number;
let outlines: number;
export let programs: number;
export let lost: number;
export let runtime: Runtime;
export let write: (text: string) => void;

export function useFakeGlRuntime() {
  beforeEach(createRuntime);
  afterEach(destroyRuntime);
}

async function createRuntime() {
  uploads = [];
  drawn = new Float32Array();
  maxTextureSize = 16384;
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
  faces = [{ font, label: "Fixture" }];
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
            faces,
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
}

function destroyRuntime() {
  runtime.lifecycle.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
}

export function draw() {
  uploads.length = 0;
  drawn = new Float32Array();
  outlines = 0;
  runtime.render.refresh();
  return { uploads: [...uploads], outlines };
}
export function resize(width: number, height: number, fontSize: number) {
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect",
  ).mockReturnValue({ width, height } as DOMRect);
  runtime.interaction.updateSize(true);
  runtime.terminal.setFontSize(fontSize);
}

export function setMaxTextureSize(size: number) {
  maxTextureSize = size;
}
// Contexts created and lost from here on.
export function resetContextCounts() {
  programs = 0;
  lost = 0;
}
export const asset = (file: string) =>
  readFileSync(path.resolve(import.meta.dirname, "../../assets/fonts", file));
// The faces a pane has, as [bundled file, label]; Restty goes by the label.
export async function useFaces(
  ...named: readonly (readonly [string, string])[]
) {
  faces = named.map(([file, label]) => ({
    font: Font.load(new Uint8Array(asset(file)).buffer),
    label,
  }));
  await (
    runtime.terminal as unknown as {
      setFonts(fonts: readonly { data: ArrayBuffer }[]): Promise<void>;
    }
  ).setFonts(
    named.map(([file]) => ({ data: new Uint8Array(asset(file)).buffer })),
  );
}
