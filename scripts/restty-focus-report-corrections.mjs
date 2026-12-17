// Every pointerdown runs focusTypingInput, which focuses the canvas and then
// moves focus to the typing input. Restty reported both halves of that internal
// move under focus reporting (DECSET 1004): FocusOut from the canvas blur, read
// before activeElement changes, then FocusIn from the canvas focus. A program
// that tracks focus saw the terminal lose focus on every click, and Claude
// Code's fullscreen renderer drops its mouse selection on FocusOut.
// relatedTarget names the other side of the move: focus that only moves
// between the canvas and its own typing input never leaves the terminal, so
// neither side is reported. Focus arriving from or leaving to anywhere else
// still reports as before.
export const focusReportCorrections = [
  {
    original: `    const handleFocus = () => {
      deps.setIsFocused(true);
      focusTypingInput();
      deps.markNeedsRender();
      deps.resetLastRenderTime();
      if (deps.getInputHandler()?.isFocusReporting?.()) {
        deps.sendKeyInput("\\x1B[I", "program");
      }
    };
    const handleBlur = () => {
      const stillFocused = typeof document !== "undefined" && deps.imeInput ? document.activeElement === deps.imeInput : false;`,
    corrected: `    const isTypingInput = (target) => !!deps.imeInput && target === deps.imeInput;
    const handleFocus = (event) => {
      deps.setIsFocused(true);
      focusTypingInput();
      deps.markNeedsRender();
      deps.resetLastRenderTime();
      if (!isTypingInput(event?.relatedTarget) && deps.getInputHandler()?.isFocusReporting?.()) {
        deps.sendKeyInput("\\x1B[I", "program");
      }
    };
    const handleBlur = (event) => {
      const stillFocused = typeof document !== "undefined" && deps.imeInput ? document.activeElement === deps.imeInput || isTypingInput(event?.relatedTarget) : false;`,
  },
];
