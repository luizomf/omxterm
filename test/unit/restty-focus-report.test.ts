import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (
    html: string,
    options: { runScripts: "outside-only"; pretendToBeVisual: boolean },
  ) => { window: Window & typeof globalThis };
};
import { runtimeSection } from "../fixtures/restty-cpr-core-probe";

const source = readFileSync(
  "node_modules/restty/dist/chunk-c0rcpsc5.js",
  "utf8",
);
const section = runtimeSection(
  source,
  "function createLifecycleCanvasHandlers(deps) {",
  "// src/runtime/create-runtime/highlight-terminal-color-utils.ts",
);

const focusIn = "\x1b[I";
const focusOut = "\x1b[O";

function terminal(options: { typingInput: boolean }) {
  const dom = new JSDOM(
    "<canvas></canvas><textarea></textarea><button></button>",
    { runScripts: "outside-only", pretendToBeVisual: true },
  );
  const { document } = dom.window;
  const canvas = document.querySelector("canvas")!;
  const typingInput = document.querySelector("textarea")!;
  const elsewhere = document.querySelector("button")!;
  const sent: string[] = [];
  const state = { focused: false };
  const cleanups: (() => void)[] = [];
  const create = dom.window.eval(
    `${section}\ncreateLifecycleCanvasHandlers`,
  ) as (deps: Record<string, unknown>) => { bindFocusEvents(): void };
  const handlers = create({
    attachCanvasEvents: true,
    getCanvas: () => canvas,
    imeInput: options.typingInput ? typingInput : null,
    setIsFocused: (focused: boolean) => (state.focused = focused),
    markNeedsRender() {},
    resetLastRenderTime() {},
    getInputHandler: () => ({ isFocusReporting: () => true }),
    sendKeyInput: (text: string) => sent.push(text),
    cleanupCanvasFns: cleanups,
  });
  handlers.bindFocusEvents();
  const unbind = () => cleanups.splice(0).forEach((cleanup) => cleanup());
  const rebind = () => {
    unbind();
    handlers.bindFocusEvents();
  };
  const click = () =>
    canvas.dispatchEvent(
      new dom.window.MouseEvent("pointerdown", { bubbles: true }),
    );
  return {
    document,
    typingInput,
    elsewhere,
    sent,
    state,
    click,
    unbind,
    rebind,
  };
}

describe("prepared focus reporting", () => {
  it("reports nothing when a click lands in a terminal that already has focus", () => {
    const { document, typingInput, sent, click } = terminal({
      typingInput: true,
    });
    typingInput.focus();
    sent.length = 0;

    click();

    // The click moves focus from the typing input to the canvas and back.
    // That internal move must not reach the program as focus out and in.
    expect(sent).toEqual([]);
    expect(document.activeElement).toBe(typingInput);
  });

  it("reports one focus-in when a click brings focus from elsewhere", () => {
    const { document, typingInput, elsewhere, sent, click } = terminal({
      typingInput: true,
    });
    elsewhere.focus();

    click();

    expect(sent).toEqual([focusIn]);
    expect(document.activeElement).toBe(typingInput);
  });

  it("still reports focus leaving a canvas without a typing input", () => {
    const { elsewhere, sent, click } = terminal({ typingInput: false });
    elsewhere.focus();

    click();
    elsewhere.focus();

    expect(sent).toEqual([focusIn, focusOut]);
  });

  // The typing input holds focus while the pane is in use, so this is how a
  // pane loses focus to another pane, a dialog or another window. The focused
  // state draws the cursor: filled here, hollow in a pane left behind.
  it("reports focus leaving the typing input and coming straight back to it", () => {
    const { typingInput, elsewhere, sent, state, click } = terminal({
      typingInput: true,
    });
    click();
    expect(state.focused).toBe(true);
    sent.length = 0;

    elsewhere.focus();
    expect(sent).toEqual([focusOut]);
    expect(state.focused).toBe(false);

    typingInput.focus();
    expect(sent).toEqual([focusOut, focusIn]);
    expect(state.focused).toBe(true);
  });

  // Switching windows blurs the typing input with no relatedTarget and leaves
  // it the active element.
  it("reports the window losing and regaining focus", () => {
    const { document, typingInput, sent, click } = terminal({
      typingInput: true,
    });
    click();
    sent.length = 0;
    const { FocusEvent } = document.defaultView!;

    typingInput.dispatchEvent(new FocusEvent("blur"));
    expect(document.activeElement).toBe(typingInput);
    typingInput.dispatchEvent(new FocusEvent("focus"));

    expect(sent).toEqual([focusOut, focusIn]);
  });

  // Replacing the canvas or handing it to another pane binds again.
  it("reports once after binding again, and nothing after cleanup", () => {
    const { typingInput, elsewhere, sent, click, unbind, rebind } = terminal({
      typingInput: true,
    });
    rebind();
    rebind();
    click();
    elsewhere.focus();
    expect(sent).toEqual([focusIn, focusOut]);

    unbind();
    typingInput.focus();
    elsewhere.focus();
    expect(sent).toEqual([focusIn, focusOut]);
  });
});
