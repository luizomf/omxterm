// @vitest-environment jsdom
import { Font } from "text-shaper";
import { expect, it, vi } from "vitest";
import {
  GLYPH_FLOATS,
  asset,
  bytes,
  draw,
  drawn,
  lost,
  programs,
  resetContextCounts,
  resize,
  runtime,
  setMaxTextureSize,
  texture,
  textures,
  useFaces,
  useFakeGlRuntime,
  write,
} from "../fixtures/restty-fake-gl-runtime";

useFakeGlRuntime();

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
  resetContextCounts();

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
  resetContextCounts();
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
  const file = "FiraCodeNerdFontMono-Regular.ttf";
  await useFaces([file, "Symbols Nerd Font"]);
  const font = Font.load(new Uint8Array(asset(file)).buffer);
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
  setMaxTextureSize(2048);
  resize(8000, 4000, 96);
  show(manyCharacters());
  draw();
  expect(drawnGlyphs().length).toBeGreaterThan(1000);
  expect(draw()).toEqual({ uploads: [], outlines: 0 });
});
