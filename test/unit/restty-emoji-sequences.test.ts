// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import {
  GLYPH_FLOATS,
  draw,
  drawn,
  faces,
  resize,
  useFaces,
  useFakeGlRuntime,
  write,
} from "../fixtures/restty-fake-gl-runtime";

useFakeGlRuntime();

// The texts the canvas drew, each as a square of one opaque color.
let pictures: string[];
let color: readonly [number, number, number];
beforeEach(() => {
  pictures = [];
  color = [200, 40, 40];
  const canvas = {
    save() {},
    restore() {},
    clearRect() {},
    measureText: () => ({
      width: 20,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: 20,
      actualBoundingBoxAscent: 16,
      actualBoundingBoxDescent: 4,
    }),
    fillText: (text: string) => pictures.push(text),
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: Uint8ClampedArray.from(
        { length: width * height * 4 },
        (_, index) => [...color, 255][index % 4]!,
      ),
    }),
  };
  const webgl = vi
    .mocked(HTMLCanvasElement.prototype.getContext)
    .getMockImplementation()!;
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(
    function (this: HTMLCanvasElement, kind: string) {
      return kind === "2d" ? canvas : webgl.call(this, kind as "webgl2");
    } as unknown as HTMLCanvasElement["getContext"],
  );
});

// The render mode of each glyph drawn, 1 for color.
async function modes(text: string) {
  // A face labeled as the color one is drawn by the canvas. This one has no
  // glyph for any sequence, and none at all for a joiner.
  await useFaces(["NotoSansSymbols2-Regular.ttf", "Noto Color Emoji"]);
  resize(640, 320, 24);
  write(`\u001b[2J\u001b[H${text}`);
  draw();
  return Array.from(
    { length: drawn.length / GLYPH_FLOATS },
    (_, glyph) => drawn[glyph * GLYPH_FLOATS + 17],
  );
}

const HOURGLASS = "\u23f3";
const PAIR = "\u23f3\u200d\u23f0";

it("draws an emoji sequence its font has no single glyph for", async () => {
  expect(await modes(HOURGLASS)).toEqual([1]);
  expect(pictures).toEqual([HOURGLASS]);
  expect(await modes(PAIR)).toEqual([1]);
  expect(pictures).toEqual([HOURGLASS, PAIR]);
});

it("gives a picture without color the text color", async () => {
  color = [255, 255, 255];
  expect(await modes(PAIR)).toEqual([0]);
});

it("keeps each sequence's own picture", async () => {
  expect(await modes(`${PAIR} ${HOURGLASS} \u23f0\u200d\u23f3`)).toEqual([
    1, 1, 1,
  ]);
  expect(new Set(pictures).size).toBe(3);
});

it("draws neighboring flags apart", async () => {
  // Regional indicators as in Windows' emoji font: a letter each, no flags.
  await modes("");
  const { font } = faces[0]!;
  const glyphId = font.glyphId.bind(font);
  const hourglass = glyphId(HOURGLASS.codePointAt(0)!);
  font.glyphId = (codepoint) =>
    codepoint >= 0x1f1e6 && codepoint <= 0x1f1ff
      ? hourglass
      : glyphId(codepoint);
  write("\u001b[2J\u001b[H\u{1f1e7}\u{1f1f7}\u{1f1fa}\u{1f1f8}");
  draw();
  expect(pictures).toEqual(["\u{1f1e7}\u{1f1f7}", "\u{1f1fa}\u{1f1f8}"]);
  expect(drawn.length / GLYPH_FLOATS).toBe(2);
});
