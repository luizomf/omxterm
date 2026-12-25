// One new glyph rebuilt its font's whole atlas: every glyph the pane ever drew
// was rasterized and uploaded again. Past 2048×2048 the packer dropped what
// didn't fit, on screen or not, and recorded it as present, so those characters
// stayed blank (#1264). Now only the missing glyphs are rasterized, packed by the
// same builders into a tile that goes into the free space of the atlas, and only
// that tile is uploaded. An atlas doubles while it has room to grow. A full one
// starts over from the glyphs on screen, which alone may take more rows than the
// usual limit, up to what the GPU allows.
export const glyphAtlasCorrections = [
  {
    original: `// src/runtime/fonts/atlas-builder.ts
`,
    corrected: `// src/runtime/fonts/atlas-builder.ts
var ATLAS_MAX_ROWS = 16384;
function atlasExtent(atlas, padding) {
  let width = 0;
  let height = 0;
  for (const glyphs of [atlas.glyphs, ...atlas.glyphsByWidth?.values() ?? []]) {
    for (const metrics of glyphs.values()) {
      width = Math.max(width, metrics.atlasX + metrics.width + padding);
      height = Math.max(height, metrics.atlasY + metrics.height + padding);
    }
  }
  return { width, height };
}
// Finds room on the tightest shelf, then on a new one, then in a doubled atlas.
function reserveAtlasTile(atlas, padding, width, height, maxWidth, maxRows) {
  const shelves = atlas.shelves ??= [{ x: Infinity, y: 0, height: atlasExtent(atlas, padding).height }];
  let { width: columns, rows } = atlas.bitmap;
  while (true) {
    let shelf = null;
    for (const candidate of shelves) {
      if (candidate.x + width <= columns && height <= candidate.height && !(shelf?.height <= candidate.height))
        shelf = candidate;
    }
    const last = shelves[shelves.length - 1];
    const bottom = last.y + last.height;
    if (!shelf && width <= columns && bottom + height <= rows) {
      shelf = { x: 0, y: bottom, height };
      shelves.push(shelf);
    }
    if (shelf) {
      const tile = { x: shelf.x, y: shelf.y, width, height, columns, rows };
      shelf.x += width;
      return tile;
    }
    if (columns < maxWidth && (columns <= rows || rows >= maxRows))
      columns = Math.min(columns * 2, maxWidth);
    else if (rows < maxRows)
      rows = Math.min(rows * 2, maxRows);
    else
      return null;
  }
}
// Leaves the atlas as it was and returns null when the block doesn't fit.
function addToAtlas(atlas, block, padding, maxWidth, maxRows) {
  const { width, height } = atlasExtent(block, padding);
  const tile = reserveAtlasTile(atlas, padding, width, height, maxWidth, maxRows);
  if (!tile)
    return null;
  const { x, y, columns, rows } = tile;
  const grown = columns !== atlas.bitmap.width || rows !== atlas.bitmap.rows;
  if (grown) {
    const bitmap = createAtlasBitmap(columns, rows, atlas.bitmap.pixelMode);
    copyBitmapToAtlas(atlas.bitmap, bitmap, 0, 0);
    atlas.bitmap = bitmap;
  }
  const bitmap = createAtlasBitmap(width, height, atlas.bitmap.pixelMode);
  copyBitmapToAtlas({ ...block.bitmap, width, rows: height }, bitmap, 0, 0);
  copyBitmapToAtlas(bitmap, atlas.bitmap, x, y);
  const move = (metrics) => ({ ...metrics, atlasX: metrics.atlasX + x, atlasY: metrics.atlasY + y });
  for (const [glyphId, metrics] of block.glyphs) {
    if (!atlas.glyphs.has(glyphId))
      atlas.glyphs.set(glyphId, move(metrics));
  }
  for (const [constraintWidth, glyphs] of block.glyphsByWidth ?? []) {
    atlas.glyphsByWidth ??= new Map;
    if (!atlas.glyphsByWidth.has(constraintWidth))
      atlas.glyphsByWidth.set(constraintWidth, new Map);
    for (const [glyphId, metrics] of glyphs)
      atlas.glyphsByWidth.get(constraintWidth).set(glyphId, move(metrics));
  }
  return { x, y, width, height, grown, block: { ...block, bitmap } };
}
`,
  },
  {
    original: `    uploaded = true,
    deps
  } = params;`,
    corrected: `    uploaded = true,
    maxTextureSize = null,
    deps
  } = params;`,
  },
  {
    original: `  if (!needsRebuild) {
    for (const glyphId of neededGlyphIds) {
      if (!entry.glyphIds.has(glyphId)) {
        needsRebuild = true;
        break;
      }
    }
  }
  if (!needsRebuild && glyphMeta && glyphMeta.size && isSymbol) {
    const widthMaps = entry.atlas?.glyphsByWidth;
    if (!widthMaps) {
      needsRebuild = true;
    } else {
      for (const [glyphId, meta] of glyphMeta.entries()) {
        const widths = meta.widths ?? new Set([meta.constraintWidth ?? 1]);
        for (const width of widths) {
          if (!widthMaps.get(width)?.has(glyphId)) {
            needsRebuild = true;
            break;
          }
        }
        if (needsRebuild)
          break;
      }
    }
  }
`,
    corrected: `  // Glyphs already tried count as present even without a bitmap (a blank, say),
  // or every frame would try them again.
  const triedWidths = [];
  for (const [glyphId, meta] of isSymbol && glyphMeta || []) {
    for (const width of meta.widths ?? [meta.constraintWidth ?? 1])
      triedWidths.push([glyphId, width * 65536 + glyphId]);
  }
  const missingGlyphIds = new Set;
  if (!needsRebuild) {
    for (const glyphId of neededGlyphIds) {
      if (!entry.glyphIds.has(glyphId))
        missingGlyphIds.add(glyphId);
    }
    for (const [glyphId, key] of triedWidths) {
      if (!entry.atlas.triedWidths?.has(key))
        missingGlyphIds.add(glyphId);
    }
  }
`,
  },
  {
    original: `  if (!uploaded && entry.glyphIds.size > 2 * neededGlyphIds.size)
    needsRebuild = true;
  if (!needsRebuild) {`,
    corrected: `  if (!uploaded && (missingGlyphIds.size > 0 || entry.glyphIds.size > 2 * neededGlyphIds.size))
    needsRebuild = true;
  if (!needsRebuild && missingGlyphIds.size === 0) {`,
  },
  {
    original: `  const union = new Set(uploaded ? entry.glyphIds : []);
  for (const glyphId of neededGlyphIds)
    union.add(glyphId);
  if (union.size === 0) {
    return { rebuilt: false, atlas: null, rgba: null, preferNearest: false };
  }
`,
    corrected: `  if (neededGlyphIds.size === 0) {
    return { rebuilt: false, atlas: null, rgba: null, preferNearest: false };
  }
`,
  },
  {
    original: `  const useCanvasColorAtlas = colorGlyphAtlas;
  let atlas = null;
`,
    corrected: `  const useCanvasColorAtlas = colorGlyphAtlas;
  const atlasMaxRows = Math.max(atlasMaxSize, Math.min(ATLAS_MAX_ROWS, Number(maxTextureSize) || 0));
  const rasterize = (wantedGlyphIds) => {
  let atlas = null;
`,
  },
  {
    original: `      glyphIds: [...union],
`,
    corrected: `      glyphIds: [...wantedGlyphIds],
`,
    occurrences: 3,
  },
  {
    original: `      maxHeight: atlasMaxSize,
      rasterizeGlyph,
`,
    corrected: `      maxHeight: atlasMaxRows,
      rasterizeGlyph,
`,
    occurrences: 2,
  },
  {
    original: `      maxHeight: atlasMaxSize
    });
    atlas = result?.atlas ?? null;
`,
    corrected: `      maxHeight: atlasMaxRows
    });
    atlas = result?.atlas ?? null;
`,
  },
  {
    original: `    atlas = buildAtlas(entry.font, [...union], {`,
    corrected: `    atlas = buildAtlas(entry.font, [...wantedGlyphIds], {`,
  },
  {
    original: `      maxHeight: atlasMaxSize
    });
  }
  if (!atlas || !atlas.bitmap?.width || !atlas.bitmap?.rows) {
    return { rebuilt: false, atlas: null, rgba: null, preferNearest: false };
  }
`,
    corrected: `      maxHeight: atlasMaxRows
    });
  }
  return atlas;
  };
  const block = rasterize(needsRebuild ? neededGlyphIds : missingGlyphIds);
  if (!block || !block.bitmap?.width || !block.bitmap?.rows) {
    return { rebuilt: false, atlas: null, rgba: null, preferNearest: false };
  }
  let atlas = needsRebuild ? block : entry.atlas;
  let added = null;
  if (!needsRebuild && block.glyphs.size > 0) {
    added = addToAtlas(atlas, block, atlasPadding, atlasMaxSize, Math.max(atlasMaxSize, atlas.bitmap.rows));
    if (!added) {
      needsRebuild = true;
      atlas = block;
      const others = [...neededGlyphIds].filter((glyphId) => !missingGlyphIds.has(glyphId));
      const rest = others.length > 0 ? rasterize(others) : null;
      if (rest?.glyphs.size > 0)
        addToAtlas(atlas, rest, atlasPadding, atlasMaxSize, atlasMaxRows);
    }
  }
  if (needsRebuild)
    entry.glyphIds = new Set(neededGlyphIds);
  for (const glyphId of missingGlyphIds)
    entry.glyphIds.add(glyphId);
  atlas.triedWidths ??= new Set;
  for (const [, key] of triedWidths)
    atlas.triedWidths.add(key);
  if (!needsRebuild && !added) {
    return { rebuilt: false, atlas, rgba: null, preferNearest: false };
  }
`,
  },
  {
    original: `  let rgba = atlasBitmapToRGBA(atlas);
  if (!rgba) {
    return { rebuilt: false, atlas: null, rgba: null, preferNearest: false };
  }
  rgba = padAtlasRGBA(rgba, atlas, atlasPadding);
  entry.atlas = atlas;
  entry.glyphIds = union;
`,
    corrected: `  // A caller that names its texture limit also uploads tiles on their own.
  const tile = !needsRebuild && !added.grown && maxTextureSize ? added : null;
  const changed = tile ? tile.block : atlas;
  let rgba = atlasBitmapToRGBA(changed);
  if (!rgba) {
    return { rebuilt: false, atlas: null, rgba: null, preferNearest: false };
  }
  rgba = padAtlasRGBA(rgba, changed, atlasPadding);
  entry.atlas = atlas;
`,
  },
  {
    original: `    rebuilt: true,
    atlas,
    rgba,
    colorGlyphs,
`,
    corrected: `    rebuilt: true,
    atlas,
    rgba,
    tile,
    colorGlyphs,
`,
  },
  {
    original: `      uploaded: Boolean(atlasState),
`,
    corrected: `      uploaded: Boolean(atlasState),
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
`,
  },
  {
    original: `    const preferNearest = built.preferNearest;
    if (atlasState) {
      gl.deleteTexture(atlasState.texture);
    }
`,
    corrected: `    const preferNearest = built.preferNearest;
    if (built.tile) {
      const { x, y, width, height } = built.tile;
      gl.bindTexture(gl.TEXTURE_2D, atlasState.texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      atlasState.colorGlyphs = colorGlyphs;
      continue;
    }
    if (atlasState) {
      gl.deleteTexture(atlasState.texture);
    }
`,
  },
  // The pixels are already a copy of the atlas; another one per upload is waste.
  {
    original: `atlas.bitmap.rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba));`,
    corrected: `atlas.bitmap.rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);`,
  },
];
