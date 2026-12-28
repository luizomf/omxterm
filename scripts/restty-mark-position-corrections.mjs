// text-shaper 0.1.28, bundled in Restty, places a combining accent relative to the
// origin of its base letter, but a glyph is drawn from where the previous one
// ended. The accent landed a whole letter too far right, and the fit to the cell
// pulled it back to the cell's right edge (#1271).
//
// Take the advances in between off, as HarfBuzz does: once every lookup has run,
// since a mark keeps its own advance until its lookup drops it. This is for text
// shaped left to right, the only direction Restty asks for.
//
// Synthetic italic slants each glyph around its own baseline, so an accent
// raised over a capital also needs the slant of the height it was raised.
export const markPositionCorrections = [
  {
    original: `function __(x, A, Q) {
  let K = new U0,`,
    corrected: `function settleMarks(buffer) {
  const { positions, markBases } = buffer;
  for (const [mark, base] of markBases)
    for (let index = base; index < mark; index += 1)
      positions[mark].xOffset -= positions[index].xAdvance;
}
function __(x, A, Q) {
  A.markBases = new Map;
  let K = new U0,`,
  },
  {
    original: `    q9(x, A, b.lookup, Q, q, J, $);
  }
}
var G_ =`,
    corrected: `    q9(x, A, b.lookup, Q, q, J, $);
  }
  settleMarks(A);
}
var G_ =`,
  },
  {
    original: `j.yOffset = w.yCoordinate - z.yCoordinate + I.yOffset, j.xAdvance = 0, j.yAdvance = 0;`,
    corrected: `j.yOffset = w.yCoordinate - z.yCoordinate + I.yOffset, j.xAdvance = 0, j.yAdvance = 0;
      A.markBases.set(U, b);`,
  },
  {
    original: `Y.yOffset = I.yCoordinate - X.yCoordinate + R.yOffset, Y.xAdvance = 0, Y.yAdvance = 0;`,
    corrected: `Y.yOffset = I.yCoordinate - X.yCoordinate + R.yOffset, Y.xAdvance = 0, Y.yAdvance = 0;
      A.markBases.set(U, b);`,
  },
  {
    original: `z.yOffset = V.yCoordinate - w.yCoordinate + j.yOffset;`,
    corrected: `z.yOffset = V.yCoordinate - w.yCoordinate + j.yOffset;
      A.markBases.set(q, A.markBases.get(H) ?? H);`,
  },
  {
    original: `            x += (slanted.bearingX - metrics.bearingX) * scaleX;`,
    corrected: `            x += (slanted.bearingX - metrics.bearingX) * scaleX + glyph.yOffset * itemScale * OUTLINE_SLANT;`,
  },
];
