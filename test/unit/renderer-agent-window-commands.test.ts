// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createTabsHarness } from "../fixtures/terminal-tabs-harness";

// An agent's window shortcuts (ADR 0052, #1052), run by the window once the
// pane they name is focused.
it("copies, selects, jumps and toggles the bars for an agent on the pane it names", async () => {
  let titleBar = true;
  const harness = createTabsHarness({
    tabsOptions: {
      showTabBar: true,
      toggleTitleBar: () => {
        titleBar = !titleBar;
        return true;
      },
    },
  });
  await harness.tabs.ready;
  harness.tabs.handleCommand({ action: "new" });
  await vi.waitFor(() => expect(harness.surfaces).toHaveLength(2));

  // s1 is in the hidden first tab: Copy takes its selection, not s2's.
  await expect(
    harness.tabs.runSessionCommand("one", "s1", { action: "copy" }),
  ).resolves.toEqual({ id: "one" });
  expect(harness.surfaces[0]!.copy).toHaveBeenCalledOnce();
  expect(harness.surfaces[1]!.copy).not.toHaveBeenCalled();
  await harness.tabs.runSessionCommand("two", "s2", {
    action: "select-all",
  });
  expect(harness.surfaces[1]!.selectAll).toHaveBeenCalledOnce();
  await harness.tabs.runSessionCommand("jump", "s1", {
    action: "jump-to-prompt",
    direction: "previous",
  });
  expect(harness.surfaces[0]!.jumpToPrompt).toHaveBeenCalledExactlyOnceWith(
    "previous",
  );
  expect(harness.surfaces[1]!.jumpToPrompt).not.toHaveBeenCalled();
  await harness.tabs.runSessionCommand("output", "s1", {
    action: "copy-last-command-output",
  });
  expect(harness.surfaces[0]!.copyLastCommandOutput).toHaveBeenCalledOnce();
  expect(harness.surfaces[1]!.copyLastCommandOutput).not.toHaveBeenCalled();

  expect(harness.strip.hidden).toBe(false);
  await harness.tabs.runSessionCommand("three", "s2", {
    action: "toggle-tab-bar",
  });
  expect(harness.strip.hidden).toBe(true);
  await harness.tabs.runSessionCommand("four", "s2", {
    action: "toggle-title-bar",
  });
  expect(titleBar).toBe(false);
  harness.tabs.dispose();
});

it("answers unavailable when the title bar can't change", async () => {
  const harness = createTabsHarness({
    tabsOptions: { toggleTitleBar: () => false },
  });
  await harness.tabs.ready;
  await expect(
    harness.tabs.runSessionCommand("one", "s1", {
      action: "toggle-title-bar",
    }),
  ).resolves.toEqual({ id: "one", error: "unavailable" });
  harness.tabs.dispose();
});

it("answers a new tab or split with the pane it opened, once that pane takes input", async () => {
  let start!: () => void;
  const started = new Promise<void>((resolve) => (start = resolve));
  const harness = createTabsHarness({
    beforeStart: (mount) => (mount === 2 ? started : Promise.resolve()),
  });
  await harness.tabs.ready;
  harness.sessionAdapters[0]!.resize({ cols: 120, rows: 40 });
  let answered = false;
  const opened = harness.tabs
    .runSessionCommand("one", "s1", { action: "split", direction: "right" })
    .finally(() => (answered = true));
  await vi.waitFor(() => expect(harness.mount).toHaveBeenCalledTimes(2));
  expect(answered).toBe(false);
  start();
  await expect(opened).resolves.toEqual({ id: "one", created: "s2" });

  await expect(
    harness.tabs.runSessionCommand("two", "s2", { action: "new" }),
  ).resolves.toEqual({ id: "two", created: "s3" });
  harness.tabs.dispose();
});

it("answers unavailable when a split has no room or its shell doesn't start", async () => {
  const narrow = createTabsHarness({ tabSize: { width: 300, height: 800 } });
  await narrow.tabs.ready;
  narrow.sessionAdapters[0]!.resize({ cols: 30, rows: 40 });
  await expect(
    narrow.tabs.runSessionCommand("one", "s1", {
      action: "split",
      direction: "right",
    }),
  ).resolves.toEqual({ id: "one", error: "unavailable" });
  expect(narrow.mount).toHaveBeenCalledOnce();
  narrow.tabs.dispose();

  const failing = createTabsHarness({ failMountAt: 2 });
  await failing.tabs.ready;
  await expect(
    failing.tabs.runSessionCommand("two", "s1", { action: "new" }),
  ).resolves.toEqual({ id: "two", error: "unavailable" });
  failing.tabs.dispose();
});

it("answers without the pane when it is slow to start", async () => {
  const harness = createTabsHarness({
    beforeStart: (mount) =>
      mount === 2 ? new Promise<void>(() => {}) : Promise.resolve(),
  });
  await harness.tabs.ready;
  vi.useFakeTimers();
  try {
    const opened = harness.tabs.runSessionCommand("one", "s1", {
      action: "new",
    });
    await vi.advanceTimersByTimeAsync(2000);
    await expect(opened).resolves.toEqual({ id: "one" });
  } finally {
    vi.useRealTimers();
    harness.tabs.dispose();
  }
});
