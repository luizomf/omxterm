// A braille dot was 18% of the cell on each axis, so twice as tall as wide in a
// usual cell, and snapping its edges outward could add a pixel to one side only.
// Size it by the tighter axis (two dots across, four down, with even gaps) and
// round its origin, which keeps the dot square and centered where it was.
export const brailleDotCorrections = [
  {
    original: `  const dotW = Math.max(1, Math.round(cellW * 0.18));
  const dotH = Math.max(1, Math.round(cellH * 0.18));
  const colX = [x + cellW * 0.25 - dotW * 0.5, x + cellW * 0.75 - dotW * 0.5];
  const rowY = [
    y + cellH * 0.125 - dotH * 0.5,
    y + cellH * 0.375 - dotH * 0.5,
    y + cellH * 0.625 - dotH * 0.5,
    y + cellH * 0.875 - dotH * 0.5
  ];`,
    corrected: `  const dot = Math.max(1, Math.floor(Math.min(cellW / 4, cellH / 8)));
  const colX = [0.25, 0.75].map((at) => Math.round(x + cellW * at - dot * 0.5));
  const rowY = [0.125, 0.375, 0.625, 0.875].map((at) => Math.round(y + cellH * at - dot * 0.5));`,
  },
  {
    original: `      pushRectSnapped2(out, colX[cx], rowY[cy], dotW, dotH, color);`,
    corrected: `      pushRectSnapped2(out, colX[cx], rowY[cy], dot, dot, color);`,
  },
];
