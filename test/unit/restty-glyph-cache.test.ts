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

// A glyph texture as uploaded: one per font, so one atlas each.
interface Texture {
  width: number;
  height: number;
  pixels: Uint8Array;
}
const GLYPH_FLOATS = 18;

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

const bytes = readFileSync(
  path.resolve(import.meta.dirname, "../../assets/fonts/DejaVuSansMono.ttf"),
);
let uploads: Uint8Array[];
// Not deleted yet, in the newest context.
let textures: Set<object>;
let faces: { font: Font; label: string }[];
let texture: Texture;
let drawn: Float32Array;
let maxTextureSize: number;
let outlines: number;
let programs: number;
let lost: number;
let runtime: Runtime;
let write: (text: string) => void;

beforeEach(async () => {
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
});

afterEach(() => {
  runtime.lifecycle.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function draw() {
  uploads.length = 0;
  drawn = new Float32Array();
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

// Each glyph drawn, as its place on screen and the pixels it samples with their
// padding.
function drawnGlyphs() {
  const glyphs = [];
  for (let i = 0; i < drawn.length; i += GLYPH_FLOATS) {
    const [x, y, , , u0, v0, u1, v1] = drawn.subarray(i, i + 8) as unknown as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const left = Math.floor(u0 * texture.width) - 4;
    const right = Math.ceil(u1 * texture.width) + 4;
    const rows = [];
    for (
      let row = Math.floor(v0 * texture.height) - 4;
      row < Math.ceil(v1 * texture.height) + 4;
      row += 1
    )
      rows.push(
        Buffer.from(
          texture.pixels.subarray(
            (row * texture.width + left) * 4,
            (row * texture.width + right) * 4,
          ),
        ).toString("base64"),
      );
    glyphs.push(`${x},${y} ${rows.join()}`);
  }
  return glyphs;
}
function resize(width: number, height: number, fontSize: number) {
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect",
  ).mockReturnValue({ width, height } as DOMRect);
  runtime.interaction.updateSize(true);
  runtime.terminal.setFontSize(fontSize);
}
// More distinct visible characters than a 2048×2048 atlas holds at 96 px.
function manyCharacters() {
  const font = Font.load(new Uint8Array(bytes).buffer);
  const characters = [];
  for (let cp = 0x21; cp < 0x2100; cp += 1) {
    const character = String.fromCodePoint(cp);
    if (
      /[\p{L}\p{N}\p{Sm}\p{Sc}]/u.test(character) &&
      !/\p{Script=Arabic}/u.test(character) &&
      font.glyphId(cp)
    )
      characters.push(character);
  }
  return characters;
}
const show = (characters: readonly string[]) =>
  write(`\u001b[2J\u001b[H${characters.join("")}`);

it("rasterizes and uploads a new glyph alone", () => {
  resize(640, 320, 16);
  show([..."Hello"]);
  const { uploads: first } = draw();
  write(" Q");
  const typed = draw();
  expect(typed.outlines).toBe(1);
  expect(typed.uploads).toHaveLength(1);
  expect(typed.uploads[0]!.length).toBeLessThan(first[0]!.length / 4);
  expect(drawnGlyphs()).toHaveLength(6);
  expect(draw()).toEqual({ uploads: [], outlines: 0 });
});

it("tries a character without an outline only once", () => {
  resize(640, 320, 16);
  show([..."Hello"]);
  draw();
  // No-break and em spaces are glyphs like any other to the row pass.
  write("\u00a0\u2003");
  draw();
  expect(draw()).toEqual({ uploads: [], outlines: 0 });
});

it("draws the whole screen after more glyphs than an atlas holds", () => {
  resize(2560, 1280, 96);
  const characters = manyCharacters();
  expect(characters.length).toBeGreaterThan(1500);
  const size = 97;
  const screens = [];
  for (let i = 0; i < characters.length; i += size)
    screens.push(characters.slice(i, i + size));
  // The second round comes back to glyphs the atlas may have dropped.
  for (const screen of [...screens, ...screens]) {
    show(screen);
    draw();
    expect(drawnGlyphs()).toHaveLength(screen.length);
    expect(texture.width * texture.height).toBeLessThanOrEqual(2048 * 2048);
  }
  const accumulated = drawnGlyphs();
  runtime.terminal.setFontSize(40);
  draw();
  runtime.terminal.setFontSize(96);
  draw();
  expect(accumulated).toEqual(drawnGlyphs());
});

it("grows the atlas for one screen that needs more than the usual one", () => {
  resize(8000, 4000, 96);
  const characters = manyCharacters();
  show(characters);
  draw();
  expect(drawnGlyphs()).toHaveLength(characters.length);
  expect(texture.height).toBeGreaterThan(2048);
  expect(draw()).toEqual({ uploads: [], outlines: 0 });

  // Its texture still has room, and a pane that shows less gets a smaller one.
  show(characters.slice(0, 50));
  expect(draw()).toEqual({ uploads: [], outlines: 0 });
  releaseAndRestore();
  expect(drawnGlyphs()).toHaveLength(50);
  expect(texture.height).toBeLessThan(2048);
});

it("draws every symbol of an icon font, alone and next to a space", async () => {
  const nerd = readFileSync(
    path.resolve(
      import.meta.dirname,
      "../../assets/fonts/FiraCodeNerdFontMono-Regular.ttf",
    ),
  );
  const font = Font.load(new Uint8Array(nerd).buffer);
  faces = [{ font, label: "Symbols Nerd Font" }];
  await (
    runtime.terminal as unknown as {
      setFonts(fonts: readonly { data: ArrayBuffer }[]): Promise<void>;
    }
  ).setFonts([{ data: new Uint8Array(nerd).buffer }]);
  resize(2560, 1280, 80);
  const icons = [];
  for (let cp = 0xf0001; cp < 0xf1af0 && icons.length < 1600; cp += 1)
    if (font.glyphId(cp)) icons.push(String.fromCodePoint(cp));
  expect(icons).toHaveLength(1600);
  for (let i = 0; i < icons.length; i += 40) {
    const screen = icons.slice(i, i + 40);
    // Side by side an icon gets one cell; before a space it may take two.
    for (const text of [screen, screen.flatMap((icon) => [icon, " "])]) {
      show(text);
      draw();
      expect(drawnGlyphs()).toHaveLength(screen.length);
      expect(texture.width * texture.height).toBeLessThanOrEqual(4096 * 4096);
      expect(draw()).toEqual({ uploads: [], outlines: 0 });
    }
  }
  const accumulated = drawnGlyphs();
  runtime.terminal.setFontSize(40);
  draw();
  runtime.terminal.setFontSize(80);
  draw();
  expect(drawnGlyphs()).toEqual(accumulated);
});

it("doesn't rasterize every frame when even the largest texture is too small", () => {
  maxTextureSize = 2048;
  resize(8000, 4000, 96);
  show(manyCharacters());
  draw();
  expect(drawnGlyphs().length).toBeGreaterThan(1000);
  expect(draw()).toEqual({ uploads: [], outlines: 0 });
});

const asset = (file: string) =>
  readFileSync(path.resolve(import.meta.dirname, "../../assets/fonts", file));
// The faces a pane has, as [bundled file, label]; Restty goes by the label.
async function useFaces(...named: readonly (readonly [string, string])[]) {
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
const REGULAR = ["FiraCodeNerdFontMono-Regular.ttf", "Fira"] as const;
const BOLD = ["FiraCodeNerdFontMono-Bold.ttf", "Fira Bold"] as const;
const SYMBOLS = [
  "NotoSansSymbols2-Regular.ttf",
  "Noto Sans Symbols 2",
] as const;

// The placements of one character in an SGR style.
function placements(character: string, style = "0") {
  write(`\u001b[2J\u001b[H\u001b[${style}m${character}\u001b[0m`);
  draw();
  expect(drawn.length).toBeGreaterThan(0);
  return Array.from({ length: drawn.length / GLYPH_FLOATS }, (_, i) => {
    const [x, y, width, height, u0, v0] = drawn.subarray(
      i * GLYPH_FLOATS,
    ) as unknown as [number, number, number, number, number, number];
    const [slant, mode] = drawn.subarray(i * GLYPH_FLOATS + 16) as unknown as [
      number,
      number,
    ];
    // The glyph's first texel: sampling starts on its edge or at its center.
    const left = Math.floor(u0 * texture.width + 0.01);
    const top = Math.floor(v0 * texture.height + 0.01);
    // Where the ink of each pixel row is centered on screen.
    const centers = Array.from({ length: height }, (_row, row) => {
      let ink = 0;
      let sum = 0;
      for (let column = 0; column < width; column += 1) {
        const alpha =
          texture.pixels[
            ((top + row) * texture.width + left + column) * 4 + 3
          ]!;
        ink += alpha;
        sum += alpha * (column + 0.5);
      }
      return x + sum / ink;
    });
    return { x, y, width, height, slant, mode, centers };
  });
}

it("draws a bold icon like the regular one", async () => {
  await useFaces(REGULAR, BOLD);
  resize(640, 320, 54);
  // md-desktop_mac_dashboard, whose gaps closed under synthetic bold (#1269).
  const icon = "\u{f09e8}";
  expect(placements(icon, "1")).toEqual(placements(icon));

  // A letter without a bold face is still thickened; a real one needs nothing.
  expect(placements("H", "1")).toHaveLength(1);
  await useFaces(REGULAR);
  expect(placements(icon, "1")).toEqual(placements(icon));
  expect(placements("H")).toHaveLength(1);
  expect(placements("H", "1").length).toBeGreaterThan(1);
});

it.each([
  ["regular", "3"],
  ["bold", "1;3"],
])("slants the outline of a %s letter, not its pixels", async (_, style) => {
  await useFaces(REGULAR, BOLD);
  resize(640, 320, 54);
  // Symmetric letters, narrow and as wide as the cell, that sit on the baseline.
  for (const letter of ["I", "H", "M"]) {
    const [upright] = placements(letter, style.replace(/;?3/u, "") || "0");
    const [italic] = placements(letter, style);
    expect(italic!.slant).toBe(0);
    expect(italic!.height).toBe(upright!.height);
    // Every row moves a fifth of a pixel more than the one below it: rows that
    // jump whole pixels would be up to half a pixel off that line.
    for (const [row, center] of italic!.centers.entries())
      expect(
        Math.abs(
          center - upright!.centers[row]! - 0.2 * (italic!.height - row - 0.5),
        ),
        `${letter}, row ${row}`,
      ).toBeLessThan(0.2);
  }
});

it("keeps the color emoji font for what Unicode shows as emoji", async () => {
  // Any face labeled as the color one is drawn as color.
  await useFaces(REGULAR, [SYMBOLS[0], "Noto Color Emoji"], SYMBOLS);
  resize(640, 320, 60);
  const [letter] = placements("x");
  const [record] = placements("\u23fa");
  expect(record!.mode).toBe(letter!.mode);
  // On the baseline, inside its one cell.
  expect(
    Math.abs(record!.y + record!.height - letter!.y - letter!.height),
  ).toBeLessThan(4);
  expect(placements("\u23fa\ufe0f")[0]!.mode).not.toBe(letter!.mode);
  expect(placements("\u23f3")[0]!.mode).not.toBe(letter!.mode);

  await useFaces(REGULAR, [SYMBOLS[0], "Noto Color Emoji"]);
  expect(placements("\u23fa")[0]!.mode).not.toBe(letter!.mode);
});
