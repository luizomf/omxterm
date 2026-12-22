// Creating a context and compiling its shaders is most of what showing a
// released pane costs (#1227). Past the budget one pane releases exactly when
// another is shown, so release() returns its canvas and context instead of
// losing them, and restore() takes them over. Whoever gets a released context
// passes it on or calls free(), which loses it as before. The programs and
// buffers move with it; everything the old pane drew or uploaded goes first,
// since no lost context cleans it up anymore.
export const gpuHandoverCorrections = [
  {
    original: `  function replaceCanvas(keepGlyphs = false) {`,
    corrected: `  function replaceCanvas(keepGlyphs = false, handedCanvas = null) {`,
  },
  {
    original: `    const newCanvas = document.createElement("canvas");
    newCanvas.id = canvas.id;`,
    corrected: `    const newCanvas = handedCanvas ?? document.createElement("canvas");
    newCanvas.removeAttribute("style");
    newCanvas.id = canvas.id;`,
  },
  {
    // A shown pane swaps canvases now, and may already have the typing focus.
    original: `    deps.setIsFocused(typeof document !== "undefined" ? document.activeElement === deps.getCanvas() : true);
    restoreCanvasState();`,
    corrected: `    deps.setIsFocused(typeof document !== "undefined" ? document.activeElement === deps.getCanvas() || Boolean(deps.imeInput) && document.activeElement === deps.imeInput : true);
    restoreCanvasState();`,
  },
  {
    original: `      return false;
    cancelAnimationFrame(internalState.rafId);
    internalState.rafId = 0;
    clearTimeout(internalState.idleTimer);
    internalState.idleTimer = 0;
    const gl = shared.activeState.gl;
    replaceCanvas(true);
    internalState.backend = "none";
    writeState({ activeState: null, currentContextType: null });
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  }
  function restoreRenderer() {`,
    corrected: `      return null;
    cancelAnimationFrame(internalState.rafId);
    internalState.rafId = 0;
    clearTimeout(internalState.idleTimer);
    internalState.idleTimer = 0;
    const canvas = getCanvas();
    const state = shared.activeState;
    const gl = state.gl;
    for (const { texture } of state.glyphAtlases.values())
      gl.deleteTexture(texture);
    replaceCanvas(true);
    internalState.backend = "none";
    writeState({ activeState: null, currentContextType: null });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return {
      canvas,
      state,
      free: () => gl.getExtension("WEBGL_lose_context")?.loseContext()
    };
  }
  function restoreRenderer(handed) {`,
  },
  {
    original: `    if (readState().activeState)
      return true;
    const glState = initWebGL2(getCanvas());
    if (!glState)
      return false;`,
    corrected: `    if (readState().activeState) {
      handed?.free();
      return true;
    }
    const usable = handed && !handed.state.gl.isContextLost();
    if (usable)
      replaceCanvas(true, handed.canvas);
    const glState = usable ? handed.state : initWebGL2(getCanvas());
    if (!glState)
      return false;`,
  },
];
