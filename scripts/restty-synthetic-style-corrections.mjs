// Synthetic styles, for a face the font family lacks (#1269).
//
// Bold: the font pick skips the bold face for a Nerd Font icon, so every bold
// icon got the extra copies that thicken a letter, and its thin gaps closed. An
// icon has no bold form to imitate: it keeps its single draw. Nerd Fonts also
// carry a few text symbols, such as the ❯ of many prompts (U+2630 to U+2771 in
// Restty's constraints): those are thickened like letters.
//
// Italic: the shader slanted the finished bitmap, and whole pixel rows jumped
// sideways. Slant the outline instead, around the baseline, and rasterize that.
// A slanted glyph sits in its font's atlas beside the upright one, under the
// glyph id plus SLANTED_GLYPH (font glyph ids stop at 65535). The layout still
// measures the upright glyph, so an italic letter keeps its place in the cell.
//
// Icons from a symbol font are fitted to the cell as bitmaps, and the WebGPU
// renderer is one OMXTerm never asks for: both keep the shader's slant.
export const syntheticStyleCorrections = [
  {
    original: `function R6(x, A, Q, K) {
  let Z = K?.padding ?? 0,`,
    corrected: `var SLANTED_GLYPH = 65536;
var OUTLINE_SLANT = 0.2;
function isIcon(item) {
  return isNerdSymbolCodepoint2(item.cp) || item.symbolConstraint && (item.cp < 0x2630 || item.cp > 0x2771);
}
function addSlantedGlyphs(glyphIds, queue, entry) {
  if (isColorEmojiFont(entry) || fontEntryHasItalicStyle(entry))
    return;
  for (const item of queue ?? []) {
    if (!item.italic)
      continue;
    for (const glyph of item.shaped.glyphs)
      glyphIds.add(glyph.glyphId + SLANTED_GLYPH);
  }
}
function R6(x, A, Q, K) {
  const slanted = A >= SLANTED_GLYPH;
  if (slanted)
    A -= SLANTED_GLYPH;
  let Z = K?.padding ?? 0,`,
  },
  {
    original: `  if ($ && x.hasHinting) {
    let w = qU(x, A, U, Z, E,`,
    corrected: `  if ($ && x.hasHinting && !slanted) {
    let w = qU(x, A, U, Z, E,`,
  },
  {
    original: `{ roundCompositeOffsets: false });
    if (w) {
      let z = HU(w, Z, E);`,
    corrected: `{ roundCompositeOffsets: false });
    if (w) {
      if (slanted)
        w.xCoords = w.xCoords.map((X, Y) => X + Math.round(w.yCoords[Y] * OUTLINE_SLANT));
      let z = HU(w, Z, E);`,
  },
  {
    original: `  let H = h0(x, A);
  if (!H)
    return null;
  let b = U / x.unitsPerEm, W = fx(H, b, true, true);`,
    corrected: `  let H = h0(x, A);
  if (!H)
    return null;
  if (slanted)
    H = X6(H, OUTLINE_SLANT);
  let b = U / x.unitsPerEm, W = fx(H, b, true, true);`,
  },
  {
    original: `    let atlasState = state.glyphAtlases.get(fontIndex);
    const meta = neededGlyphMetaByFont.get(fontIndex);
    const bitmapScale = bitmapScaleByFont[fontIndex] ?? 1;`,
    corrected: `    addSlantedGlyphs(neededIds, glyphQueueByFont.get(fontIndex), fontEntry);
    let atlasState = state.glyphAtlases.get(fontIndex);
    const meta = neededGlyphMetaByFont.get(fontIndex);
    const bitmapScale = bitmapScaleByFont[fontIndex] ?? 1;`,
  },
  {
    original: `          const metrics = widthMap?.get(glyph.glyphId) ?? atlas.glyphs.get(glyph.glyphId);`,
    corrected: `          let metrics = widthMap?.get(glyph.glyphId) ?? atlas.glyphs.get(glyph.glyphId);`,
  },
  {
    original: `            gw = tightened.width;
            gh = tightened.height;
          }
          if (gw < 1)`,
    corrected: `            gw = tightened.width;
            gh = tightened.height;
          }
          const slanted = item.italic && !glyphConstrained ? atlas.glyphs.get(glyph.glyphId + SLANTED_GLYPH) : undefined;
          if (slanted) {
            const scaleX = gw / metrics.width;
            x += (slanted.bearingX - metrics.bearingX) * scaleX;
            gw = slanted.width * scaleX;
            metrics = slanted;
          }
          if (gw < 1)`,
  },
  {
    original: `          const slant = syntheticItalic && !colorGlyph ? gh * ITALIC_SLANT : 0;`,
    corrected: `          const slant = syntheticItalic && !colorGlyph && !slanted ? gh * ITALIC_SLANT : 0;`,
  },
  {
    original: `const syntheticBold = bold && !fontEntryHasBoldStyle(entry);`,
    corrected: `const syntheticBold = bold && !fontEntryHasBoldStyle(entry) && !isIcon(item);`,
    occurrences: 2,
  },
];
