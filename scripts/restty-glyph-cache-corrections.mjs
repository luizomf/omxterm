// A released pane keeps the glyph atlases it rasterized (#1206): only their
// textures belong to the lost context. The next draw uploads the kept bitmaps
// to the new context, and rasterizes only what changed while it was hidden
// (new glyphs, zoom, fonts). Swapping backends still starts from nothing.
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
