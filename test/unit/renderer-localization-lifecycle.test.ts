// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { harness } from "../fixtures/restty-surface-harness";
import { mountTerminalWindowPage } from "../../src/renderer/terminal-window-host";
import { mountResttyTerminalSurface } from "../../src/terminal-surface/restty-terminal-surface";
import { DEFAULT_TERMINAL_THEME } from "../../src/shared/terminal-theme";
import type { TerminalRendererConfiguration } from "../../src/shared/user-configuration";
import type { TerminalFontData } from "../../src/shared/terminal-font-data";
import type { TerminalTabCommand } from "../../src/shared/terminal-contract";

const configuration: TerminalRendererConfiguration = {
  language: "en-US",
  transparency: 0,
  showTabBar: true,
  fontSize: 16,
  fontLineHeight: 1,
  fontLigatures: true,
  terminalPadding: { top: 0, right: 8, bottom: 8, left: 8 },
  scrollbackLines: 10_000,
  optionKeyMode: "none",
  nativeTitleInset: 0,
  terminalTheme: DEFAULT_TERMINAL_THEME,
  userFileErrors: [],
};
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  harness.instances.length = 0;
  harness.setInitGate(undefined);
  harness.setInitError(undefined);
  document.body.replaceChildren();
});
function fixture(
  initial = configuration,
  loadFontData?: () => Promise<TerminalFontData>,
) {
  document.documentElement.lang = "en";
  document.body.innerHTML =
    '<nav id="tab-strip" aria-label="Tabs"></nav><div id="terminal-tabs"></div><section id="user-file-errors" role="alert" aria-label="File errors" hidden></section><section id="terminal-surface-failure" role="alert" aria-label="Terminal error" hidden></section>';
  const tabStrip = document.querySelector<HTMLElement>("nav")!;
  const tabsContainer = document.querySelector<HTMLElement>("#terminal-tabs")!;
  let update!: (value: TerminalRendererConfiguration) => void;
  let command!: (value: TerminalTabCommand) => void;
  const adapters: ReturnType<typeof createAdapter>[] = [];
  const onSurfaceFailure = vi.fn();
  const host = mountTerminalWindowPage(
    { tabStrip, tabsContainer },
    {
      page: window,
      configuration: initial,
      onSurfaceFailure,
      ...(loadFontData ? { loadFontData } : {}),
      userFileErrorBanner:
        document.querySelector<HTMLElement>("#user-file-errors")!,
      surfaceFailureBanner: document.querySelector<HTMLElement>(
        "#terminal-surface-failure",
      )!,
      createAdapter() {
        const adapter = createAdapter();
        adapters.push(adapter);
        return adapter;
      },
      async mount(container, adapter, options) {
        vi.spyOn(
          container.closest<HTMLElement>(".terminal-tab")!,
          "getBoundingClientRect",
        ).mockReturnValue({ width: 1200, height: 800 } as DOMRect);
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue({
          width: 1200,
          height: 800,
        } as DOMRect);
        // Model Restty's owned search DOM, while exercising the production
        // Surface's label application and the production host/tab lifecycle.
        container.innerHTML = '<div role="search"><input></div>';
        const surface = await mountResttyTerminalSurface(
          container,
          adapter,
          options,
        );
        const runtime = harness.instances.find(
          (instance) => instance.options.root === container,
        )!;
        runtime.canvas.width = 1200;
        runtime.canvas.height = 800;
        vi.spyOn(runtime.canvas, "getBoundingClientRect").mockReturnValue({
          width: 1200,
          height: 800,
        } as DOMRect);
        runtime.options.services.ptyTransport.resize(120, 40, {
          widthPx: 1200,
          heightPx: 800,
          cellW: 10,
          cellH: 20,
        });
        return surface;
      },
      subscribeToConfigurationUpdates(listener) {
        update = listener;
        return () => {};
      },
      subscribeToTabCommands(listener) {
        command = listener;
        return () => {};
      },
    },
  );
  cleanups.push(host.dispose);
  return {
    host,
    tabStrip,
    tabsContainer,
    adapters,
    onSurfaceFailure,
    update,
    command: (value: TerminalTabCommand) => command(value),
  };
}
function createAdapter() {
  return {
    sessionId: () => undefined,
    start: vi.fn(async () => {}),
    write: vi.fn(),
    resize: vi.fn(),
    close: vi.fn(),
  };
}

describe("window localization lifecycle", () => {
  it("labels the document and application regions on startup and both switch directions", async () => {
    const f = fixture({ ...configuration, language: "pt-BR" });
    await f.host.ready;
    const names = () => [
      document.documentElement.lang,
      f.tabStrip.getAttribute("aria-label"),
      document.querySelector("#user-file-errors")!.getAttribute("aria-label"),
      document
        .querySelector("#terminal-surface-failure")!
        .getAttribute("aria-label"),
    ];
    const portuguese = [
      "pt-BR",
      "Abas",
      "Erros de arquivo",
      "Erro no terminal",
    ];
    expect(names()).toEqual(portuguese);
    f.update(configuration);
    expect(names()).toEqual(["en-US", "Tabs", "File errors", "Terminal error"]);
    f.update({ ...configuration, language: "pt-BR" });
    expect(names()).toEqual(portuguese);
    f.host.dispose();
    f.update(configuration);
    expect(names()).toEqual(portuguese);
  });
  it("shows a localized paste failure without retiring the live Surface", async () => {
    const f = fixture();
    await f.host.ready;
    const runtime = harness.instances[0]!;
    vi.spyOn(
      runtime.pane.runtime.terminal,
      "isBracketedPasteEnabled",
    ).mockReturnValue(true);
    runtime.options.services.beforeInput({
      text: "before\u001b[201~after",
      source: "paste",
    });
    const banner = document.querySelector<HTMLElement>(
      "#terminal-surface-failure",
    )!;
    await vi.waitFor(() => expect(banner.hidden).toBe(false));
    expect(banner.textContent).toBe("Couldn't use the clipboard.");
    expect(f.adapters[0]!.write).not.toHaveBeenCalled();
    expect(f.adapters[0]!.close).not.toHaveBeenCalled();
    expect(runtime.destroy).not.toHaveBeenCalled();
    f.update({ ...configuration, language: "pt-BR" });
    expect(banner.textContent).toBe(
      "Não foi possível usar a área de transferência.",
    );
    runtime.options.services.beforeInput({ text: "safe", source: "paste" });
    await vi.waitFor(() =>
      expect(f.adapters[0]!.write).toHaveBeenCalledWith(
        "\u001b[200~safe\u001b[201~",
      ),
    );
  });

  it.each([false, true])(
    "reports survivor refusal with a fatal sibling (removed: %s)",
    async (removeFailed) => {
      const f = fixture();
      await f.host.ready;
      const survivor = harness.instances[0]!;
      f.command({ action: "split", direction: "right" });
      await vi.waitFor(() =>
        expect(f.adapters[1]?.start).toHaveBeenCalledOnce(),
      );
      const failed = harness.instances[1]!;
      failed.canvas.dispatchEvent(
        new Event("webglcontextlost", { cancelable: true }),
      );
      const banner = document.querySelector<HTMLElement>(
        "#terminal-surface-failure",
      )!;
      const fatal = "The terminal's renderer stopped";
      expect(banner.textContent).toBe(fatal);
      expect(failed.destroy).toHaveBeenCalledOnce();
      if (removeFailed) {
        f.command({ action: "close-pane" });
        expect(failed.options.root.isConnected).toBe(false);
      } else {
        expect(failed.options.root.isConnected).toBe(true);
      }
      vi.spyOn(
        survivor.pane.runtime.terminal,
        "isBracketedPasteEnabled",
      ).mockReturnValue(true);
      survivor.options.services.beforeInput({
        text: "before\u001b[201~after",
        source: "paste",
      });
      await vi.waitFor(() =>
        expect(banner.textContent).toBe(
          `${fatal}\nCouldn't use the clipboard.`,
        ),
      );
      expect(banner.hidden).toBe(false);
      expect(f.adapters[0]!.write).not.toHaveBeenCalled();
      expect(f.adapters[0]!.close).not.toHaveBeenCalled();
      expect(survivor.destroy).not.toHaveBeenCalled();
      f.update({ ...configuration, language: "pt-BR" });
      expect(banner.textContent).toBe(
        "O renderizador do terminal parou\nNão foi possível usar a área de transferência.",
      );
      f.update(configuration);
      expect(banner.textContent).toBe(`${fatal}\nCouldn't use the clipboard.`);
      survivor.options.services.beforeInput({ text: "safe", source: "paste" });
      await vi.waitFor(() =>
        expect(f.adapters[0]!.write).toHaveBeenCalledWith(
          "\u001b[200~safe\u001b[201~",
        ),
      );
      expect(f.adapters[0]!.close).not.toHaveBeenCalled();
      expect(survivor.destroy).not.toHaveBeenCalled();
    },
  );

  it.each(["initialization", "backend-loss"])(
    "relabels a visible %s failure without restarting sessions",
    async (failure) => {
      if (failure === "initialization")
        harness.setInitError(new Error("<img src=x> unavailable"));
      const f = fixture({ ...configuration, language: "pt-BR" });
      if (failure === "initialization")
        await expect(f.host.ready).rejects.toThrow("Failed to mount");
      else {
        await f.host.ready;
        harness.instances[0]!.canvas.dispatchEvent(
          new Event("webglcontextlost", { cancelable: true }),
        );
      }
      const banner = document.querySelector<HTMLElement>(
        "#terminal-surface-failure",
      )!;
      const portuguese =
        failure === "initialization"
          ? "Não foi possível iniciar o terminal: <img src=x> unavailable"
          : "O renderizador do terminal parou";
      const english =
        failure === "initialization"
          ? "Couldn't start the terminal: <img src=x> unavailable"
          : "The terminal's renderer stopped";
      expect(f.onSurfaceFailure).toHaveBeenLastCalledWith(portuguese);
      expect(banner.hidden).toBe(false);
      expect(banner.textContent).toBe(portuguese);
      f.update(configuration);
      expect(banner.textContent).toBe(english);
      f.update({ ...configuration, language: "pt-BR" });
      expect(banner.textContent).toBe(portuguese);
      expect(banner.querySelector("img")).toBeNull();
      expect(harness.instances).toHaveLength(1);
      expect(harness.instances[0]!.destroy).toHaveBeenCalledOnce();
      expect(f.adapters[0]!.close).toHaveBeenCalledOnce();
      expect(f.adapters[0]!.start).toHaveBeenCalledTimes(
        failure === "initialization" ? 0 : 1,
      );
      f.host.dispose();
      f.update(configuration);
      expect(banner.textContent).toBe(portuguese);
    },
  );

  it("uses the latest language for a failure that settles after a pending language switch", async () => {
    let finish!: () => void;
    harness.setInitGate(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const f = fixture();
    const readiness = expect(f.host.ready).rejects.toThrow("Failed to mount");
    await vi.waitFor(() =>
      expect(harness.instances[0]?.state).toBe("initializing"),
    );
    f.update({ ...configuration, language: "pt-BR" });
    harness.setInitError(new Error("backend unavailable"));
    finish();
    await readiness;
    const banner = document.querySelector<HTMLElement>(
      "#terminal-surface-failure",
    )!;
    expect(banner.textContent).toBe(
      "Não foi possível iniciar o terminal: backend unavailable",
    );
    expect(f.adapters[0]!.start).not.toHaveBeenCalled();
    expect(f.adapters[0]!.close).toHaveBeenCalledOnce();
  });

  it.each(["first", "new", "split"])(
    "keeps the latest language when the %s tab finishes mounting",
    async (tab) => {
      let finish!: () => void;
      const gate = new Promise<void>((resolve) => {
        finish = resolve;
      });
      if (tab === "first") harness.setInitGate(gate);
      const f = fixture();
      if (tab !== "first") {
        await f.host.ready;
        harness.setInitGate(gate);
        f.command(
          tab === "new"
            ? { action: "new" }
            : { action: "split", direction: "right" },
        );
      }
      const index = tab === "first" ? 0 : 1;
      await vi.waitFor(() =>
        expect(harness.instances[index]?.state).toBe("initializing"),
      );
      const container = f.tabsContainer.querySelectorAll(
        "main.terminal-surface",
      )[index]!;
      const search = container.querySelector("input")!;
      search.value = "retained query";
      expect(search.placeholder).toBe("Find in scrollback");
      f.update({ ...configuration, language: "pt-BR" });
      finish();
      await vi.waitFor(() =>
        expect(f.adapters[index]!.start).toHaveBeenCalledOnce(),
      );
      await f.host.ready;
      expect(container.getAttribute("aria-label")).toBe("Terminal");
      await vi.waitFor(() =>
        expect(search.placeholder).toBe("Buscar no histórico"),
      );
      expect(search.value).toBe("retained query");
      const divider = f.tabsContainer.querySelector(".terminal-pane-divider");
      if (tab === "split")
        expect(divider!.getAttribute("aria-label")).toBe(
          "Redimensionar painéis",
        );
      f.update({ ...configuration, language: "pt-BR" });
      expect(search.placeholder).toBe("Buscar no histórico");
      f.update(configuration);
      expect(search.placeholder).toBe("Find in scrollback");
      if (tab === "split") {
        expect(f.tabsContainer.querySelector(".terminal-pane-divider")).toBe(
          divider,
        );
        expect(divider!.getAttribute("aria-label")).toBe("Resize panes");
      }
      expect(harness.instances).toHaveLength(index + 1);
      for (const adapter of f.adapters) {
        expect(adapter.start).toHaveBeenCalledOnce();
        expect(adapter.close).not.toHaveBeenCalled();
      }
    },
  );
});

it("shows a font failure beside a running terminal, relabels it and clears it once a tab loads the font", async () => {
  const load = vi.fn<() => Promise<TerminalFontData>>();
  load.mockRejectedValueOnce(new Error("listing timed out"));
  load.mockResolvedValue({
    configured: { family: "Slow", data: new Uint8Array([7]) },
    fallbacks: [],
  });
  const f = fixture({ ...configuration, fontFamily: "Slow" }, load);
  await f.host.ready;
  const banner = document.querySelector<HTMLElement>(
    "#terminal-surface-failure",
  )!;
  await vi.waitFor(() =>
    expect(banner.textContent).toBe(
      "Couldn't load the terminal font, so the bundled one is in use: listing timed out",
    ),
  );
  expect(banner.hidden).toBe(false);
  expect(f.adapters[0]!.start).toHaveBeenCalledOnce();
  expect(f.adapters[0]!.close).not.toHaveBeenCalled();
  f.update({ ...configuration, fontFamily: "Slow", language: "pt-BR" });
  expect(banner.textContent).toBe(
    "Não foi possível carregar a fonte do terminal; usando a fonte incluída no app: listing timed out",
  );
  f.command({ action: "new" });
  await vi.waitFor(() => expect(banner.hidden).toBe(true));
  expect(banner.textContent).toBe("");
  expect(load).toHaveBeenCalledTimes(2);
});
