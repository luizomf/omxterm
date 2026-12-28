// The browser's canvas draws a color emoji from its text, kept under the id of its
// glyph. Restty kept no text for a sequence that its font has no single glyph for,
// so those left a blank: flags and families in Windows' emoji font, or a pair no
// font knows (#1276). Give such a sequence one glyph id of its own, above font
// glyph ids and their slanted copies, and let the canvas draw it whole.
//
// Windows draws a flag as two letters without color. A picture in the canvas's own
// white is a mask like any other letter's: it takes the text color, or it would
// not show on a light theme.
//
// The core already keeps a flag's two indicators in one cell. Restty joined the
// next flag to it as well, so take the next cell only for half a flag.
export const emojiSequenceCorrections = [
  {
    original: `  function shapeClusterWithFont(entry, text) {
    const cached = entry.glyphCache.get(text);`,
    corrected: `  function mergeColorSequence(entry, text, glyphs) {
    if (glyphs.length < 2 || !isColorEmojiFont(entry) || glyphs.every((glyph) => !glyph.glyphId))
      return glyphs;
    const ids = entry.colorSequenceIds ??= new Map;
    if (!ids.has(text))
      ids.set(text, 0x20000 + ids.size);
    const xAdvance = glyphs.reduce((sum, glyph) => sum + glyph.xAdvance, 0);
    return [{ ...glyphs[0], glyphId: ids.get(text), xAdvance, xOffset: 0, yOffset: 0 }];
  }
  function shapeClusterWithFont(entry, text) {
    const cached = entry.glyphCache.get(text);`,
  },
  {
    original: `    const glyphs = glyphBufferToShapedGlyphs(glyphBuffer);
    const advance = glyphs.reduce((sum, g) => sum + g.xAdvance, 0);
    const shaped = { glyphs, advance };
    setBoundedMap(entry.glyphCache, text, shaped, glyphShapeCacheLimit);`,
    corrected: `    const glyphs = mergeColorSequence(entry, text, glyphBufferToShapedGlyphs(glyphBuffer));
    const advance = glyphs.reduce((sum, g) => sum + g.xAdvance, 0);
    const shaped = { glyphs, advance };
    setBoundedMap(entry.glyphCache, text, shaped, glyphShapeCacheLimit);`,
  },
  {
    original: `        bearingY: glyph.bearingY,
        advance: glyph.advance
      });
    }
    return {
      atlas: {
        bitmap: atlasBitmap,
        glyphs: glyphMetrics,`,
    corrected: `        bearingY: glyph.bearingY,
        advance: glyph.advance,
        mask: isWhitePicture(glyph.bitmap.buffer)
      });
    }
    return {
      atlas: {
        bitmap: atlasBitmap,
        glyphs: glyphMetrics,`,
  },
  {
    original: `  const buildColorEmojiAtlasWithCanvas = (options) => {`,
    corrected: `  const isWhitePicture = (pixels) => {
    for (let index = 0;index < pixels.length; index += 4)
      if (pixels[index + 3] && (pixels[index] & pixels[index + 1] & pixels[index + 2]) !== 255)
        return false;
    return true;
  };
  const buildColorEmojiAtlasWithCanvas = (options) => {`,
  },
  {
    original: `  const colorGlyphs = colorGlyphAtlas ? new Set(atlas.glyphs.keys()) : undefined;`,
    corrected: `  const colorGlyphs = colorGlyphAtlas ? new Set([...atlas.glyphs.keys()].filter((glyphId) => !atlas.glyphs.get(glyphId).mask)) : undefined;`,
  },
  {
    original: `      if (isRegionalIndicator(cp)) {
        const nextIdx = idx + baseSpan;`,
    corrected: `      if (isRegionalIndicator(cp) && text.length === 2) {
        const nextIdx = idx + baseSpan;`,
    occurrences: 2,
  },
];
