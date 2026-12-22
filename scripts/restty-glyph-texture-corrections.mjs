// A zoom or font change rebuilds every glyph atlas. The map holding the old
// textures was dropped without deleting them, which left their GPU memory to
// garbage collection for as long as the context lives.
export const glyphTextureCorrections = [
  {
    original: `function createFontManagerState2() {`,
    corrected: `function dropGlyphAtlases(state) {
  if (!state?.glyphAtlases)
    return;
  if ("gl" in state) {
    for (const { texture } of state.glyphAtlases.values())
      state.gl.deleteTexture(texture);
  }
  state.glyphAtlases = new Map;
}
function createFontManagerState2() {`,
  },
  {
    original: `      const activeState = getActiveState();
      if (activeState && activeState.glyphAtlases) {
        activeState.glyphAtlases = new Map;
      }
    }
    Object.assign(gridState,`,
    corrected: `      dropGlyphAtlases(getActiveState());
    }
    Object.assign(gridState,`,
  },
  {
    original: `    if (activeState && activeState.glyphAtlases) {
      activeState.glyphAtlases = new Map;
    }
    updateGrid();
    wasm?.renderUpdate?.(wasmHandle);`,
    corrected: `    dropGlyphAtlases(activeState);
    updateGrid();
    wasm?.renderUpdate?.(wasmHandle);`,
  },
  {
    original: `    if (activeState?.glyphAtlases) {
      activeState.glyphAtlases.clear();
    }
  }`,
    corrected: `    dropGlyphAtlases(activeState);
  }`,
  },
  {
    original: `    if (activeState?.glyphAtlases) {
      activeState.glyphAtlases = new Map;
    }
    invalidateRender();`,
    corrected: `    dropGlyphAtlases(activeState);
    invalidateRender();`,
  },
  {
    original: `        if (activeState && activeState.glyphAtlases) {
          activeState.glyphAtlases = new Map;
        }
        updateGrid();`,
    corrected: `        dropGlyphAtlases(activeState);
        updateGrid();`,
  },
];
