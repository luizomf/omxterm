// A released pane keeps the glyph atlases it rasterized (#1206): only their
// textures belong to the lost context. The next draw uploads the kept bitmaps
// to the new context. An atlas holds every glyph its pane ever drew, so one the
// screen mostly doesn't use costs more to upload than its few glyphs cost to
// rasterize: then, or when glyphs, zoom or fonts changed while hidden, the
// atlas is built again for the screen alone, as before. Swapping backends also
// starts from nothing.
export const glyphCacheCorrections = [
  {
    original: `  function replaceCanvas() {
    const canvas = deps.getCanvas();`,
    corrected: `  function replaceCanvas(keepGlyphs = false) {
    const canvas = deps.getCanvas();`,
  },
  {
    original: `    for (const entry of deps.fontState.fonts) {
      if (entry) {
        entry.atlas = null;
        entry.glyphIds = new Set;`,
    corrected: `    for (const entry of keepGlyphs ? [] : deps.fontState.fonts) {
      if (entry) {
        entry.atlas = null;
        entry.glyphIds = new Set;`,
  },
  {
    original: `    replaceCanvas();
    internalState.backend = "none";`,
    corrected: `    replaceCanvas(true);
    internalState.backend = "none";`,
  },
  {
    original: `    fontIndex,
    constraintContext,
    deps
  } = params;`,
    corrected: `    fontIndex,
    constraintContext,
    uploaded = true,
    deps
  } = params;`,
  },
  {
    original: `  if (!needsRebuild) {
    return {
      rebuilt: false,
      atlas: entry.atlas ?? null,
      rgba: null,
      preferNearest: false
    };
  }`,
    corrected: `  const atlasPadding = isSymbol ? Math.max(constants.atlasPadding, constants.symbolAtlasPadding) : constants.atlasPadding;
  if (!uploaded && entry.glyphIds.size > 2 * neededGlyphIds.size)
    needsRebuild = true;
  if (!needsRebuild) {
    const kept = uploaded ? null : atlasBitmapToRGBA(entry.atlas);
    return {
      rebuilt: Boolean(kept),
      atlas: entry.atlas ?? null,
      rgba: kept && padAtlasRGBA(kept, entry.atlas, atlasPadding),
      colorGlyphs: entry.atlas?.colorGlyphs,
      preferNearest: Boolean(kept) && resolvePreferNearest({ fontIndex, isSymbol, atlasScale })
    };
  }`,
  },
  {
    original: `  const union = new Set(entry.glyphIds);
  for (const glyphId of neededGlyphIds)`,
    corrected: `  const union = new Set(uploaded ? entry.glyphIds : []);
  for (const glyphId of neededGlyphIds)`,
  },
  {
    original: `  const useHinting = hinting;
  const atlasPadding = isSymbol ? Math.max(constants.atlasPadding, constants.symbolAtlasPadding) : constants.atlasPadding;
`,
    corrected: `  const useHinting = hinting;
`,
  },
  {
    original: `      fontIndex,
      constraintContext,
      deps: {
        fontScaleOverrides: FONT_SCALE_OVERRIDES,`,
    corrected: `      fontIndex,
      constraintContext,
      uploaded: Boolean(atlasState),
      deps: {
        fontScaleOverrides: FONT_SCALE_OVERRIDES,`,
  },
];
