/* eslint-disable max-lines, max-lines-per-function -- Keep session start, early native callbacks and retirement in the same controller lifetime. */
import { isTerminalNotificationRequest } from "../shared/terminal-attention";
import {
  exportBoundary,
  registerTerminalExportIpc,
  type TerminalExportOwner,
} from "./terminal-export-ipc";
import type {
  TerminalExit,
  TerminalSessionId,
  TerminalWriteReceipt,
} from "../shared/terminal-contract";
import {
  isNonemptyClipboardText,
  isTerminalSessionInput,
  isTerminalSessionClose,
  isTerminalSessionReference,
  isTerminalSessionResize,
  terminalSize,
  isTerminalWriteReceipt,
} from "../shared/terminal-contract";
import { terminalIpc } from "../shared/terminal-ipc";
import { layoutIpc, type InitialLayout } from "../shared/terminal-layout";
import { createMirrorInputLease } from "./mirror-input-lease";
import { createTerminalContextMenuTarget } from "./terminal-context-menu";
import {
  type LocalTerminalSession,
  type TerminalSessionLaunchKind,
} from "./local-terminal-session";
import type { TerminalRendererConfiguration } from "../shared/user-configuration";
import type { TerminalSnippetsResponse } from "../shared/terminal-snippets";
import type {
  AgentSessionObserver,
  AgentSessionPort,
  IpcEvent,
  IpcHandler,
  IpcListener,
  IpcMainPort,
  TerminalIpcController,
  TerminalIpcControllerOptions,
  TerminalIpcRouter,
  TerminalSurfaceFontConfiguration,
  TrustedWebContents,
} from "./terminal-ipc-types";
export type {
  IpcEvent,
  IpcMainPort,
  TerminalIpcController,
  TerminalIpcControllerOptions,
  TerminalIpcRouter,
  TerminalSessionEndContext,
  TerminalSessionStartErrorContext,
  TerminalSurfaceFontConfiguration,
  TrustedWebContents,
} from "./terminal-ipc-types";
import type { OperationalEventLog } from "./operational-events";
import {
  retainedSshExit,
  terminalExitOutcome,
  throwSessionStartError,
} from "./terminal-session-failure";
import { isTerminalRendererConfiguration } from "../shared/user-configuration";
import {
  createWorkingDirectoryTracker,
  folderDisplayName,
} from "./terminal-working-directories";
import { createCommandMarks } from "./command-marks";
import {
  restoredDirectory,
  captureSessionDirectory,
} from "./terminal-layout-session";
import {
  createTabSelection,
  terminalSessionLaunch,
} from "./terminal-tab-selection";
import type { TerminalFontData } from "../shared/terminal-font-data";
import type { LocalImageData } from "../shared/local-image";
import { createFontDataRequest } from "./terminal-font-data-request";
import {
  createSurfaceFontOwnership,
  activeSessionFontConfigurations,
  surfaceFontConfiguration,
} from "./surface-font-ownership";
import {
  registerSurfaceFontIpc,
  type SurfaceFontRequests,
} from "./surface-font-ipc";
import { createRendererConfigurationState } from "./terminal-renderer-configuration";
import { createLocalImageIpcBoundary } from "./local-image-ipc";
export { isValidExternalLink } from "../shared/external-link";
import {
  acknowledgeTerminalOutput,
  clipboardRequests,
  createTerminalTitleRequests,
  requestExternalLink,
  useClipboard,
  type RejectBoundary,
} from "./terminal-ipc-boundaries";
import {
  createTerminalOutputFlow,
  type TerminalOutputFlow,
} from "./terminal-output-flow";

interface RoutedTerminalIpcController
  extends TerminalIpcController, SurfaceFontRequests, TerminalExportOwner {
  configuration(payload?: unknown): TerminalRendererConfiguration;
  initialLayout(payload?: unknown): InitialLayout | null;
  start(payload?: unknown): TerminalSessionId;
  prepareStart(payload?: unknown): Promise<void> | undefined;
  input(payload?: unknown): void;
  trackedInput(payload?: unknown): TerminalWriteReceipt;
  resize(payload?: unknown): void;
  acknowledgeOutput(payload?: unknown): void;
  close(payload?: unknown): void;
  tabSelected(payload?: unknown): void;
  syncTabTitle(payload?: unknown): void;
  tabsEmpty(payload?: unknown): void;
  writeClipboardText(payload?: unknown): void;
  readClipboardText(payload?: unknown): string;
  confirmPaste(payload?: unknown): Promise<boolean>;
  showClipboardContextMenu(payload?: unknown): void;
  title(payload?: unknown): void;
  bell(payload?: unknown): void;
  notification(payload?: unknown): void;
  openExternalLink(payload?: unknown): void;
  localImage(payload?: unknown): Promise<LocalImageData | null>;
  snippets(payload?: unknown): Promise<TerminalSnippetsResponse>;
  fontData(payload?: unknown): Promise<TerminalFontData>;
  activeTerminalSurfaceFontConfigurations(): readonly TerminalSurfaceFontConfiguration[];
}

export function registerTerminalIpcRouter(
  ipcMain: IpcMainPort,
  operationalEvents?: Pick<OperationalEventLog, "write">,
  loadTerminalFontData: (
    family: string | undefined,
  ) => Promise<TerminalFontData> = async () => ({ fallbacks: [] }),
): TerminalIpcRouter {
  const controllers = new Map<
    TrustedWebContents,
    RoutedTerminalIpcController
  >();
  let disposed = false;

  const controllerFor = (event: IpcEvent) =>
    event.senderFrame === event.sender.mainFrame
      ? controllers.get(event.sender)
      : undefined;
  const rejectSender = () =>
    operationalEvents?.write({
      name: "boundary.rejected",
      boundary: "ipc",
      reason: "untrusted-sender",
    });
  const start: IpcHandler = (event, payload) => {
    const controller = controllerFor(event);
    if (!controller) {
      rejectSender();
      throw new Error("Rejected terminal IPC from an untrusted sender");
    }
    const preparing = controller.prepareStart(payload);
    return preparing
      ? preparing.then(() => controller.start(payload))
      : controller.start(payload);
  };
  const configuration: IpcHandler = (event, payload) => {
    const controller = controllerFor(event);
    if (!controller) {
      rejectSender();
      throw new Error("Rejected configuration IPC from an untrusted sender");
    }
    return controller.configuration(payload);
  };
  const route = (
    event: IpcEvent,
    action: (controller: RoutedTerminalIpcController) => void,
  ) => {
    const controller = controllerFor(event);
    if (controller) action(controller);
    else rejectSender();
  };
  const input: IpcListener = (event, payload) =>
    route(event, (controller) => controller.input(payload));
  const trackedInput: IpcHandler = (event, payload) => {
    const controller = controllerFor(event);
    if (!controller || disposed || event.sender.isDestroyed()) {
      rejectSender();
      throw new Error("Rejected tracked terminal IPC from an untrusted sender");
    }
    return controller.trackedInput(payload);
  };
  const resize: IpcListener = (event, payload) =>
    route(event, (controller) => controller.resize(payload));
  const acknowledgeOutput: IpcListener = (event, payload) =>
    route(event, (controller) => controller.acknowledgeOutput(payload));
  const close: IpcListener = (event, payload) =>
    route(event, (controller) => controller.close(payload));
  const tabSelected: IpcListener = (event, payload) =>
    route(event, (controller) => controller.tabSelected(payload));
  const syncTabTitle: IpcListener = (event, payload) =>
    route(event, (controller) => controller.syncTabTitle(payload));
  const tabsEmpty: IpcListener = (event, payload) =>
    route(event, (controller) => controller.tabsEmpty(payload));
  const title: IpcListener = (event, payload) =>
    route(event, (controller) => controller.title(payload));
  const bell: IpcListener = (event, payload) =>
    route(event, (controller) => controller.bell(payload));
  const notification: IpcListener = (event, payload) =>
    route(event, (controller) => controller.notification(payload));
  const externalLink: IpcListener = (event, payload) =>
    route(event, (controller) => controller.openExternalLink(payload));
  const localImage: IpcHandler = async (event, payload) => {
    const controller = controllerFor(event);
    if (!controller) {
      rejectSender();
      throw new Error("Rejected local image IPC from an untrusted sender");
    }
    return controller.localImage(payload);
  };
  const writeClipboardText: IpcHandler = (event, payload) => {
    const controller = controllerFor(event);
    if (!controller) {
      operationalEvents?.write({
        name: "boundary.rejected",
        boundary: "clipboard",
        reason: "untrusted-sender",
      });
      throw new Error("Rejected clipboard IPC from an untrusted sender");
    }
    controller.writeClipboardText(payload);
  };
  const readClipboardText: IpcHandler = (event, payload) => {
    const controller = controllerFor(event);
    if (!controller) {
      operationalEvents?.write({
        name: "boundary.rejected",
        boundary: "clipboard",
        reason: "untrusted-sender",
      });
      throw new Error("Rejected clipboard IPC from an untrusted sender");
    }
    return controller.readClipboardText(payload);
  };
  const confirmPaste: IpcHandler = (event, payload) => {
    const controller = controllerFor(event);
    if (!controller) {
      operationalEvents?.write({
        name: "boundary.rejected",
        boundary: "clipboard",
        reason: "untrusted-sender",
      });
      throw new Error("Rejected clipboard IPC from an untrusted sender");
    }
    return controller.confirmPaste(payload);
  };
  const showClipboardContextMenu: IpcListener = (event, payload) => {
    const controller = controllerFor(event);
    if (!controller) {
      operationalEvents?.write({
        name: "boundary.rejected",
        boundary: "clipboard",
        reason: "untrusted-sender",
      });
      return;
    }
    controller.showClipboardContextMenu(payload);
  };

  const fontData: IpcHandler = (event, payload) => {
    const controller = controllerFor(event);
    if (!controller) {
      rejectSender();
      throw new Error("Rejected Terminal Font IPC from an untrusted sender");
    }
    return controller.fontData(payload);
  };

  const snippets: IpcHandler = (event, payload) => {
    const controller = controllerFor(event);
    if (!controller) {
      rejectSender();
      throw new Error("Rejected snippets IPC from an untrusted sender");
    }
    return controller.snippets(payload);
  };

  const removeSurfaceFontIpc = registerSurfaceFontIpc(
    ipcMain,
    controllerFor,
    rejectSender,
  );
  const removeExportIpc = registerTerminalExportIpc(
    ipcMain,
    controllerFor,
    rejectSender,
  );
  ipcMain.handle(layoutIpc.initial, (event, payload) => {
    const controller = controllerFor(event);
    if (!controller)
      throw new Error("Rejected layout IPC from an untrusted sender");
    return controller.initialLayout(payload);
  });
  ipcMain.handle(terminalIpc.start, start);
  ipcMain.handle(terminalIpc.configuration, configuration);
  ipcMain.handle(terminalIpc.fontData, fontData);
  ipcMain.handle(terminalIpc.snippets, snippets);
  ipcMain.on(terminalIpc.input, input);
  ipcMain.handle(terminalIpc.trackedInput, trackedInput);
  ipcMain.on(terminalIpc.resize, resize);
  ipcMain.on(terminalIpc.outputAck, acknowledgeOutput);
  ipcMain.on(terminalIpc.close, close);
  ipcMain.on(terminalIpc.tabSelected, tabSelected);
  ipcMain.on(terminalIpc.tabTitleSync, syncTabTitle);
  ipcMain.on(terminalIpc.tabsEmpty, tabsEmpty);
  ipcMain.on(terminalIpc.title, title);
  ipcMain.on(terminalIpc.bell, bell);
  ipcMain.on(terminalIpc.notification, notification);
  ipcMain.on(terminalIpc.externalLink, externalLink);
  ipcMain.handle(terminalIpc.localImage, localImage);
  ipcMain.handle(terminalIpc.clipboardWrite, writeClipboardText);
  ipcMain.handle(terminalIpc.clipboardRead, readClipboardText);
  ipcMain.handle(terminalIpc.clipboardConfirmPaste, confirmPaste);
  ipcMain.on(terminalIpc.clipboardContextMenu, showClipboardContextMenu);

  return {
    isTrustedSender: (event) =>
      !disposed &&
      !event.sender.isDestroyed() &&
      controllerFor(event) !== undefined,
    registerController(options) {
      if (disposed) throw new Error("Terminal IPC router is disposed");
      if (controllers.has(options.webContents))
        throw new Error("Terminal IPC controller already registered");

      let controller: RoutedTerminalIpcController;
      controller = createTerminalIpcController(
        options,
        operationalEvents,
        loadTerminalFontData,
        () => {
          if (controllers.get(options.webContents) === controller)
            controllers.delete(options.webContents);
        },
      );
      controllers.set(options.webContents, controller);
      return controller;
    },
    applyConfiguration(configuration) {
      if (!isTerminalRendererConfiguration(configuration))
        throw new TypeError("Invalid renderer configuration update");
      for (const controller of controllers.values())
        controller.applyConfiguration(configuration);
    },
    activeTerminalSurfaceFontConfigurations() {
      return Object.freeze(
        [...controllers.values()].flatMap((controller) =>
          controller.activeTerminalSurfaceFontConfigurations(),
        ),
      );
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const controller of [...controllers.values()]) controller.dispose();
      removeSurfaceFontIpc();
      ipcMain.removeHandler(layoutIpc.initial);
      removeExportIpc();
      ipcMain.removeHandler(terminalIpc.start);
      ipcMain.removeHandler(terminalIpc.configuration);
      ipcMain.removeHandler(terminalIpc.fontData);
      ipcMain.removeHandler(terminalIpc.snippets);
      ipcMain.removeListener(terminalIpc.input, input);
      ipcMain.removeHandler(terminalIpc.trackedInput);
      ipcMain.removeListener(terminalIpc.resize, resize);
      ipcMain.removeListener(terminalIpc.outputAck, acknowledgeOutput);
      ipcMain.removeListener(terminalIpc.close, close);
      ipcMain.removeListener(terminalIpc.tabSelected, tabSelected);
      ipcMain.removeListener(terminalIpc.tabTitleSync, syncTabTitle);
      ipcMain.removeListener(terminalIpc.tabsEmpty, tabsEmpty);
      ipcMain.removeListener(terminalIpc.title, title);
      ipcMain.removeListener(terminalIpc.bell, bell);
      ipcMain.removeListener(terminalIpc.notification, notification);
      ipcMain.removeListener(terminalIpc.externalLink, externalLink);
      ipcMain.removeHandler(terminalIpc.localImage);
      ipcMain.removeHandler(terminalIpc.clipboardWrite);
      ipcMain.removeHandler(terminalIpc.clipboardRead);
      ipcMain.removeHandler(terminalIpc.clipboardConfirmPaste);
      ipcMain.removeListener(
        terminalIpc.clipboardContextMenu,
        showClipboardContextMenu,
      );
    },
  };
}

// How long a session's output stays quiet before its folder is looked up.
const FOLDER_LOOKUP_QUIET_MS = 1000;

interface RoutedSessionState {
  readonly session: LocalTerminalSession;
  readonly terminalSurfaceFontConfiguration?: TerminalSurfaceFontConfiguration;
  readonly outputFlow: TerminalOutputFlow;
  // The grid last requested for the PTY, for the agent API's pane list.
  size?: { readonly cols: number; readonly rows: number };
  closed: boolean;
  closeReason?: "rendering-failure";
  exited: boolean;
}

function sessionEndContext(
  sessionId: TerminalSessionId,
  state: RoutedSessionState | undefined,
  reportedLaunchKind: TerminalSessionLaunchKind | undefined,
  liveSessions: number,
) {
  return Object.freeze({
    sessionId,
    launchKind:
      state?.session.launchKind ?? reportedLaunchKind ?? "default-shell",
    closeRequested: state?.closed ?? false,
    ...(state?.closeReason ? { closeReason: state.closeReason } : {}),
    liveSessions,
  });
}

function createTerminalIpcController(
  options: TerminalIpcControllerOptions,
  operationalEvents: Pick<OperationalEventLog, "write"> | undefined,
  loadTerminalFontData: (
    family: string | undefined,
  ) => Promise<TerminalFontData>,
  unregister: () => void,
): RoutedTerminalIpcController {
  let disposed = false;
  const reject: RejectBoundary = (boundary, reason) =>
    operationalEvents?.write({ name: "boundary.rejected", boundary, reason });
  const surfaceFonts = createSurfaceFontOwnership(
    () => reject("ipc", "invalid-payload"),
    () => options.onSurfaceFontConfigurationsChanged?.(),
  );
  const rendererConfiguration = createRendererConfigurationState(
    surfaceFonts.configure(options.configuration),
    options.initialFullScreen ?? false,
    options.webContents,
    options.backgroundTransparency,
  );
  let fontConfigurationGeneration = 0;
  const sessions = new Map<TerminalSessionId, RoutedSessionState>();
  let nextSessionNumber = 1;
  let initialLayoutRead = false;
  const windowId = options.windowId;
  const writeWindowEvent = (
    event: Parameters<OperationalEventLog["write"]>[0],
  ) => {
    if (windowId !== undefined) operationalEvents?.write(event);
  };
  const closeSession = (
    sessionId: TerminalSessionId,
    reason?: "rendering-failure",
  ) => {
    const state = sessions.get(sessionId);
    if (!state || state.closed) return;
    state.closed = true;
    mirrorTyping.recheck();
    if (reason) state.closeReason = reason;
    state.session.close();
  };

  const isBusy = (state: RoutedSessionState) =>
    !state.closed && !state.exited && state.session.hasForegroundChildProcess();
  const hasBusySession = () => [...sessions.values()].some(isBusy);

  const selection = createTabSelection({
    routed: (sessionId) => routedSession(sessionId),
    current: (sessionId) => sessions.get(sessionId),
    isBusy,
    hasBusySession,
    reject: () => reject("ipc", "invalid-payload"),
    onSessionSelected: options.onSessionSelected,
    ...(options.onSettingsSelected
      ? { onSettingsSelected: options.onSettingsSelected }
      : {}),
  });
  const mirrorTyping = createMirrorInputLease<LocalTerminalSession>({
    current(id) {
      const state = sessions.get(id);
      return state && !state.closed && !state.exited
        ? state.session
        : undefined;
    },
    selected: selection.containsSessions,
    focused: selection.isFocusedSession,
    windowFocused: () => options.mirrorWindowFocused?.() === true,
    available: () =>
      !disposed &&
      !options.webContents.isDestroyed() &&
      options.mirrorWindowAvailable?.() === true,
    write(session, data) {
      options.onUserInteraction();
      options.onLayoutActivity?.();
      session.write(data);
    },
    stopped: (lease, reason) => options.onMirrorStopped?.(lease, reason),
  });
  const contextMenu = createTerminalContextMenuTarget({
    isOwnerAlive: () => !disposed && !options.webContents.isDestroyed(),
    isFocusedSession: selection.isFocusedSession,
    show: options.showClipboardContextMenu,
  });
  const workingDirectories = createWorkingDirectoryTracker();
  // A tab shows its shell's folder until the shell sets a title. An OSC 7
  // report is read for free; without one the shell's own folder is looked up
  // once its output has been quiet for a moment and the shell itself is in the
  // foreground (only the shell changes its folder; a running program, tmux
  // included, would make the lookup wasted). A title the shell set wins over
  // the folder, so while one shows there's no lookup either.
  const folders = new Map<TerminalSessionId, string>();
  const folderLookups = new Map<
    TerminalSessionId,
    ReturnType<typeof setTimeout>
  >();
  const announceFolder = (sessionId: TerminalSessionId) => {
    if (disposed) return;
    const where = workingDirectories.provenance(sessionId);
    const folder =
      where.kind === "reported-local"
        ? folderDisplayName(where.path, options.homeDirectory)
        : undefined;
    if (folders.get(sessionId) === folder) return;
    if (folder === undefined) folders.delete(sessionId);
    else folders.set(sessionId, folder);
    options.onFolderChange?.(sessionId, folder);
  };
  const showsFolder = (sessionId: TerminalSessionId) =>
    options.showsFolder?.(sessionId) ?? true;
  const scheduleFolderLookup = (sessionId: TerminalSessionId) => {
    if (!workingDirectories.readsProcess(sessionId) || !showsFolder(sessionId))
      return;
    clearTimeout(folderLookups.get(sessionId));
    const timer = setTimeout(() => {
      folderLookups.delete(sessionId);
      const state = sessions.get(sessionId);
      if (
        disposed ||
        !state ||
        !showsFolder(sessionId) ||
        state.session.hasForegroundChildProcess()
      )
        return;
      void workingDirectories
        .refresh([sessionId])
        .then(() => announceFolder(sessionId));
    }, FOLDER_LOOKUP_QUIET_MS);
    timer.unref?.();
    folderLookups.set(sessionId, timer);
  };
  // SSH Connect panes too: a remote shell's marks are its commands.
  const commandMarks = createCommandMarks();
  const agentObservers = new Set<AgentSessionObserver>();
  const notifyAgent = (event: (observer: AgentSessionObserver) => void) => {
    for (const observer of [...agentObservers]) event(observer);
  };

  // A session-scoped payload is rejected before it is routed: an invalid shape
  // never reaches a session, and a well-formed message may only address a
  // session id this controller allocated for its own Terminal Window.
  const routedSession = (
    sessionId: TerminalSessionId,
  ): RoutedSessionState | undefined => {
    const state = sessions.get(sessionId);
    if (!state || state.closed || state.exited) {
      reject("ipc", "unknown-session");
      return undefined;
    }
    return state;
  };

  const start = (payload?: unknown): TerminalSessionId => {
    if (disposed) throw new Error("Terminal IPC controller is disposed");
    const launch = terminalSessionLaunch(
      payload,
      () => reject("ipc", "invalid-payload"),
      options.consumeSshLaunch,
    );
    const { ssh } = launch;
    const restored = launch.restoreToken !== undefined;
    // Read before consuming: the saved folder a reopened pane couldn't use.
    const remembered =
      launch.restoreToken === undefined
        ? undefined
        : options.rememberedLayoutFolder?.(launch.restoreToken);
    const restoredCwd = restoredDirectory(launch, options.consumeLayoutLaunch);
    if (launch.surfaceId !== undefined) surfaceFonts.start(launch.surfaceId);
    options.onLayoutActivity?.();
    const workingDirectory =
      restoredCwd ?? workingDirectories.inherited(launch.workingDirectoryOf);

    const sessionId: TerminalSessionId = `s${nextSessionNumber}`;
    nextSessionNumber += 1;
    let startedAt: number | undefined;
    let exitedBeforeRegistration = false;
    let ownerLostBeforeRegistration = false;
    const outputFlow = createTerminalOutputFlow();
    let createdSession: LocalTerminalSession;
    try {
      createdSession = options.createSession(
        {
          onResizeFailure(reason) {
            if (windowId !== undefined)
              writeWindowEvent({ name: "pty.resize-failed", windowId, reason });
          },
          onOutput(data) {
            if (disposed) return;
            if (options.webContents.isDestroyed()) {
              if (sessions.has(sessionId)) closeSession(sessionId);
              else ownerLostBeforeRegistration = true;
              return;
            }
            if (!ssh) {
              workingDirectories.observe(sessionId, data);
              announceFolder(sessionId);
              scheduleFolderLookup(sessionId);
            }
            options.onLayoutActivity?.();
            const outputEnd = outputFlow.record(data);
            if (outputEnd === undefined) {
              closeSession(sessionId);
              return;
            }
            commandMarks.observe(sessionId, data, outputEnd);
            try {
              options.webContents.send(terminalIpc.output, {
                sessionId,
                data,
                end: outputEnd,
              });
            } catch {
              if (sessions.has(sessionId)) closeSession(sessionId);
              else ownerLostBeforeRegistration = true;
              return;
            }
            notifyAgent((observer) => observer.output(sessionId));
          },
          onExit(exit, reportedLaunchKind) {
            if (disposed) return;
            options.onLayoutActivity?.();
            const state = sessions.get(sessionId);
            if (state) state.exited = true;
            else exitedBeforeRegistration = true;
            mirrorTyping.recheck();
            const context = sessionEndContext(
              sessionId,
              state,
              reportedLaunchKind,
              countLiveSessions(sessions),
            );
            try {
              if (!options.webContents.isDestroyed()) {
                options.webContents.send(terminalIpc.exit, {
                  sessionId,
                  ...exit,
                  ...retainedSshExit(exit, !!ssh, state?.closed === true),
                });
              }
              options.onSessionExit(exit, context);
              if (windowId !== undefined) {
                writeWindowEvent({
                  name: "pty.exit",
                  windowId,
                  ...terminalExitOutcome(exit),
                  durationMs: elapsedMilliseconds(startedAt),
                });
              }
            } finally {
              // Failure acknowledgement owns only the immutable context, not the
              // ended session/native wrapper. Native shutdown observes exit first.
              sessions.delete(sessionId);
              notifyAgent((observer) =>
                observer.exited(sessionId, exit.exitCode),
              );
              if (state?.terminalSurfaceFontConfiguration)
                options.onSurfaceFontConfigurationsChanged?.();
              clearTimeout(folderLookups.get(sessionId));
              folderLookups.delete(sessionId);
              folders.delete(sessionId);
              workingDirectories.forget(sessionId);
              commandMarks.forget(sessionId);
            }
          },
        },
        ssh ? undefined : workingDirectory,
        ssh,
        restored,
        sessionId,
        launch.size,
      );
    } catch (cause) {
      if (windowId !== undefined)
        writeWindowEvent({
          name: "pty.exit",
          windowId,
          outcome: "spawn-failure",
          code: null,
          durationMs: elapsedMilliseconds(startedAt),
        });
      throwSessionStartError(
        cause,
        countLiveSessions(sessions),
        options.onSessionStartError,
      );
    }

    if (!exitedBeforeRegistration && !disposed) {
      outputFlow.bind(createdSession);
      workingDirectories.launched(
        sessionId,
        !ssh && createdSession.launchKind !== "explicit-command"
          ? (workingDirectory ?? options.homeDirectory)
          : undefined,
        { remembered, processId: createdSession.processId },
      );
      sessions.set(sessionId, {
        session: createdSession,
        outputFlow,
        ...(launch.surfaceId === undefined && {
          terminalSurfaceFontConfiguration: surfaceFontConfiguration(
            rendererConfiguration.current(),
          ),
        }),
        closed: false,
        exited: false,
      });
      if (launch.surfaceId === undefined)
        options.onSurfaceFontConfigurationsChanged?.();
    }
    startedAt = Date.now();
    if (windowId !== undefined)
      writeWindowEvent({
        name: "pty.control",
        windowId,
        action: "started",
      });
    if (disposed) createdSession.close();
    else if (ownerLostBeforeRegistration) closeSession(sessionId);
    else options.onSessionStarted(sessionId, createdSession.fallbackTitle);
    return sessionId;
  };
  const configuration = (payload?: unknown) => {
    if (payload !== undefined) {
      reject("ipc", "invalid-payload");
      throw new TypeError("Invalid User Configuration payload");
    }
    if (disposed) throw new Error("Terminal IPC controller is disposed");
    return rendererConfiguration.effective();
  };

  const input = (payload?: unknown) => {
    if (!isTerminalSessionInput(payload)) {
      reject("ipc", "invalid-payload");
      return;
    }
    const state = routedSession(payload.sessionId);
    if (!state) return;
    options.onUserInteraction();
    options.onLayoutActivity?.();
    state.session.write(payload.data);
  };
  const trackedInput = (payload?: unknown): TerminalWriteReceipt => {
    if (!isTerminalSessionInput(payload)) {
      reject("ipc", "invalid-payload");
      return "rejected";
    }
    const state = routedSession(payload.sessionId);
    if (!state || !state.session.writeTracked) return "rejected";
    options.onUserInteraction();
    options.onLayoutActivity?.();
    const receipt = state.session.writeTracked(payload.data);
    return isTerminalWriteReceipt(receipt) ? receipt : "unknown";
  };
  const resize = (payload?: unknown) => {
    if (!isTerminalSessionResize(payload)) {
      reject("ipc", "invalid-payload");
      return;
    }
    const state = routedSession(payload.sessionId);
    if (!state) return;
    // This event records the validated request, not native success.
    if (windowId !== undefined)
      writeWindowEvent({
        name: "pty.resize",
        windowId,
        cols: payload.cols,
        rows: payload.rows,
      });
    options.onLayoutActivity?.();
    state.size = { cols: payload.cols, rows: payload.rows };
    state.session.resize(terminalSize(payload));
  };
  const acknowledgeOutput = (payload?: unknown) => {
    const sessionId = acknowledgeTerminalOutput(
      payload,
      (id) => sessions.get(id),
      reject,
    );
    if (sessionId) notifyAgent((observer) => observer.acknowledged(sessionId));
  };
  const liveSession = (sessionId: TerminalSessionId) => {
    const state = sessions.get(sessionId);
    return state && !state.closed && !state.exited ? state : undefined;
  };
  // The only route agent bytes take to a PTY (ADR 0052). It skips the user's
  // interaction hooks, so typing by an agent never clears attention.
  const agentSessions: AgentSessionPort = {
    sessions: () =>
      [...sessions.entries()]
        .filter(([id]) => liveSession(id))
        .map(([sessionId, state]) => ({
          sessionId,
          focused: selection.isFocusedSession(sessionId),
          ...(state.size ?? {}),
        })),
    position: (sessionId) => liveSession(sessionId)?.outputFlow.position(),
    write(sessionId, data) {
      const state = liveSession(sessionId);
      if (disposed || !state?.session.writeTracked) return "rejected";
      const receipt = state.session.writeTracked(data);
      return isTerminalWriteReceipt(receipt) ? receipt : "unknown";
    },
    observe(observer) {
      agentObservers.add(observer);
      return () => agentObservers.delete(observer);
    },
    reportsCommands: commandMarks.reports,
    commandEnd: commandMarks.endAfter,
  };
  const close = (payload?: unknown) => {
    if (!isTerminalSessionClose(payload)) {
      reject("ipc", "invalid-payload");
      return;
    }
    if (!routedSession(payload.sessionId)) return;
    options.onLayoutActivity?.();
    if (windowId !== undefined)
      writeWindowEvent({
        name: "pty.control",
        windowId,
        action: "close-requested",
      });
    closeSession(payload.sessionId, payload.reason);
  };
  const fontData = createFontDataRequest({
    family: () => rendererConfiguration.current().fontFamily,
    retainedFamilies: () =>
      surfaceFonts.active().map(({ fontFamily }) => fontFamily),
    generation: () => fontConfigurationGeneration,
    isDisposed: () => disposed,
    load: loadTerminalFontData,
    reject: () => reject("ipc", "invalid-payload"),
  });
  const localImageBoundary = createLocalImageIpcBoundary({
    load: options.loadLocalImage,
    isOwnerLost: () => disposed || options.webContents.isDestroyed(),
    reject: () => reject("ipc", "invalid-payload"),
  });
  const snippets = async (payload?: unknown) => {
    if (payload !== undefined) {
      reject("ipc", "invalid-payload");
      throw new TypeError("Invalid snippets payload");
    }
    if (disposed) throw new Error("Terminal IPC controller is disposed");
    return options.loadSnippets();
  };
  const bell = (payload?: unknown) => {
    if (!isTerminalSessionReference(payload)) {
      reject("ipc", "invalid-payload");
      return;
    }
    if (!routedSession(payload.sessionId)) return;
    options.onBell(
      payload.sessionId,
      selection.containsSessions([payload.sessionId]),
    );
  };
  // Program text crosses here as plain, bounded data and is never logged.
  const notification = (payload?: unknown) => {
    if (!isTerminalNotificationRequest(payload)) {
      reject("ipc", "invalid-payload");
      return;
    }
    if (!routedSession(payload.sessionId)) return;
    options.onNotification?.(
      payload.sessionId,
      { title: payload.title, body: payload.body },
      selection.containsSessions([payload.sessionId]),
    );
  };
  const openExternalLink = (payload?: unknown) =>
    requestExternalLink(payload, options, operationalEvents, reject);

  return {
    configuration,
    initialLayout(payload) {
      if (disposed || payload !== undefined || initialLayoutRead)
        throw new Error("Unavailable initial layout");
      initialLayoutRead = true;
      // Ordinary hosts, including bounded native fixture compositions, have an
      // explicit no-plan contract. A broken restored-plan provider still throws.
      return options.initialLayout?.() ?? null;
    },
    ...surfaceFonts.requests,
    applyConfiguration(configuration) {
      if (disposed || options.webContents.isDestroyed()) return;
      if (
        rendererConfiguration.current().fontFamily !== configuration.fontFamily
      )
        fontConfigurationGeneration += 1;
      rendererConfiguration.apply(surfaceFonts.configure(configuration));
      selection.refreshTitle();
    },
    applyFullScreen(fullScreen) {
      if (!disposed && !options.webContents.isDestroyed())
        rendererConfiguration.applyFullScreen(fullScreen);
    },
    start,
    input,
    trackedInput,
    agentSessions,
    mirrorTyping,
    resize,
    acknowledgeOutput,
    close,
    tabSelected(payload) {
      options.onLayoutActivity?.();
      selection.tabSelected(payload);
      mirrorTyping.recheck();
      contextMenu.selectionChanged();
    },
    ...createTerminalTitleRequests(routedSession, options, reject),
    tabsEmpty: emptyTabsNotification(options, reject, () => disposed),
    hasBusySelectedSession: selection.hasBusySelectedSession,
    reportedWorkingDirectory(sessionId) {
      return routedSession(sessionId)
        ? workingDirectories.reported(sessionId)
        : undefined;
    },
    refreshDirectories: () => workingDirectories.refresh(),
    // A split starts in its source pane's folder; read the shell's cwd first
    // when that pane never reported one. Synchronous when nothing to read.
    prepareStart(payload) {
      const source =
        payload &&
        typeof payload === "object" &&
        "workingDirectoryOf" in payload &&
        typeof payload.workingDirectoryOf === "string"
          ? payload.workingDirectoryOf
          : undefined;
      return source && workingDirectories.readsProcess(source)
        ? workingDirectories.refresh([source])
        : undefined;
    },
    layoutDirectory: (id) =>
      captureSessionDirectory(
        id,
        nextSessionNumber,
        sessions,
        workingDirectories,
      ),
    claimContextMenuTarget: contextMenu.claim,
    hasBusyFocusedSession: selection.hasBusyFocusedSession,
    hasBusySession,
    hasBusySessionAmong: (sessionIds) =>
      sessionIds.some((sessionId) => {
        const state = sessions.get(sessionId);
        return state !== undefined && isBusy(state);
      }),
    ...clipboardRequests(
      {
        ...options,
        showClipboardContextMenu: contextMenu.show,
      },
      reject,
    ),
    saveExport: exportBoundary(
      options,
      reject,
      () => !disposed && !options.webContents.isDestroyed(),
    ),
    bell,
    notification,
    openExternalLink,
    localImage: localImageBoundary.request,
    snippets,
    fontData,
    activeTerminalSurfaceFontConfigurations: () => [
      ...surfaceFonts.active(),
      ...activeSessionFontConfigurations(sessions.values()),
    ],
    dispose() {
      if (disposed) return;
      disposed = true;
      mirrorTyping.revoke();
      agentObservers.clear();
      contextMenu.selectionChanged();
      surfaceFonts.dispose();
      localImageBoundary.dispose();
      unregister();
      for (const sessionId of [...sessions.keys()]) closeSession(sessionId);
      // Main's native shutdown barrier remains independent of this controller.
      sessions.clear();
      options.onSurfaceFontConfigurationsChanged?.();
    },
  };
}

function countLiveSessions(
  sessions: ReadonlyMap<TerminalSessionId, RoutedSessionState>,
): number {
  return [...sessions.values()].filter((state) => !state.exited).length;
}

function emptyTabsNotification(
  options: TerminalIpcControllerOptions,
  reject: RejectBoundary,
  isDisposed: () => boolean,
): (payload?: unknown) => void {
  return (payload) => {
    if (payload !== undefined && payload !== "rendering-failure") {
      reject("ipc", "invalid-payload");
      return;
    }
    if (!isDisposed() && !options.webContents.isDestroyed())
      options.onTabsEmpty?.(payload);
  };
}

function elapsedMilliseconds(startedAt: number | undefined): number {
  return startedAt === undefined
    ? 0
    : Math.max(0, Math.round(Date.now() - startedAt));
}
