// @vitest-environment jsdom
import { expect, it } from "vitest";
import {
  GLYPH_FLOATS,
  draw,
  drawn,
  faces,
  resize,
  texture,
  useFaces,
  useFakeGlRuntime,
  write,
} from "../fixtures/restty-fake-gl-runtime";

useFakeGlRuntime();

const REGULAR = ["FiraCodeNerdFontMono-Regular.ttf", "Fira"] as const;
const BOLD = ["FiraCodeNerdFontMono-Bold.ttf", "Fira Bold"] as const;
const SYMBOLS = [
  "NotoSansSymbols2-Regular.ttf",
  "Noto Sans Symbols 2",
] as const;
// Any face labeled as the color one is drawn as color.
const COLOR = [SYMBOLS[0], "Noto Color Emoji"] as const;

type Placement = ReturnType<typeof placements>[number];
// The placements of a text in an SGR style: of the first font it uses.
function placements(text: string, style = "0") {
  write(`\u001b[2J\u001b[H\u001b[${style}m${text}\u001b[0m`);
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
  await useFaces(REGULAR);
  resize(640, 320, 54);
  // md-desktop_mac_dashboard, whose gaps closed under synthetic bold (#1269),
  // one that Restty never fits to the cell, one missing from its icon ranges,
  // and a power symbol, outside the private use area.
  for (const icon of ["\u{f09e8}", "\uefd0", "\ue6b8", "\u23fb"])
    expect(placements(icon, "1")).toEqual(placements(icon));

  // Text without a bold face is still thickened, a prompt's ❯ included; a real
  // bold face needs nothing.
  for (const text of ["H", "\u276f"]) {
    expect(placements(text)).toHaveLength(1);
    expect(placements(text, "1").length).toBeGreaterThan(1);
  }
  await useFaces(REGULAR, BOLD);
  expect(placements("H", "1")).toHaveLength(1);
});

// Fira Code Bold draws the same ❯ as the regular face: bold wouldn't show.
it.each(["1", "3", "1;3"])(
  "styles text symbols from the regular face (SGR %s)",
  async (style) => {
    const symbols = ["\u276f", "\u2318"];
    await useFaces(REGULAR);
    resize(640, 320, 54);
    const synthesized = symbols.map((symbol) => placements(symbol, style));
    await useFaces(REGULAR, BOLD, [BOLD[0], "Fira Italic"]);
    expect(symbols.map((symbol) => placements(symbol, style))).toEqual(
      synthesized,
    );
  },
);

// Every row moves a fifth of a pixel more than the one below it, and none on the
// baseline: rows that jump whole pixels would be up to half a pixel off.
function expectSlanted(upright: Placement, italic: Placement, base: number) {
  expect(italic).toMatchObject({
    slant: 0,
    y: upright.y,
    height: upright.height,
  });
  for (const [row, center] of italic.centers.entries()) {
    // Between a letter and its dot there is no ink.
    if (Number.isNaN(center) && Number.isNaN(upright.centers[row])) continue;
    expect(
      Math.abs(
        center - upright.centers[row]! - 0.2 * (base - italic.y - row - 0.5),
      ),
      `row ${row}`,
    ).toBeLessThan(0.3);
  }
}

it.each([
  ["regular", "0", "3", true],
  ["bold", "1", "1;3", true],
  // Not TrueType: the path of a CFF font.
  ["regular CFF", "0", "3", false],
])(
  "slants the outline of a %s letter, not its pixels",
  async (_, upright, italic, trueType) => {
    await useFaces(REGULAR, BOLD);
    if (!trueType)
      for (const { font } of faces)
        Object.defineProperty(font, "isTrueType", { value: false });
    resize(640, 320, 54);
    const [I] = placements("I", upright);
    // On, above and below the baseline, narrow and as wide as the cell.
    for (const letter of ["I", "M", "T", "f", "j", "^"])
      expectSlanted(
        placements(letter, upright)[0]!,
        placements(letter, italic)[0]!,
        I!.y + I!.height,
      );
  },
);

it("thickens a slanted letter that has no bold face", async () => {
  await useFaces(REGULAR);
  resize(640, 320, 54);
  const [italic] = placements("H", "3");
  const boldItalic = placements("H", "1;3");
  expect(boldItalic.length).toBeGreaterThan(1);
  expect(boldItalic[0]).toEqual(italic);
  for (const { slant } of boldItalic) expect(slant).toBe(0);
});

it("doesn't slant a real italic face or a color emoji", async () => {
  await useFaces(REGULAR, [REGULAR[0], "Fira Italic"]);
  resize(640, 320, 54);
  expect(placements("H", "3")[0]!.width).toBe(placements("H")[0]!.width);

  await useFaces(REGULAR, COLOR);
  expect(placements("\u23f3", "3")).toEqual(placements("\u23f3"));
});

it("fits a slanted symbol like the upright one", async () => {
  await useFaces(REGULAR, SYMBOLS);
  resize(640, 320, 54);
  // Stopwatch, much wider than the cell until it is scaled.
  const [upright] = placements("\u23f1x");
  const [italic] = placements("\u23f1x", "3");
  expect(italic!.slant).toBe(0);
  // Slanting something round barely widens it.
  expect(Math.abs(italic!.width - upright!.width)).toBeLessThan(6);

  // An icon of a symbols-only font is fitted as a bitmap, slanted by the shader.
  await useFaces([REGULAR[0], "Symbols Nerd Font"]);
  const [icon] = placements("\u{f09e8}", "3");
  expect(icon!.slant).toBeGreaterThan(0);
  expect(icon!.width).toBe(placements("\u{f09e8}")[0]!.width);
});

it("keeps the color emoji font for what Unicode shows as emoji", async () => {
  await useFaces(REGULAR, COLOR, SYMBOLS);
  resize(640, 320, 60);
  const [letter] = placements("x");
  const cell = placements("xy")[1]!.x - placements("yy")[0]!.x;
  // Record button, stopwatch, next track and keyboard, before a letter.
  for (const symbol of ["\u23fa", "\u23f1", "\u23ed", "\u2328"]) {
    const [text] = placements(`${symbol}x`);
    expect(text!.mode, symbol).toBe(letter!.mode);
    expect(text!.x + text!.width, symbol).toBeLessThanOrEqual(cell + 1);
  }
  const [record] = placements("\u23fa");
  // Noto draws it just above the baseline.
  expect(
    Math.abs(record!.y + record!.height - letter!.y - letter!.height),
  ).toBeLessThan(4);
  for (const emoji of ["\u23fa\ufe0f", "\u23f3"])
    expect(placements(emoji)[0]!.mode, emoji).not.toBe(letter!.mode);

  await useFaces(REGULAR, COLOR);
  expect(placements("\u23fa")[0]!.mode).not.toBe(letter!.mode);
});
