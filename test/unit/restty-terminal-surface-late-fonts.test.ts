// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { harness } from "../fixtures/restty-surface-harness";
import { mountResttyTerminalSurface } from "../../src/terminal-surface/restty-terminal-surface";
import { deferred } from "../fixtures/initialization-cancellation-harness";

const createAdapter = () => ({
  adapter: {
    start: vi.fn(async () => {}),
    write: vi.fn(),
    resize: vi.fn(),
    close: vi.fn(),
  },
});

describe("Restty Terminal Surface opened before its fonts", () => {
  beforeEach(() => {
    harness.instances.length = 0;
    harness.setInitError(undefined);
  });

  const installed = [{ name: "Installed", data: new Uint8Array([2]) }];
  const opened = [{ name: "Bundled", data: new Uint8Array([1]) }];
  const mountWaiting = async () => {
    const { adapter } = createAdapter();
    const container = document.createElement("main");
    const settled = deferred<typeof installed>();
    const onFontError = vi.fn();
    const onFatalError = vi.fn();
    const surface = await mountResttyTerminalSurface(container, adapter, {
      appearance: { systemFont: { family: "Installed", available: true } },
      onFontError,
      onFatalError,
      acquireFontInputs: async () => ({
        fonts: opened,
        settled: settled.promise,
        release: vi.fn(),
      }),
    });
    const restty = harness.instances[0]!;
    restty.updateSize.mockClear();
    expect(adapter.start).toHaveBeenCalledOnce();
    expect(container.dataset.resttyFont).toBe("FiraCode Nerd Font Mono");
    const verifySession = () => {
      expect(adapter.start).toHaveBeenCalledOnce();
      expect(adapter.close).not.toHaveBeenCalled();
      expect(onFatalError).not.toHaveBeenCalled();
      surface.dispose();
    };
    return { container, settled, onFontError, restty, verifySession };
  };

  it("swaps in the installed fonts and refits the running session", async () => {
    const view = await mountWaiting();
    view.settled.resolve(installed);
    await vi.waitFor(() => expect(view.restty.updateSize).toHaveBeenCalled());
    expect(view.restty.setFonts.mock.calls).toEqual([[installed]]);
    expect(view.container.dataset.resttyFont).toBe("Installed");
    expect(view.onFontError).not.toHaveBeenCalled();
    view.verifySession();
  });

  it("reports a failed listing and keeps the session and its fonts", async () => {
    const view = await mountWaiting();
    view.settled.reject(new Error("listing timed out"));
    await vi.waitFor(() =>
      expect(view.onFontError).toHaveBeenCalledExactlyOnceWith(
        "listing timed out",
      ),
    );
    expect(view.restty.setFonts).not.toHaveBeenCalled();
    view.verifySession();
  });

  it("reports fonts Restty can't use and puts back the working ones", async () => {
    const view = await mountWaiting();
    view.restty.setFonts.mockRejectedValueOnce(new Error("bad face"));
    view.settled.resolve(installed);
    await vi.waitFor(() => expect(view.restty.updateSize).toHaveBeenCalled());
    expect(view.onFontError).toHaveBeenCalledExactlyOnceWith("bad face");
    expect(view.restty.setFonts.mock.calls).toEqual([[installed], [opened]]);
    expect(view.container.dataset.resttyFont).toBe("FiraCode Nerd Font Mono");
    view.verifySession();
  });

  it("ignores fonts that load after the Surface is gone", async () => {
    const { adapter } = createAdapter();
    const settled = deferred<never[]>();
    const surface = await mountResttyTerminalSurface(
      document.createElement("main"),
      adapter,
      {
        acquireFontInputs: async () => ({
          fonts: [],
          settled: settled.promise,
          release: vi.fn(),
        }),
      },
    );
    surface.dispose();
    settled.resolve([]);
    await settled.promise;
    await Promise.resolve();
    expect(harness.instances[0]!.setFonts).not.toHaveBeenCalled();
  });
});
