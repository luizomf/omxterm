// A terminal pane has two focusable parts: the canvas and the typing input that
// takes over from it. Restty listened only to the canvas, so every click sent
// FocusOut then FocusIn under focus reporting (DECSET 1004) as focus passed from
// one to the other, and Claude Code's fullscreen renderer drops its mouse
// selection on FocusOut. A pane or window really losing focus sent nothing,
// because by then the typing input held it.
// Both parts report here, and relatedTarget names the other side of the move:
// between the two nothing is reported, and focus arriving from or leaving to
// anywhere else (another pane, a dialog, another window) is reported once. The
// same moves set the focused state, so a pane left behind draws a hollow cursor.
// In a window left behind the typing input stays the active element, and the
// renderer keeps that pane's cursor filled.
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
      const stillFocused = typeof document !== "undefined" && deps.imeInput ? document.activeElement === deps.imeInput : false;
      deps.setIsFocused(stillFocused);
      deps.markNeedsRender();
      deps.resetLastRenderTime();
      if (!stillFocused && deps.getInputHandler()?.isFocusReporting?.()) {
        deps.sendKeyInput("\\x1B[O", "program");
      }
    };`,
    corrected: `    const typingInput = deps.imeInput;
    const isOwnPart = (target) => !!target && (target === canvas || target === typingInput);
    const focusMoved = (focused, otherSide) => {
      const internal = isOwnPart(otherSide);
      deps.setIsFocused(focused || internal);
      deps.markNeedsRender();
      deps.resetLastRenderTime();
      if (!internal && deps.getInputHandler()?.isFocusReporting?.()) {
        deps.sendKeyInput(focused ? "\\x1B[I" : "\\x1B[O", "program");
      }
    };
    const handleTypingFocus = (event) => focusMoved(true, event.relatedTarget);
    const handleFocus = (event) => {
      focusTypingInput();
      focusMoved(true, event.relatedTarget);
    };
    const handleBlur = (event) => focusMoved(false, event.relatedTarget);`,
  },
  {
    original: `    canvas.addEventListener("focus", handleFocus);
    canvas.addEventListener("blur", handleBlur);
    deps.cleanupCanvasFns.push(() => {
      canvas.removeEventListener("pointerdown", handlePointerFocus);`,
    corrected: `    canvas.addEventListener("focus", handleFocus);
    canvas.addEventListener("blur", handleBlur);
    typingInput?.addEventListener("focus", handleTypingFocus);
    typingInput?.addEventListener("blur", handleBlur);
    deps.cleanupCanvasFns.push(() => {
      typingInput?.removeEventListener("focus", handleTypingFocus);
      typingInput?.removeEventListener("blur", handleBlur);
      canvas.removeEventListener("pointerdown", handlePointerFocus);`,
  },
];
