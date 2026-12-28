// @vitest-environment jsdom
import { expect, it } from "vitest";
import {
  GLYPH_FLOATS,
  draw,
  drawn,
  resize,
  texture,
  useFaces,
  useFakeGlRuntime,
  write,
} from "../fixtures/restty-fake-gl-runtime";

useFakeGlRuntime();

// The columns with ink in the rows above `bottom`, over all glyphs drawn.
function inkCenter(text: string, style: string, bottom = Infinity) {
  write(`\u001b[2J\u001b[H\u001b[${style}m${text}\u001b[0m`);
  draw();
  expect(drawn.length).toBeGreaterThan(0);
  let ink = 0;
  let sum = 0;
  let top = Infinity;
  for (let start = 0; start < drawn.length; start += GLYPH_FLOATS) {
    const [x, y, width, height, u0, v0] = drawn.subarray(start) as unknown as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const left = Math.floor(u0 * texture.width + 0.01);
    const first = Math.floor(v0 * texture.height + 0.01);
    top = Math.min(top, y);
    for (let row = 0; row < height && y + row < bottom; row += 1)
      for (let column = 0; column < width; column += 1) {
        const alpha =
          texture.pixels[
            ((first + row) * texture.width + left + column) * 4 + 3
          ]!;
        ink += alpha;
        sum += alpha * (x + column + 0.5);
      }
  }
  return { top, center: sum / ink };
}

const FIRA = ["FiraCodeNerdFontMono-Regular.ttf", "Fira"] as const;
const JETBRAINS = [
  "JetBrainsMonoNerdFontMono-Regular.ttf",
  "JetBrains",
] as const;

it.each([
  ["Fira Code", FIRA, "0"],
  ["Fira Code italic", FIRA, "3"],
  ["JetBrains Mono", JETBRAINS, "0"],
  ["JetBrains Mono italic", JETBRAINS, "3"],
])("draws a combining accent over its letter (%s)", async (_, face, style) => {
  await useFaces(face);
  resize(640, 320, 54);
  for (const [letter, precomposed] of [
    ["e", "\u00e9"],
    ["A", "\u00c5"],
    ["n", "\u00f1"],
  ] as const) {
    const decomposed = precomposed.normalize("NFD");
    expect(decomposed).toHaveLength(2);
    // Everything above the plain letter is the accent.
    const { top } = inkCenter(letter, style);
    const accent = inkCenter(decomposed, style, top).center;
    expect(
      Math.abs(accent - inkCenter(precomposed, style, top).center),
      precomposed,
    ).toBeLessThan(1);
  }
});

it("stacks combining accents over their letter", async () => {
  await useFaces(JETBRAINS);
  resize(640, 320, 54);
  // Dot below, then acute: each has its own positioning lookup.
  const { top } = inkCenter("e", "0");
  const stacked = inkCenter("e\u0323\u0301", "0", top).center;
  expect(Math.abs(stacked - inkCenter("\u00e9", "0", top).center)).toBeLessThan(
    1,
  );
});
