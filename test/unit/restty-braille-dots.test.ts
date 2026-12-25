import { drawBraille } from "restty/internal";
import { expect, it } from "vitest";

const color: [number, number, number, number] = [1, 1, 1, 1];

// Left column top to bottom, then the right one, as drawn.
function dots(cp: number, cellW: number, cellH: number, x = 0) {
  const out: number[] = [];
  expect(drawBraille(cp, x, 0, cellW, cellH, color, out)).toBe(true);
  const rects = [];
  for (let i = 0; i < out.length; i += 8) {
    const [left, top, width, height] = out.slice(i, i + 4) as [
      number,
      number,
      number,
      number,
    ];
    rects.push({ left, top, width, height });
  }
  return rects.toSorted((a, b) => a.left - b.left || a.top - b.top);
}

it.each([
  [5, 10],
  [8, 16],
  [9, 18],
  [10, 21],
  [15, 31],
  [17, 35],
  [20, 40],
  [31, 40],
  [40, 90],
])("draws even square dots in a %i×%i cell", (cellW, cellH) => {
  const all = dots(0x28ff, cellW, cellH, 3 * cellW);
  expect(all).toHaveLength(8);
  const side = all[0]!.width;
  for (const [index, dot] of all.entries()) {
    expect([dot.width, dot.height]).toEqual([side, side]);
    // Centered on its eighth of the cell, to the pixel.
    const centerX = 3 * cellW + cellW * (index < 4 ? 0.25 : 0.75);
    const centerY = cellH * (0.125 + 0.25 * (index % 4));
    expect(Math.abs(dot.left + side / 2 - centerX)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(dot.top + side / 2 - centerY)).toBeLessThanOrEqual(0.5);
  }
  for (const [upper, lower] of [
    [0, 1],
    [1, 2],
    [2, 3],
  ] as const)
    expect(all[lower]!.top - all[upper]!.top - side).toBeGreaterThan(0);
  expect(all[4]!.left - all[0]!.left - side).toBeGreaterThan(0);
});

it("draws only the dots of the pattern", () => {
  expect(dots(0x2800, 20, 40)).toEqual([]);
  // Dots 1 and 8: the first and the last.
  const all = dots(0x28ff, 20, 40);
  expect(dots(0x2881, 20, 40)).toEqual([all[0], all[7]]);
});
