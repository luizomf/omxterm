import type { BrowserWindow } from "electron";
import type { LocalImageRequest } from "../../src/shared/local-image";
import { terminalIpc } from "../../src/shared/terminal-ipc";
import { exerciseResttyLinks } from "./restty-link-gestures";
import { exerciseResttyLocalImageLinks } from "./restty-local-image-links";

export async function exerciseExplicitResttyTab(options: {
  readonly window: BrowserWindow;
  readonly root: string;
  readonly launchKinds: readonly string[];
  readonly resizes: Array<Array<{ cols: number; rows: number }>>;
  readonly outputs: string[][];
  readonly inputs: string[][];
  readonly deliverOutputs: ReadonlyArray<(data: string) => void>;
  readonly externalLinks: string[];
  readonly localImageRequests: LocalImageRequest[];
  readonly titleEvents: readonly unknown[];
  readonly bellSessionIds: readonly string[];
  readonly ended: ReadonlyArray<{
    readonly closeRequested: boolean;
    readonly liveSessions: number;
  }>;
  readonly reload: () => Promise<unknown>;
  readonly beginFontLoad: () => {
    readonly release: () => void;
    readonly physicalLoads: () => number;
  };
  readonly waitFor: (
    predicate: () => boolean | Promise<boolean>,
    label: string,
  ) => Promise<void>;
}) {
  const { window, waitFor } = options;
  const surfaceFonts = () =>
    window.webContents.executeJavaScript(
      "[...document.querySelectorAll('.restty-terminal-surface')].map((element) => element.dataset.resttyFont)",
      true,
    ) as Promise<string[]>;
  // This tab is the first to need the reloaded font. Hold its listing: the tab
  // must open anyway, then take the font once it is listed (#1243).
  const heldListing = options.beginFontLoad();
  let fontWhileListing: string | undefined;
  let gridWhileListing: string | undefined;
  try {
    window.webContents.send(terminalIpc.tabCommand, { action: "new" });
    await waitFor(
      () => options.launchKinds.length === 2 && options.resizes[1]!.length > 0,
      "explicit-command Restty tab",
    );
    if (heldListing.physicalLoads() !== 1)
      throw new Error("The explicit tab did not wait on a font listing");
    fontWhileListing = (await surfaceFonts())[1];
    gridWhileListing = JSON.stringify(options.resizes[1]!.at(-1));
  } finally {
    heldListing.release();
  }
  await waitFor(
    // The new grid is Restty's own, measured from the listed font's cells.
    async () =>
      (await surfaceFonts())[1] !== fontWhileListing &&
      JSON.stringify(options.resizes[1]!.at(-1)) !== gridWhileListing,
    "listed font swapped into the open tab",
  );
  await waitFor(
    () =>
      window.webContents.executeJavaScript(
        "document.querySelectorAll('#tab-strip button').length === 2",
        true,
      ),
    "two isolated tabs",
  );
  try {
    await waitFor(
      () => options.outputs[1]!.join("").includes("__EXPLICIT_READY__Olá🙂"),
      "explicit command output",
    );
  } catch (cause) {
    throw new Error("Explicit command produced no readiness marker", { cause });
  }
  await waitFor(
    () => options.titleEvents.length >= 3 && options.bellSessionIds.length >= 2,
    "second tab parsed title and bell callbacks",
  );
  await options.reload();
  const reloadState = (await window.webContents.executeJavaScript(
    "({ fonts: [...document.querySelectorAll('.restty-terminal-surface')].map((element) => element.dataset.resttyFont), notice: document.querySelector('#user-file-errors')?.textContent ?? '' })",
    true,
  )) as { fonts: string[]; notice: string };
  await window.webContents.executeJavaScript(
    "document.querySelector('#tab-strip button:last-child')?.click()",
    true,
  );
  await waitFor(
    () =>
      window.webContents.executeJavaScript(
        "document.activeElement?.closest('.restty-terminal-surface') !== null",
        true,
      ),
    "selected Restty focus before Unicode input",
  );
  await window.webContents.executeJavaScript(
    `(() => {
      const input = [...document.querySelectorAll('.restty-terminal-surface textarea')].find((candidate) => candidate.closest('.terminal-surface')?.hidden === false);
      input.dispatchEvent(new InputEvent('input', { data: 'second🙂', inputType: 'insertText', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
    })()`,
    true,
  );
  await waitFor(
    () => options.outputs[1]!.join("").includes("__EXPLICIT_INPUT__second🙂"),
    "selected-tab Unicode input isolation",
  );
  const linkEvidence = await exerciseResttyLinks({
    window,
    deliverOutput: options.deliverOutputs[1]!,
    inputs: options.inputs[1]!,
    resizes: options.resizes[1]!,
    externalLinks: options.externalLinks,
    localImageRequests: options.localImageRequests,
    waitFor,
  });
  const localImageEvidence = await exerciseResttyLocalImageLinks({
    window,
    root: options.root,
    deliverOutput: options.deliverOutputs[1]!,
    input: () => options.inputs[1]!.join(""),
    resizes: options.resizes[1]!,
    localImageRequests: options.localImageRequests,
    waitFor,
  });
  // Exercise the renderer focus handler without activating a native window.
  await window.webContents.executeJavaScript(
    "window.dispatchEvent(new Event('blur')); document.querySelector('#tab-strip button:last-child').focus();",
    true,
  );
  const focusMovedAway = (await window.webContents.executeJavaScript(
    "document.activeElement === document.querySelector('#tab-strip button:last-child')",
    true,
  )) as boolean;
  if (!focusMovedAway)
    throw new Error(
      "Synthetic focus fixture did not leave the Terminal Surface",
    );
  await window.webContents.executeJavaScript(
    "window.dispatchEvent(new Event('focus'));",
    true,
  );
  await waitFor(
    () =>
      window.webContents.executeJavaScript(
        "document.activeElement?.closest('.terminal-surface')?.hidden === false && document.activeElement?.closest('.restty-terminal-surface') !== null",
        true,
      ),
    "renderer-event focus restoration to the selected Surface",
  );
  window.webContents.send(terminalIpc.tabCommand, { action: "close" });
  await waitFor(
    () =>
      options.ended.some(
        (entry) => entry.closeRequested && entry.liveSessions === 1,
      ),
    "explicit tab close cleanup",
  );
  options.deliverOutputs[1]!("\u001b]0;late-private-title\u0007\u0007");
  await new Promise((resolve) => setTimeout(resolve, 100));
  return {
    fontWhileListing,
    reloadState,
    linkEvidence: { ...linkEvidence, localImageEvidence },
  };
}
