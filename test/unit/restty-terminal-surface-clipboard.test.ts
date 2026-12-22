// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PatchedResttyConfig,
  PatchedResttyPane,
} from "../../src/terminal-surface/restty-runtime-contract";
import type { TerminalSessionHandlers } from "../../src/terminal-surface/terminal-session-adapter";
import { DEFAULT_TERMINAL_THEME } from "../../src/shared/terminal-theme";
import { bindResttyMouse } from "../fixtures/restty-pointer-routing";

const configuration = {
  appearance: { fontSize: 16, lineHeight: 1, ligatures: true },
  padding: { top: 0, right: 8, bottom: 8, left: 8 },
  scrollbackLines: 10_000,
  optionKeyMode: "none" as const,
  theme: DEFAULT_TERMINAL_THEME,
};

const harness = vi.hoisted(() => {
  class FakeRestty {
    static instances: FakeRestty[] = [];
    readonly canvas = document.createElement("canvas");
    readonly destroy = vi.fn();
    readonly getSelectionText = vi.fn(() => this.selection);
    readonly selectAll = vi.fn(() => true);
    readonly scrollToPrompt = vi.fn();
    readonly getBufferText = vi.fn(() => "scrollback\nscreen");
    readonly isSearchOpen = vi.fn(() => false);
    readonly setSearchUiStyleOptions = vi.fn();
    selection = "";
    bracketedPaste = false;
    readonly pane = {
      container: document.createElement("div"),
      clearSearch: vi.fn(),
      runtime: {
        events: { subscribe: () => () => undefined },
        lifecycle: { init: async () => undefined, state: () => "ready" },
        render: {
          getBackend: () => "webgl2",
          refresh: vi.fn(),
          release: () => null,
          restore: () => true,
        },
        io: {
          connectPty: () => {
            const transport = this.services().ptyTransport;
            void transport.connect({ url: "", callbacks: { onData: vi.fn() } });
          },
        },
        interaction: {
          focus: vi.fn(),
          getSelectionText: this.getSelectionText,
          getBufferText: this.getBufferText,
          getScreenText: vi.fn(() => ""),
          getVisibleLinkAtClientPoint: vi.fn(() => ({
            id: "visible-1",
            url: "https://example.test",
            cells: [1, 2],
          })),
          setVisibleLinkHover: vi.fn(),
          selectAll: this.selectAll,
          scrollToBottom: vi.fn(),
          scrollToPrompt: this.scrollToPrompt,
          getLastCommandOutput: vi.fn(() => ""),
          updateSize: vi.fn(),
        },
        terminal: {
          applyTheme: vi.fn(),
          isBracketedPasteEnabled: () => this.bracketedPaste,
          encodeKeyPress: vi.fn(() => ""),
          isAltScreen: vi.fn(() => false),
          setFonts: vi.fn(async () => {}),
          setFontSize: vi.fn(),
          setLigatures: vi.fn(),
          setOptionKeyMode: vi.fn(),
          setScrollbackLines: vi.fn(),
        },
      },
    } satisfies PatchedResttyPane;

    constructor(readonly options: PatchedResttyConfig) {
      this.pane.container.append(this.canvas);
      options.root.append(this.pane.container);
      FakeRestty.instances.push(this);
    }

    getActivePane() {
      return this.pane;
    }

    services() {
      return this.options.services;
    }
  }
  return { FakeRestty };
});

vi.mock("restty", () => ({ Restty: harness.FakeRestty }));
vi.mock("../../assets/fonts/JetBrainsMonoNerdFontMono-Regular.ttf", () => ({
  default: new Uint8Array([0, 1, 2, 3]),
}));

function createHarness() {
  let handlers: TerminalSessionHandlers | undefined;
  const adapter = {
    start: vi.fn(async (next: TerminalSessionHandlers) => {
      handlers = next;
    }),
    write: vi.fn(),
    resize: vi.fn(),
    close: vi.fn(),
  };
  const clipboard = {
    writeText: vi.fn(async () => undefined),
    readText: vi.fn(async () => ""),
    confirmPaste: vi.fn(async () => false),
    requestContextMenu: vi.fn(),
  };
  return { adapter, clipboard, handlers: () => handlers! };
}

async function mount(
  harnessOptions = createHarness(),
  options: Record<string, unknown> = {},
) {
  const { mountResttyTerminalSurface } =
    await import("../../src/terminal-surface/restty-terminal-surface");
  const container = document.createElement("main");
  const surface = await mountResttyTerminalSurface(
    container,
    harnessOptions.adapter,
    { clipboard: harnessOptions.clipboard, ...options },
  );
  return {
    ...harnessOptions,
    container,
    surface,
    restty: harness.FakeRestty.instances.at(-1)!,
  };
}

beforeEach(() => {
  harness.FakeRestty.instances.length = 0;
});

describe("Restty clipboard actions", () => {
  it("reports a failed selection read and allows a later copy", async () => {
    const onClipboardError = vi.fn();
    const value = await mount(createHarness(), { onClipboardError });
    value.restty.getSelectionText.mockImplementationOnce(() => {
      throw new Error("selection read failed");
    });

    await expect(value.surface.copy()).resolves.toBeUndefined();

    expect(onClipboardError).toHaveBeenCalledExactlyOnceWith();
    expect(value.clipboard.writeText).not.toHaveBeenCalled();

    value.restty.selection = "selected text";
    await value.surface.copy();
    expect(value.clipboard.writeText).toHaveBeenCalledExactlyOnceWith(
      "selected text",
    );
    expect(onClipboardError).toHaveBeenCalledOnce();
    value.surface.dispose();
  });

  it("notifies semantic admission before clipboard reads or empty injection", async () => {
    const semantic = vi.fn();
    const route = vi.fn(() => true);
    const value = await mount(createHarness(), {
      onSemanticInput: semantic,
      routeKeyInput: route,
    });
    value.clipboard.readText.mockImplementation(async () => {
      expect(semantic).toHaveBeenCalledOnce();
      return "";
    });
    await value.surface.paste();
    await value.surface.inject("", { submit: true });
    expect(semantic).toHaveBeenCalledTimes(2);
    const services = value.restty.services();
    services.onPasteGesture();
    expect(semantic).toHaveBeenCalledTimes(3);
    expect(services.routeKeyInput("x")).toBe(true);
    expect(route).toHaveBeenCalledExactlyOnceWith("x");
    value.surface.dispose();
    services.onPasteGesture();
    services.routeKeyInput("late");
    expect(semantic).toHaveBeenCalledTimes(3);
    expect(route).toHaveBeenCalledOnce();
  });

  it("reveals accepted input but not focus, replies, empty input or rejected paste", async () => {
    const value = await mount();
    const reveal = value.restty.pane.runtime.interaction.scrollToBottom;
    const services = value.restty.services();
    services.beforeInput({ text: "\u001b[I", source: "program" });
    services.beforeInput({ text: "", source: "key" });
    services.ptyTransport.sendInput("\u001b[1;1R");
    value.surface.focus();
    value.clipboard.confirmPaste.mockResolvedValue(false);
    await value.surface.inject("one\ntwo");
    expect(reveal).not.toHaveBeenCalled();
    services.beforeInput({ text: "x", source: "key" });
    expect(reveal).toHaveBeenCalledOnce();
    await value.surface.inject("accepted");
    expect(reveal).toHaveBeenCalledTimes(2);
    value.surface.dispose();
  });

  it("preserves protected untracked injection without appending Enter", async () => {
    const value = await mount();
    const path = "'/root/a \\'quote\\'\nname'";
    value.clipboard.confirmPaste.mockResolvedValueOnce(false);
    await value.surface.inject(path);
    expect(value.adapter.write).not.toHaveBeenCalled();
    value.clipboard.confirmPaste.mockResolvedValueOnce(true);
    await value.surface.inject(path);
    expect(value.adapter.write).toHaveBeenCalledExactlyOnceWith(path);
    value.adapter.write.mockClear();
    value.restty.bracketedPaste = true;
    await value.surface.inject(path);
    expect(value.adapter.write).toHaveBeenCalledExactlyOnceWith(
      `\u001b[200~${path}\u001b[201~`,
    );
    value.surface.dispose();
  });

  it("clears modified-hover decoration on output, geometry change, and disposal", async () => {
    const value = await mount(createHarness(), { onExternalLink: vi.fn() });
    const hover = value.restty.pane.runtime.interaction.setVisibleLinkHover;
    value.restty.canvas.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerId: 1,
        clientX: 10,
        clientY: 10,
        ctrlKey: true,
      }),
    );
    expect(hover).toHaveBeenLastCalledWith([1, 2]);

    value.handlers().onOutput("changed");
    expect(hover).toHaveBeenLastCalledWith(null);
    value.restty.canvas.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerId: 1,
        clientX: 10,
        clientY: 10,
        ctrlKey: true,
      }),
    );
    value.surface.zoom("in");
    expect(hover).toHaveBeenLastCalledWith(null);

    value.surface.dispose();
    expect(hover).toHaveBeenLastCalledWith(null);
  });

  it("copies only explicit nonempty selection and routes selection/context actions", async () => {
    const value = await mount();
    await value.surface.copy();
    value.restty.selection = "selected text";
    await value.surface.copy();
    value.surface.selectAll();
    const menu = new MouseEvent("contextmenu", { cancelable: true });
    value.container.dispatchEvent(menu);

    expect(value.clipboard.writeText).toHaveBeenCalledExactlyOnceWith(
      "selected text",
    );
    expect(value.restty.selectAll).toHaveBeenCalledOnce();
    expect(menu.defaultPrevented).toBe(true);
    expect(value.clipboard.requestContextMenu).toHaveBeenCalledExactlyOnceWith({
      target: "terminal",
      hasSelection: true,
    });
    value.restty.selection = "";
    value.container.dispatchEvent(
      new MouseEvent("contextmenu", { cancelable: true }),
    );
    expect(value.clipboard.requestContextMenu).toHaveBeenLastCalledWith({
      target: "terminal",
      hasSelection: false,
    });
    value.restty.getSelectionText.mockImplementationOnce(() => {
      throw new Error("core read failed");
    });
    value.container.dispatchEvent(
      new MouseEvent("contextmenu", { cancelable: true }),
    );
    expect(value.clipboard.requestContextMenu).toHaveBeenCalledTimes(3);
    expect(value.clipboard.requestContextMenu).toHaveBeenLastCalledWith({
      target: "terminal",
      hasSelection: false,
    });
    const search = document.createElement("div");
    search.setAttribute("role", "search");
    const query = document.createElement("input");
    search.append(query);
    value.container.append(search);
    query.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
    expect(value.clipboard.requestContextMenu).toHaveBeenLastCalledWith({
      target: "field",
    });
    value.surface.dispose();
  });
});

describe("Restty terminal context-menu policy", () => {
  it("preserves enabled eligibility and real right-button bytes independently of the live menu policy", async () => {
    const focus = vi.fn();
    const value = await mount(createHarness(), { onContextMenu: focus });
    const routing = bindResttyMouse(value.restty.canvas, (data) => {
      value.restty.services().ptyTransport.sendInput(data);
    });
    let inheritedCancellation = false;
    value.restty.canvas.addEventListener("contextmenu", (event) => {
      inheritedCancellation = event.defaultPrevented;
    });
    const gesture = (
      mode: boolean,
      enabled: boolean | undefined,
      shiftKey = false,
    ) => {
      value.surface.applyConfiguration({
        ...configuration,
        ...(enabled === undefined ? {} : { contextMenuEnabled: enabled }),
      });
      routing.input.filterOutput(
        mode ? "\u001b[?1000h\u001b[?1006h" : "\u001b[?1000l",
      );
      value.adapter.write.mockClear();
      value.clipboard.requestContextMenu.mockClear();
      for (const type of ["pointerdown", "pointerup"])
        value.restty.canvas.dispatchEvent(
          new PointerEvent(type, {
            button: 2,
            pointerId: 1,
            pointerType: "mouse",
            shiftKey,
            bubbles: true,
            cancelable: true,
          }),
        );
      const menu = new MouseEvent("contextmenu", {
        button: 2,
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      value.restty.canvas.dispatchEvent(menu);
      expect(menu.defaultPrevented).toBe(true);
      expect(inheritedCancellation).toBe(mode && !shiftKey);
      expect(value.clipboard.requestContextMenu).toHaveBeenCalledTimes(
        enabled === false ? 0 : 1,
      );
      expect(value.adapter.write.mock.calls.flat()).toEqual(
        mode && !shiftKey ? ["\u001b[<2;5;3M", "\u001b[<2;5;3m"] : [],
      );
    };
    // Omitted/true must still open after Restty already cancelled the event.
    for (const mode of [false, true])
      for (const enabled of [undefined, false, true]) gesture(mode, enabled);
    gesture(true, false, true); // No new Shift menu exception or mouse override.
    gesture(true, true, true); // Enabled Shift retains its ordinary menu.
    expect(focus).toHaveBeenCalledTimes(8);
    expect(value.adapter.start).toHaveBeenCalledOnce();
    expect(value.adapter.close).not.toHaveBeenCalled();
    expect(value.restty.destroy).not.toHaveBeenCalled();
    routing.dispose();
    value.surface.dispose();
  });

  it("suppresses content and padding for every modifier and keyboard origin but retains the search query menu", async () => {
    const focus = vi.fn();
    const value = await mount(createHarness(), {
      contextMenuEnabled: false,
      onContextMenu: focus,
    });
    const dispatch = (target: HTMLElement, init: MouseEventInit = {}) => {
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        ...init,
      });
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    for (let modifiers = 0; modifiers < 16; modifiers++)
      for (const target of [value.container, value.restty.canvas])
        dispatch(target, {
          button: 2,
          shiftKey: !!(modifiers & 1),
          ctrlKey: !!(modifiers & 2),
          altKey: !!(modifiers & 4),
          metaKey: !!(modifiers & 8),
        });
    // A plain Event has no pointer/button coordinates: do not guess origin.
    const keyboard = new Event("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    value.container.dispatchEvent(keyboard);
    expect(keyboard.defaultPrevented).toBe(true);
    expect(focus).toHaveBeenCalledTimes(33);
    expect(value.clipboard.requestContextMenu).not.toHaveBeenCalled();
    const search = document.createElement("div");
    search.setAttribute("role", "search");
    const query = document.createElement("input");
    search.append(query);
    value.container.append(search);
    dispatch(query);
    expect(value.clipboard.requestContextMenu).toHaveBeenCalledOnce();
    // Search chrome is not the query editor.
    dispatch(search);
    expect(value.clipboard.requestContextMenu).toHaveBeenCalledOnce();
    value.restty.selection = "still copyable";
    await value.surface.copy();
    value.restty.services().onOsc(52, "c;aGVsbG8=");
    expect(value.clipboard.writeText.mock.calls.flat()).toEqual([
      "still copyable",
      "hello",
    ]);
    expect(value.adapter.write).not.toHaveBeenCalled();
    value.surface.dispose();
    const retired = new Event("contextmenu", { cancelable: true });
    value.container.dispatchEvent(retired);
    expect(retired.defaultPrevented).toBe(false);
    expect(value.clipboard.requestContextMenu).toHaveBeenCalledOnce();
  });
});

describe("Restty Protected Paste", () => {
  it("tracks only path injection through the existing confirmation and bracketed-paste owner", async () => {
    const value = createHarness();
    const tracked = vi.fn(async () => "accepted" as const);
    Object.assign(value.adapter, { writeTracked: tracked });
    value.clipboard.confirmPaste.mockResolvedValue(true);
    const onSemanticInput = vi.fn();
    const mounted = await mount(value, { onSemanticInput });

    expect(await mounted.surface.injectTracked!("'/tmp/a\nb'")).toBe(true);
    expect(value.clipboard.confirmPaste).toHaveBeenCalledOnce();
    expect(tracked).toHaveBeenCalledExactlyOnceWith("'/tmp/a\nb'");
    mounted.restty.bracketedPaste = true;
    expect(await mounted.surface.injectTracked!("'/tmp/file'")).toBe(true);
    expect(tracked).toHaveBeenLastCalledWith(
      "\u001b[200~'/tmp/file'\u001b[201~",
    );
    expect(onSemanticInput).toHaveBeenCalledTimes(2);
    expect(value.adapter.write).not.toHaveBeenCalled();
    expect(value.clipboard.readText).not.toHaveBeenCalled();
    expect(tracked.mock.calls.flat()).not.toContain("\r");
    mounted.surface.dispose();
  });

  it("fails closed when a mounted adapter has no tracked receipt", async () => {
    const mounted = await mount();
    expect(await mounted.surface.injectTracked!("'/tmp/file'")).toBe(false);
    expect(mounted.adapter.write).not.toHaveBeenCalled();
    mounted.surface.dispose();
  });

  it("reads export text without selecting or clearing anything", async () => {
    const value = await mount();
    value.restty.selection = "selected 日本語";

    expect(value.surface.exportText("selection")).toBe("selected 日本語");
    expect(value.surface.exportText("content")).toBe("scrollback\nscreen");
    expect(value.restty.selectAll).not.toHaveBeenCalled();
    expect(value.restty.getSelectionText).toHaveBeenCalled();
    expect(value.restty.selection).toBe("selected 日本語");

    value.surface.dispose();
    expect(value.surface.exportText("content")).toBe("");
  });

  it("diverts native paste asynchronously while ordinary keyboard input stays direct", async () => {
    let decide: ((approved: boolean) => void) | undefined;
    const value = createHarness();
    value.clipboard.confirmPaste.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          decide = resolve;
        }),
    );
    const mounted = await mount(value);
    const services = mounted.restty.services();

    expect(
      services.beforeInput({ text: "one\ntwo", source: "paste" }),
    ).toBeNull();
    await vi.waitFor(() =>
      expect(mounted.clipboard.confirmPaste).toHaveBeenCalledOnce(),
    );
    expect(services.beforeInput({ text: "x", source: "key" })).toBe("x");
    services.ptyTransport.sendInput("x");
    expect(mounted.adapter.write.mock.calls.flat()).toEqual(["x"]);

    mounted.restty.bracketedPaste = true;
    decide!(true);
    await vi.waitFor(() =>
      expect(mounted.adapter.write.mock.calls.flat().join("")).toBe(
        "x\u001b[200~one\ntwo\u001b[201~",
      ),
    );
    mounted.surface.dispose();
  });

  it("preserves paste request order when clipboard reads resolve out of order", async () => {
    const reads: Array<(text: string) => void> = [];
    const value = createHarness();
    value.clipboard.readText.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          reads.push(resolve);
        }),
    );
    const mounted = await mount(value);

    const first = mounted.surface.paste();
    const second = mounted.surface.paste();
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    reads[1]!("second");
    expect(mounted.adapter.write).not.toHaveBeenCalled();
    reads[0]!("first");

    await expect(Promise.all([first, second])).resolves.toEqual([
      undefined,
      undefined,
    ]);
    expect(mounted.adapter.write.mock.calls.flat().join("")).toBe(
      "firstsecond",
    );
    mounted.surface.dispose();
  });

  it("serializes two pastes, cancellation, and current-mode decisions", async () => {
    const decisions: Array<(approved: boolean) => void> = [];
    const value = createHarness();
    value.clipboard.confirmPaste.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          decisions.push(resolve);
        }),
    );
    const mounted = await mount(value);
    const beforeInput = mounted.restty.services().beforeInput;

    beforeInput({ text: "cancelled\n", source: "paste" });
    beforeInput({ text: "second\n", source: "paste" });
    await vi.waitFor(() => expect(decisions).toHaveLength(1));
    decisions.shift()!(false);
    await vi.waitFor(() => expect(decisions).toHaveLength(1));
    mounted.restty.bracketedPaste = true;
    decisions.shift()!(true);

    await vi.waitFor(() =>
      expect(mounted.adapter.write.mock.calls.flat().join("")).toBe(
        "\u001b[200~second\n\u001b[201~",
      ),
    );
    mounted.surface.dispose();
  });

  it("drops rejection/disposal work and stops chunks before snippet Enter", async () => {
    let decide: ((approved: boolean) => void) | undefined;
    const onClipboardError = vi.fn();
    const value = createHarness();
    value.clipboard.confirmPaste
      .mockRejectedValueOnce(new Error("dialog failed"))
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            decide = resolve;
          }),
      );
    const mounted = await mount(value, { onClipboardError });
    const beforeInput = mounted.restty.services().beforeInput;

    beforeInput({ text: "rejected\n", source: "paste" });
    await vi.waitFor(() => expect(onClipboardError).toHaveBeenCalledOnce());
    beforeInput({ text: "disposed\n", source: "paste" });
    await vi.waitFor(() => expect(decide).toBeTypeOf("function"));
    mounted.surface.dispose();
    decide!(true);
    await Promise.resolve();
    expect(mounted.adapter.write).not.toHaveBeenCalled();

    const second = await mount();
    second.restty.bracketedPaste = true;
    second.adapter.write.mockImplementationOnce(() => second.surface.dispose());
    await second.surface.inject(`first\n${"🙂".repeat(40_000)}`, {
      submit: true,
    });
    expect(second.adapter.write).toHaveBeenCalledOnce();
    expect(second.adapter.write.mock.calls.flat().join("")).not.toContain("\r");
  });

  it("refuses an embedded paste terminator before any bytes or Run Enter", async () => {
    const onClipboardError = vi.fn();
    const mounted = await mount(createHarness(), { onClipboardError });
    mounted.restty.bracketedPaste = true;
    const text = "before\u001b[201~inside\u0000\u0003after";

    await mounted.surface.inject(text, { submit: true });

    expect(mounted.adapter.write).not.toHaveBeenCalled();
    expect(mounted.clipboard.confirmPaste).not.toHaveBeenCalled();
    expect(onClipboardError).toHaveBeenCalledOnce();
    mounted.surface.dispose();
  });

  it("submits after bracketed delivery and accepts only valid parsed OSC writes", async () => {
    const mounted = await mount();
    mounted.restty.bracketedPaste = true;
    await mounted.surface.inject("one\ntwo", { submit: true });
    mounted.restty.services().onOsc(52, "c;aGVsbG8=");
    mounted.restty.services().onOsc(52, "c;?");
    mounted.restty.services().onOsc(8, "c;aGVsbG8=");
    await vi.waitFor(() =>
      expect(mounted.clipboard.writeText).toHaveBeenCalledOnce(),
    );

    expect(mounted.adapter.write.mock.calls.flat().join("")).toBe(
      "\u001b[200~one\ntwo\u001b[201~\r",
    );
    expect(mounted.clipboard.writeText).toHaveBeenCalledWith("hello");
    expect(mounted.clipboard.readText).not.toHaveBeenCalled();
    mounted.surface.dispose();
  });
});

describe("Restty prompt jumps", () => {
  it("moves the view one prompt either way until disposed", async () => {
    const value = await mount();
    value.surface.jumpToPrompt?.("previous");
    value.surface.jumpToPrompt?.("next");
    expect(value.restty.scrollToPrompt.mock.calls).toEqual([[-1], [1]]);
    expect(
      value.restty.pane.runtime.interaction.scrollToBottom,
    ).not.toHaveBeenCalled();
    value.surface.dispose();
    value.surface.jumpToPrompt?.("previous");
    expect(value.restty.scrollToPrompt).toHaveBeenCalledTimes(2);
  });
});
