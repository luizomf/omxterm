import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { inputRoutingCorrections } from "../../scripts/restty-input-routing-corrections.mjs";
import { applicationCursorCorrections } from "../../scripts/restty-application-cursor-corrections.mjs";
import { syntheticBoldCorrections } from "../../scripts/restty-synthetic-bold-corrections.mjs";
import {
  altScreenCorrections,
  bufferTextCorrections,
  risAltScreenCorrections,
  risModeCorrections,
  screenTextCorrections,
} from "../../scripts/restty-buffer-text-corrections.mjs";
import { idleRenderCorrections } from "../../scripts/restty-idle-render-corrections.mjs";
import { idleBlinkCorrections } from "../../scripts/restty-idle-blink-corrections.mjs";
import { attentionOscCorrections } from "../../scripts/restty-attention-osc-corrections.mjs";
import { replyOrderCorrections } from "../../scripts/restty-reply-order-corrections.mjs";
import { keyPressCorrections } from "../../scripts/restty-key-press-corrections.mjs";
import { selectionCorrections } from "../../scripts/restty-selection-corrections.mjs";
import { cff2Corrections } from "../../scripts/restty-cff2-corrections.mjs";
import { promptJumpCorrections } from "../../scripts/restty-prompt-jump-corrections.mjs";
import { commandOutputCorrections } from "../../scripts/restty-command-output-corrections.mjs";
import { gpuReleaseCorrections } from "../../scripts/restty-gpu-release-corrections.mjs";
import { brailleDotCorrections } from "../../scripts/restty-braille-corrections.mjs";
import { glyphAtlasCorrections } from "../../scripts/restty-glyph-atlas-corrections.mjs";
import { syntheticStyleCorrections } from "../../scripts/restty-synthetic-style-corrections.mjs";
import { markPositionCorrections } from "../../scripts/restty-mark-position-corrections.mjs";
import { emojiSequenceCorrections } from "../../scripts/restty-emoji-sequence-corrections.mjs";
import { emojiPresentationCorrections } from "../../scripts/restty-emoji-presentation-corrections.mjs";
import { glyphCacheCorrections } from "../../scripts/restty-glyph-cache-corrections.mjs";
import { gpuHandoverCorrections } from "../../scripts/restty-gpu-handover-corrections.mjs";
import { paneResizeCorrections } from "../../scripts/restty-pane-resize-corrections.mjs";
import { glyphTextureCorrections } from "../../scripts/restty-glyph-texture-corrections.mjs";
import { runInNewContext } from "node:vm";
import { createInputHandler } from "restty/internal";
import { describe, expect, it, vi } from "vitest";
import { runtimeSection } from "../fixtures/restty-cpr-core-probe";

const source = readFileSync(
  "node_modules/restty/dist/chunk-c0rcpsc5.js",
  "utf8",
);
function production<T>(start: string, end: string, name: string): T {
  return runInNewContext(runtimeSection(source, start, end) + `\n${name}`, {
    performance,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: () => 0,
  }) as T;
}
type Factory<T> = (options: Record<string, unknown>) => T;
const makePty = production<
  Factory<{ sendKeyInput(text: string, source?: string): void }>
>(
  "function createPtyInputRuntime(options) {",
  "// src/runtime/create-runtime/interaction-runtime/desktop-word-selection.ts",
  "createPtyInputRuntime",
);
const makePointer = production<
  Factory<(event: Record<string, unknown>) => void>
>(
  "function createPointerUpHandler(options) {",
  "// src/runtime/create-runtime/interaction-runtime/bind-pointer-events.ts",
  "createPointerUpHandler",
);
const bindIme = production<Factory<void>>(
  "function bindImeEvents(options) {",
  "// src/runtime/create-runtime/interaction-runtime/bind-pointer-aux-handlers.ts",
  "bindImeEvents",
);
function harness(claim = true) {
  const local = vi.fn();
  const routed = vi.fn((_text: string) => claim);
  const inputHandler = createInputHandler({ sendReply: local });
  const pty = makePty({
    inputHandler,
    ptyTransport: { isConnected: () => true, sendInput: local },
    runBeforeInputHook: (text: string) => text,
    routeKeyInput: routed,
    shouldClearSelection: () => false,
  });
  return { local, routed, inputHandler, pty };
}

describe("actual prepared final-key routing", () => {
  it("preserves the historical font baseline while isolating synthesis on current routing", () => {
    const hash = (text: string) =>
      createHash("sha256").update(text).digest("hex");
    const reverse = (
      text: string,
      edits: readonly {
        readonly original: string;
        readonly corrected: string;
        readonly occurrences?: number;
      }[],
    ) =>
      edits.reduce((value, { original, corrected, occurrences = 1 }) => {
        expect(value.split(corrected)).toHaveLength(occurrences + 1);
        return value.replaceAll(corrected, original);
      }, text);
    const preEmojiSequence = reverse(source, emojiSequenceCorrections);
    expect(hash(preEmojiSequence)).toBe(
      "f1ba0ceffba76ba4f7ea1d63722b28cd5f28db7ce5aa89b7e7144f9c93b30b44",
    );
    const preMarkPosition = reverse(preEmojiSequence, markPositionCorrections);
    expect(hash(preMarkPosition)).toBe(
      "7342cc3c6aa110b498151aa0f23401b1d9f50d1b000c92063c3ae7e48080c823",
    );
    const preSyntheticStyle = reverse(
      reverse(preMarkPosition, emojiPresentationCorrections),
      syntheticStyleCorrections,
    );
    expect(hash(preSyntheticStyle)).toBe(
      "115ac82e7f165ca00f948d6aa71da7ba1f1f9df2bfa92534644d4af571e04d5a",
    );
    const preGlyphAtlas = reverse(preSyntheticStyle, glyphAtlasCorrections);
    expect(hash(preGlyphAtlas)).toBe(
      "64ea86e36338adc797cf0278bd62cddab35a6018cfd04e39aaa8cdcc03e3ac29",
    );
    const preBrailleDot = reverse(preGlyphAtlas, brailleDotCorrections);
    expect(hash(preBrailleDot)).toBe(
      "e81b52a414a2e6411a88d309a29479b021ee9f28d7a2f2abd5cc1244c2a7b9f5",
    );
    const prePaneResize = reverse(
      reverse(preBrailleDot, glyphTextureCorrections),
      paneResizeCorrections,
    );
    expect(hash(prePaneResize)).toBe(
      "cc81c8efa0541146a54ce3a1c6f2d9d200975a02408e1da3742316f2ea450ad8",
    );
    const preGpuHandover = reverse(prePaneResize, gpuHandoverCorrections);
    expect(hash(preGpuHandover)).toBe(
      "fdbcb6aeaad73e39b30a3914d22430cae8eb688fd2b595fd9e3e09efe005ed0a",
    );
    const preGlyphCache = reverse(preGpuHandover, glyphCacheCorrections);
    expect(hash(preGlyphCache)).toBe(
      "a13b40d0a5ad2e1449b097004c0e1d20f0ca90854d3db0d5fdb8ddc5d98f52ba",
    );
    const preGpuRelease = reverse(preGlyphCache, gpuReleaseCorrections);
    expect(hash(preGpuRelease)).toBe(
      "735bcf064ba7c7e1e0cadc8b2f70e6c6c1e3c2c09881377e54d55dc4d5a314d3",
    );
    const preCommandOutput = reverse(preGpuRelease, commandOutputCorrections);
    expect(hash(preCommandOutput)).toBe(
      "599f4c483ab13a414aac4ae94f0a60436c4a763bd11ce72c98f0a8703b3d7838",
    );
    const prePromptJump = reverse(preCommandOutput, promptJumpCorrections);
    expect(hash(prePromptJump)).toBe(
      "5b89db17bcc3274adfb8b57a426df4cd8fcc84671c0d0f8b2abfe22f470d8ca8",
    );
    const preCff2 = reverse(prePromptJump, cff2Corrections);
    expect(hash(preCff2)).toBe(
      "1a067f98ac1905611f51d186a95bae144c496174a6aa0f5de4ddea591608f533",
    );
    const preRisMode = reverse(preCff2, risModeCorrections);
    expect(hash(preRisMode)).toBe(
      "3cdffe590dff2c420f41841fbe6aacdc4cad94e60ba927c6610514965db4c83c",
    );
    const preRisAltScreen = reverse(preRisMode, risAltScreenCorrections);
    expect(hash(preRisAltScreen)).toBe(
      "76c74a23600aa3cc0e442ad95443e15a7118864e578513885e9d2da739e83222",
    );
    const preSelection = reverse(preRisAltScreen, selectionCorrections);
    expect(hash(preSelection)).toBe(
      "eee63b0f502ea478e43d10d35a7df0d12243c223be341e85603fe047afcbabe8",
    );
    const preAltScreen = reverse(preSelection, altScreenCorrections);
    expect(hash(preAltScreen)).toBe(
      "2dea1f31028c175bf08139bdc0f716c00f763ba602968f1fb43f4a6883fafdaa",
    );
    const preScreenText = reverse(preAltScreen, screenTextCorrections);
    expect(hash(preScreenText)).toBe(
      "4844f09bedb93e16f94d336e6ea24def7e5c93964720f5282f74596ca93b8321",
    );
    const preKeyPress = reverse(preScreenText, keyPressCorrections);
    expect(hash(preKeyPress)).toBe(
      "db5dc2e02fc4529f9f01b2444557619914c87b0c6fdd3a49fc15bccdad110b3c",
    );
    const preReplyOrder = reverse(preKeyPress, replyOrderCorrections);
    expect(hash(preReplyOrder)).toBe(
      "056d91bbc23901c0bf57d1584bf53502fdd9c25b9f4ce6a3b34ccd7577b83faf",
    );
    const preAttention = reverse(preReplyOrder, attentionOscCorrections);
    expect(hash(preAttention)).toBe(
      "3194723adecac1901096c384e9a9687fcf0c979dab64fcae22886353354facff",
    );
    const preBlink = reverse(preAttention, idleBlinkCorrections);
    expect(hash(preBlink)).toBe(
      "a20cb57ea8e2b248398a47b5235db207c36ee6f6920e129757bf1f878d655f3c",
    );
    const preIdle = reverse(preBlink, idleRenderCorrections);
    expect(hash(preIdle)).toBe(
      "70374576b1af5b36f3f06d654856555f8fa0f3548c4d45e5e4bdcb94992794cf",
    );
    const preExport = reverse(preIdle, bufferTextCorrections);
    expect(hash(preExport)).toBe(
      "7cbe4d0fe281a9c221ee88342e7f76fd35f1f285fe5b7eace402c059772a44e7",
    );
    const routingBaseline = reverse(preExport, applicationCursorCorrections);
    expect(hash(routingBaseline)).toBe(
      "e0ca1593ded32df536777fba23b835fafd7993680b6e550958fe0ac6c8e4b7df",
    );
    const prior = reverse(routingBaseline, inputRoutingCorrections);
    expect(hash(prior)).toBe(
      "f15c6c25cb2efb879b5a00b09640fcdb2d364c8d566237ff5d0ae63975bb3e44",
    );
    const historicalControl = reverse(prior, syntheticBoldCorrections);
    expect(hash(historicalControl)).toBe(
      "b4112dacd54853f78333a3d5d65f8a87825b1ff45adb53cbfb45726b58a83625",
    );
    const currentControl = reverse(routingBaseline, syntheticBoldCorrections);
    expect(hash(currentControl)).toBe(
      "20a8fc66883c87c5832e4a8054919ad901be1e538cadead3a775bd86c9abceb6",
    );
    expect(reverse(currentControl, inputRoutingCorrections)).toBe(
      historicalControl,
    );
  });
  it("claims only final mapped key bytes, or preserves ordinary local delivery", () => {
    const f = harness();
    // This Kitty-shaped input is mapped to ordinary Enter by the real encoder.
    f.pty.sendKeyInput("\u001b[13u");
    f.pty.sendKeyInput("á");
    f.pty.sendKeyInput("\u001b[A");
    f.pty.sendKeyInput("\u001b[97;1:2u");
    f.pty.sendKeyInput("\u001b[97;1:3u");
    expect(f.routed.mock.calls.map(([text]) => text)).toEqual([
      "\r",
      "á",
      "\u001b[A",
      "\u001b[97;1:2u",
      "\u001b[97;1:3u",
    ]);
    expect(f.local).not.toHaveBeenCalled();
    f.pty.sendKeyInput("\u001b[I", "program");
    expect(f.local).toHaveBeenCalledWith("\u001b[I");
    const ordinary = harness(false);
    ordinary.pty.sendKeyInput("\u001b[13u");
    expect(ordinary.local).toHaveBeenCalledExactlyOnceWith("\r");
  });

  it("keeps actual OSC133 prompt-click reports source-local", () => {
    const f = harness();
    f.inputHandler.filterOutput(
      "\u001b]133;A;click_events=1\u0007\u001b]133;B\u0007",
    );
    expect(f.inputHandler.isPromptClickEventsEnabled()).toBe(true);
    const pointer = makePointer({
      inputHandler: f.inputHandler,
      sendKeyInput: f.pty.sendKeyInput,
      isTouchPointer: () => false,
      normalizeSelectionCell: (cell: unknown) => cell,
      positionToCell: () => ({ row: 1, col: 3 }),
      selectionState: { active: false, dragging: false },
      desktopSelectionState: {},
      shouldRoutePointerToAppMouse: () => false,
      updateLinkHover: () => {},
      linkState: {},
    });
    pointer({ button: 0, pointerId: 1, preventDefault() {} });
    expect(f.local).toHaveBeenCalledExactlyOnceWith("\u001b[<0;4;2M");
    expect(f.routed).not.toHaveBeenCalled();
  });

  it("notifies empty DOM paste before filtering and preserves one composition commit", () => {
    const listeners = new Map<
      string,
      (event: Record<string, unknown>) => void
    >();
    const input = {
      value: "",
      addEventListener: (
        name: string,
        fn: (event: Record<string, unknown>) => void,
      ) => listeners.set(name, fn),
      removeEventListener() {},
    };
    const gestures = vi.fn();
    const keys = vi.fn();
    const payload = vi.fn();
    bindIme({
      bindOptions: {
        inputHandler: createInputHandler(),
        sendKeyInput: keys,
        onPasteGesture: gestures,
        sendPasteText: vi.fn(),
        sendPastePayloadFromDataTransfer: payload,
        getLastKeydownSeq: () => "",
        getLastKeydownSeqAt: () => 0,
        keydownBeforeinputDedupeMs: 80,
      },
      imeInput: input,
      imeState: { composing: false },
      cleanupCanvasFns: [],
      getWasmReady: () => true,
      getWasmHandle: () => 1,
      setPreedit() {},
      syncImeSelection() {},
    });
    listeners.get("paste")!({ preventDefault() {} });
    listeners.get("beforeinput")!({
      inputType: "insertFromPaste",
      preventDefault() {},
    });
    expect(gestures).toHaveBeenCalledTimes(2);
    expect(gestures.mock.invocationCallOrder[0]).toBeLessThan(
      payload.mock.invocationCallOrder[0]!,
    );
    listeners.get("compositionstart")!({});
    listeners.get("compositionend")!({ data: "é" });
    expect(keys).toHaveBeenCalledExactlyOnceWith("é");
  });
});
