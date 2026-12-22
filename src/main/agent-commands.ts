/* eslint-disable max-lines -- Keep each agent command's argument checks beside its handler in one table. */
import {
  agentChordSendsNothing,
  agentKeyBytes,
  DEFAULT_AGENT_IDLE_MS,
  DEFAULT_AGENT_READ_LINES,
  hasOnlyKeys,
  isAgentPaneId,
  isPlainRecord,
  MAX_AGENT_IDLE_MS,
  MAX_AGENT_KEYS,
  MAX_AGENT_MATCH_CHARS,
  MAX_AGENT_READ_LINES,
  MAX_AGENT_SEND_BYTES,
  MAX_AGENT_WAIT_MS,
  MIN_AGENT_IDLE_MS,
  parseAgentChord,
  utf8Length,
  type AgentCommand,
  type AgentErrorCode,
  type AgentKeyChord,
} from "../shared/agent-api";
import type {
  AgentPaneRead,
  AgentWindowCommand,
  AgentWindowTab,
} from "../shared/agent-access";
import type { TerminalSessionId } from "../shared/terminal-contract";
import type {
  TerminalActionName,
  TerminalKeybinds,
} from "../shared/terminal-keybinds";
import {
  AGENT_SHORTCUTS,
  agentShortcutList,
  type AgentNativeAction,
} from "./agent-shortcuts";
import { createScreenMatches } from "./agent-screen-match";
import type { AgentNeedsUser } from "./terminal-application";
import type { AgentSessionPort } from "./terminal-ipc-types";

export class AgentApiError extends Error {
  constructor(
    readonly code: AgentErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AgentApiError";
  }
}

export interface AgentPaneText {
  readonly text: string;
  readonly truncated: boolean;
  readonly cols?: number;
  readonly rows?: number;
  /** A screen read's: whether it is the alternate screen. */
  readonly alternate?: boolean;
}

/** The pane modes a send's text depends on. */
export interface AgentPaneModes {
  /** The program enabled bracketed paste (DECSET 2004). */
  readonly bracketedPaste: boolean;
}

const PASTE_START = "\u001b[200~";
const PASTE_END = "\u001b[201~";

/**
 * How long send waits between its text and its keys (#1109). Programs that
 * read a chunk holding text and Enter as a paste (Claude Code) need them in
 * separate reads, which SSH merges up to about 10 ms apart; Codex takes an
 * Enter within 120 ms of a fast run of typed characters as a newline. A
 * long text still drains through tmux after main's write, about 1 to 2 ms
 * per KiB, so the wait grows with it.
 */
export function agentKeysGapMs(textBytes: number): number {
  return 200 + 2 * Math.ceil(textBytes / 1024);
}

export interface AgentCommandsOptions {
  readonly sessions: AgentSessionPort;
  /** The renderer's text for one pane; rejects with an AgentApiError. */
  readonly read: (
    sessionId: TerminalSessionId,
    read: AgentPaneRead,
    signal: AbortSignal,
  ) => Promise<AgentPaneText>;
  /**
   * The bytes the pane's Surface encodes for these keys in its current modes;
   * rejects with an AgentApiError.
   */
  readonly encode: (
    sessionId: TerminalSessionId,
    keys: readonly AgentKeyChord[],
    signal: AbortSignal,
  ) => Promise<string>;
  /**
   * The pane's modes, asked before a multi-line text is written; rejects with
   * an AgentApiError. Without it, text is always typed.
   */
  readonly modes?: (
    sessionId: TerminalSessionId,
    signal: AbortSignal,
  ) => Promise<AgentPaneModes>;
  /** The window's tabs and the session ids of their panes, as it shows them. */
  readonly tabs: (signal: AbortSignal) => Promise<readonly AgentWindowTab[]>;
  /** The action a press chord runs, from the window's effective shortcuts. */
  readonly shortcut?: (chord: string) => TerminalActionName | undefined;
  /** The window's effective shortcuts, rebinds included, for `keys`. */
  readonly keybinds?: () => TerminalKeybinds;
  /**
   * Focuses the pane in the window, selecting its tab, then runs the
   * command; rejects with an AgentApiError. Answers the pane it opened.
   */
  readonly act?: (
    sessionId: TerminalSessionId,
    command: AgentWindowCommand,
    signal: AbortSignal,
  ) => Promise<TerminalSessionId | undefined | void>;
  /** Why closing these sessions is the user's to do, if it is (ADR 0017). */
  readonly closeNeedsUser?: (
    sessionIds: readonly TerminalSessionId[],
  ) => AgentNeedsUser | undefined;
  /**
   * Runs a window action in main on the granted window, unless it's the
   * user's to do; then it runs nothing and says why.
   */
  readonly native?: (action: AgentNativeAction) => AgentNeedsUser | undefined;
  /** Decides which chords the user's own press would send; process.platform. */
  readonly platform?: string;
  readonly now?: () => number;
  /** How long a read or press waits for the window to consume sent output. */
  readonly catchUpMs?: number;
}

export interface AgentCaller {
  readonly pane?: string;
  readonly signal: AbortSignal;
}

const MAX_REMEMBERED_EXITS = 256;
/**
 * How long a pane whose shell never printed a command mark stays quiet
 * before a commandEnd wait says so, instead of running into its timeout.
 */
export const NO_COMMAND_MARKS_QUIET_MS = 1000;
const noCommandMarks = () =>
  new AgentApiError(
    "no-command-marks",
    "This pane's shell doesn't report when commands end (OSC 133); see OMXTerm's shell integration guide, or wait with idle or match.",
  );

const invalid = (message: string) =>
  new AgentApiError("invalid-request", message);

function integer(
  value: unknown,
  name: string,
  min: number,
  max: number,
  fallback?: number,
): number {
  if (value === undefined && fallback !== undefined) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < min)
    throw invalid(`${name} must be an integer from ${min} to ${max}.`);
  if ((value as number) > max)
    throw invalid(`${name} must be an integer from ${min} to ${max}.`);
  return value as number;
}

// A literal, non-empty and bounded; counted in characters, not code units.
function matchText(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 2 * MAX_AGENT_MATCH_CHARS ||
    [...value].length > MAX_AGENT_MATCH_CHARS
  )
    throw invalid(
      `match must be text of 1 to ${MAX_AGENT_MATCH_CHARS} characters.`,
    );
  return value;
}

// wait's arguments but `after`, which is checked against the pane's position.
function waitRequest(args: unknown) {
  const value = argumentsOf(
    args,
    ["pane", "timeoutMs"],
    ["after", "idleMs", "match", "commandEnd"],
  );
  if (!isAgentPaneId(value.pane))
    throw invalid("pane must be an id such as s1.");
  const match = value.match === undefined ? undefined : matchText(value.match);
  if (value.commandEnd !== undefined && typeof value.commandEnd !== "boolean")
    throw invalid("commandEnd must be true or false.");
  const commandEnd = value.commandEnd === true;
  return {
    sessionId: value.pane,
    after: value.after,
    match,
    commandEnd,
    timeoutMs: integer(value.timeoutMs, "timeoutMs", 1, MAX_AGENT_WAIT_MS),
    // With only match or commandEnd, idleness is ignored.
    idleMs:
      (match !== undefined || commandEnd) && value.idleMs === undefined
        ? undefined
        : integer(
            value.idleMs,
            "idleMs",
            MIN_AGENT_IDLE_MS,
            MAX_AGENT_IDLE_MS,
            DEFAULT_AGENT_IDLE_MS,
          ),
  };
}

function argumentsOf(
  args: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> {
  const value = args === undefined ? {} : args;
  if (!isPlainRecord(value) || !hasOnlyKeys(value, required, optional))
    throw invalid("Unexpected or missing arguments.");
  return value;
}

const unsupportedPress = () =>
  new AgentApiError(
    "unsupported-key",
    "press sends Up, Down, Left, Right, Home, End, PageUp, PageDown, Insert, Delete, F1 to F12, Enter, Tab, Escape, Backspace or Space, with any of Ctrl+, Alt+ and Shift+, to the pane; any other chord must be one of the window's shortcuts.",
  );
const NEEDS_USER: Readonly<Record<AgentNeedsUser, string>> = {
  busy: "This needs the user: a program is still running there.",
  confirming: "This needs the user: they are already confirming a close.",
  closing: "This needs the user: the window is closing.",
  "other-windows": "This needs the user: it would close other windows too.",
  dialog: "This needs the user: a dialog is open in this window.",
  elsewhere:
    "This needs the user: they are in another window, and this would take them from it.",
};
const revoked = () =>
  new AgentApiError("revoked", "The user stopped agent access.");

// 1 to MAX_AGENT_KEYS key names, for send and press.
function keyNames(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > MAX_AGENT_KEYS ||
    !value.every((key) => typeof key === "string")
  )
    throw invalid(`keys must list 1 to ${MAX_AGENT_KEYS} key names.`);
  return value as string[];
}

// A chord the user's press turns into nothing is refused like an unknown key.
function pressChords(value: unknown, platform: string): AgentKeyChord[] {
  return keyNames(value).map((name) => {
    const chord = parseAgentChord(name);
    if (!chord || agentChordSendsNothing(chord, platform))
      throw unsupportedPress();
    return chord;
  });
}

// The one shortcut action a press runs, if any. A refused or parked
// shortcut answers before anything happens, whatever else the press holds.
function pressedShortcut(
  names: readonly string[],
  shortcut: AgentCommandsOptions["shortcut"],
): TerminalActionName | undefined {
  const actions = names.map((name) =>
    name.length <= 64 ? shortcut?.(name) : undefined,
  );
  const kinds = actions.map((action) =>
    action === undefined ? undefined : AGENT_SHORTCUTS[action].kind,
  );
  if (kinds.includes("refused"))
    throw new AgentApiError(
      "refused",
      "Only the user can allow or stop agents in this window.",
    );
  const parked = actions[kinds.indexOf("not-yet")];
  const parkedShortcut = parked && AGENT_SHORTCUTS[parked];
  if (parkedShortcut && parkedShortcut.kind === "not-yet")
    throw new AgentApiError("not-yet", `${parked} ${parkedShortcut.why}`);
  const run = actions[kinds.indexOf("run")];
  if (run && names.length > 1) throw invalid("Press a shortcut on its own.");
  return run;
}

// The user's click on a pane, then their press: the window focuses the pane
// (selecting its tab) and runs the action there, or main acts on the granted
// window. A close that would ask to confirm a Busy Session is the user's.
async function runShortcut(
  options: AgentCommandsOptions,
  disposed: () => boolean,
  sessionId: TerminalSessionId,
  action: TerminalActionName,
  signal: AbortSignal,
) {
  const shortcut = AGENT_SHORTCUTS[action];
  if (shortcut.kind !== "run") throw unsupportedPress();
  // Full screen, a new window, closing this one or quitting: main acts on
  // the granted window, whichever one is selected.
  if ("native" in shortcut) {
    if (!options.native) throw unsupportedPress();
    if (disposed()) throw revoked();
    const block = options.native(shortcut.native);
    if (block) throw new AgentApiError("needs-user", NEEDS_USER[block]);
    return { action, pane: sessionId };
  }
  if (!options.act) throw unsupportedPress();
  if (shortcut.closes) {
    // Without a check, assume the close would ask.
    const block =
      options.closeNeedsUser?.(
        await closedBy(shortcut.closes, sessionId, options.tabs, signal),
      ) ?? (options.closeNeedsUser ? undefined : "busy");
    if (block) throw new AgentApiError("needs-user", NEEDS_USER[block]);
  }
  if (disposed()) throw revoked();
  const created = await options
    .act(sessionId, shortcut.command, signal)
    .catch((error: unknown) => {
      if (
        shortcut.command.action === "split" &&
        error instanceof AgentApiError &&
        error.code === "unavailable"
      )
        throw new AgentApiError(
          "unavailable",
          "The window can't split that pane now. A split needs room for two panes.",
        );
      throw error;
    });
  return { action, pane: sessionId, ...(created ? { created } : {}) };
}

// The panes a close would take: the named one, or every pane of its tab.
async function closedBy(
  closes: "pane" | "tab",
  sessionId: TerminalSessionId,
  tabs: AgentCommandsOptions["tabs"],
  signal: AbortSignal,
): Promise<readonly TerminalSessionId[]> {
  if (closes === "pane") return [sessionId];
  const tab = (await tabs(signal)).find((entry) =>
    entry.panes.includes(sessionId),
  );
  if (!tab)
    throw new AgentApiError("unknown-pane", "No such pane in this window.");
  return tab.panes;
}

// Settles when check() returns a value, the signal aborts or time runs out.
// Every change in the window runs the watchers again.
function watch<T>(
  watchers: Set<() => void>,
  signal: AbortSignal,
  timeoutMs: number,
  check: () => T | undefined,
  onTimeout: () => T,
  nextCheckIn?: () => number | undefined,
) {
  return new Promise<T>((resolve, reject) => {
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      watchers.delete(run);
      clearTimeout(timer);
      clearTimeout(idleTimer);
      signal.removeEventListener("abort", abort);
    };
    const run = () => {
      let result: T | undefined;
      try {
        result = check();
      } catch (error) {
        finish();
        reject(error);
        return;
      }
      if (result !== undefined) {
        finish();
        resolve(result);
        return;
      }
      clearTimeout(idleTimer);
      const delay = nextCheckIn?.();
      if (delay !== undefined) idleTimer = setTimeout(run, Math.max(0, delay));
    };
    const abort = () => {
      finish();
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      finish();
      resolve(onTimeout());
    }, timeoutMs);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    watchers.add(run);
    run();
  });
}

// Resolves after ms, or rejects when the signal aborts first.
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

// A pane's sends and presses write one after another, so another request
// can't land between a send's text and its keys.
function paneQueue() {
  const queues = new Map<TerminalSessionId, Promise<void>>();
  return <T>(sessionId: TerminalSessionId, run: () => Promise<T>) => {
    const result = (queues.get(sessionId) ?? Promise.resolve()).then(run);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    queues.set(sessionId, settled);
    void settled.then(() => {
      if (queues.get(sessionId) === settled) queues.delete(sessionId);
    });
    return result;
  };
}

// A text framed as a paste. A paste can't hold its own end marker: refuse
// rather than rewrite the text.
function asPaste(text: string): string {
  if (text.includes(PASTE_END))
    throw invalid("A pasted text can't contain ESC [201~.");
  return PASTE_START + text + PASTE_END;
}

// A multi-line text typed as the user types it: each line break is the
// Enter key (CR), as a keyboard sends it. A shell's tty reads CR and LF
// alike, but Windows PowerShell's PSReadLine reads a typed LF as Ctrl+Enter
// (insert a line above) and cmd.exe drops it (#1126).
function typedLines(text: string): string {
  return text.replace(/\r\n|\n/gu, "\r");
}

// send's text and keys as checked, before anything is written.
function sendRequest(args: unknown) {
  const value = argumentsOf(args, ["pane"], ["text", "keys"]);
  if (!isAgentPaneId(value.pane))
    throw invalid("pane must be an id such as s1.");
  if (value.text === undefined && value.keys === undefined)
    throw invalid("send needs text, keys or both.");
  if (
    value.text !== undefined &&
    (typeof value.text !== "string" || value.text.length === 0)
  )
    throw invalid("text must be a non-empty string.");
  let text = value.text as string | undefined;
  let keys = "";
  if (value.keys !== undefined) {
    for (const key of keyNames(value.keys)) {
      const bytes = key.length <= 32 ? agentKeyBytes(key) : undefined;
      if (bytes === undefined)
        throw new AgentApiError(
          "unsupported-key",
          "Only Enter, Tab, Escape, Backspace, Space and Ctrl+A to Ctrl+Z are supported.",
        );
      keys += bytes;
    }
  }
  // One final line break means "and run it", as it did when text was only
  // typed: it becomes the Enter --enter would add, and only one.
  const ending = /(?:\r\n|\r|\n)$/u.exec(text ?? "");
  if (text !== undefined && ending) {
    text = text.slice(0, ending.index) || undefined;
    if (!keys.endsWith("\r")) keys += "\r";
  }
  // A line break left inside the text may make it a paste: count its markers.
  const multiLine = text !== undefined && /[\r\n]/u.test(text);
  const markers = multiLine ? PASTE_START.length + PASTE_END.length : 0;
  if (
    utf8Length(text ?? "") + markers + utf8Length(keys) >
    MAX_AGENT_SEND_BYTES
  )
    throw new AgentApiError("too-large", "At most 64 KiB per send.");
  return { sessionId: value.pane, text, keys, multiLine };
}

// The window knows its tabs; main knows each pane's size and focus.
async function listTabs(
  options: AgentCommandsOptions,
  args: unknown,
  caller: AgentCaller,
) {
  argumentsOf(args, []);
  const windowTabs = await options.tabs(caller.signal);
  const live = new Map(
    options.sessions.sessions().map((s) => [s.sessionId, s]),
  );
  return {
    tabs: windowTabs.map((tab) => ({
      tab: tab.tab,
      // A title is the program's text: no control characters.
      title: tab.title.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " "),
      selected: tab.selected,
      panes: tab.panes.map((sessionId) => {
        const session = live.get(sessionId);
        return {
          pane: sessionId,
          focused: session?.focused ?? false,
          self: sessionId === caller.pane,
          ...(session?.cols === undefined
            ? {}
            : { cols: session.cols, rows: session.rows }),
          live: session !== undefined,
        };
      }),
    })),
  };
}

// The sooner of two delays, either of which may be missing.
const earliest = (a: number | undefined, b: number | undefined) =>
  a === undefined || b === undefined ? (a ?? b) : Math.min(a, b);

// wait's commandEnd (ADR 0054): the end of the first command past `after`,
// once the window shows it so a read right after has it. A pane whose shell
// never printed a mark says so once it has been quiet for a while.
function commandEndWatch(
  sessions: AgentSessionPort,
  sessionId: TerminalSessionId,
  after: number,
  quietSince: () => number,
) {
  const unmarked = () => !sessions.reportsCommands?.(sessionId);
  return {
    check(current: { sent: number; acknowledged: number }, now: number) {
      const end = sessions.commandEnd?.(sessionId, after);
      if (end && current.acknowledged >= end.offset)
        return { reason: "command-end", ...end };
      if (
        !end &&
        unmarked() &&
        now - quietSince() >= NO_COMMAND_MARKS_QUIET_MS &&
        current.acknowledged >= current.sent
      )
        throw noCommandMarks();
      return undefined;
    },
    nextCheckIn: (now: number) =>
      unmarked() ? NO_COMMAND_MARKS_QUIET_MS - (now - quietSince()) : undefined,
  };
}

/**
 * list, send, read, wait and press for one granted window (ADR 0052). Every
 * pane id is checked against this window's live sessions; another window's
 * ids are simply unknown here.
 */
export function createAgentCommands(options: AgentCommandsOptions) {
  const now = options.now ?? Date.now;
  let disposed = false;
  const lastOutput = new Map<TerminalSessionId, number>();
  // The last position seen per session survives its exit, for `exited`.
  const lastSent = new Map<TerminalSessionId, number>();
  const exits = new Map<
    TerminalSessionId,
    { readonly exitCode: number; readonly offset: number }
  >();
  const screens = createScreenMatches({
    read: options.read,
    shown: (sessionId) => options.sessions.position(sessionId)?.acknowledged,
    changed: () => changed(),
    now,
  });
  const watchers = new Set<() => void>();
  const changed = () => {
    for (const watcher of [...watchers]) watcher();
  };
  const unobserve = options.sessions.observe({
    output(sessionId) {
      lastOutput.set(sessionId, now());
      const sent = options.sessions.position(sessionId)?.sent;
      if (sent !== undefined) lastSent.set(sessionId, sent);
      changed();
    },
    acknowledged: changed,
    exited(sessionId, exitCode) {
      lastOutput.delete(sessionId);
      screens.forget(sessionId);
      exits.set(sessionId, { exitCode, offset: lastSent.get(sessionId) ?? 0 });
      lastSent.delete(sessionId);
      if (exits.size > MAX_REMEMBERED_EXITS)
        exits.delete(exits.keys().next().value!);
      changed();
    },
  });

  const pane = (value: unknown): TerminalSessionId => {
    if (!isAgentPaneId(value)) throw invalid("pane must be an id such as s1.");
    return value;
  };
  const position = (sessionId: TerminalSessionId) => {
    const current = options.sessions.position(sessionId);
    if (current) return current;
    if (exits.has(sessionId))
      throw new AgentApiError("not-live", "The pane's program has ended.");
    throw new AgentApiError("unknown-pane", "No such pane in this window.");
  };

  // Let the window's parser take everything main already sent, so a read
  // right after a send sees its echo and a press its mode. A busy window
  // still answers.
  const caughtUp = (sessionId: TerminalSessionId, signal: AbortSignal) => {
    position(sessionId);
    return watch(
      watchers,
      signal,
      options.catchUpMs ?? 1000,
      () => {
        const current = position(sessionId);
        return current.acknowledged >= current.sent ? true : undefined;
      },
      () => false,
    );
  };

  const inOrder = paneQueue();
  // One agent write, remembered for wait; its offset is the position before.
  // A request queued behind another may reach it after the grant ended.
  const writeInput = (sessionId: TerminalSessionId, data: string) => {
    if (disposed) throw revoked();
    const offset = position(sessionId).sent;
    screens.remember(sessionId, offset);
    const receipt = options.sessions.write(sessionId, data);
    if (receipt === "rejected")
      throw new AgentApiError("not-live", "The pane isn't accepting input.");
    return { receipt, offset };
  };

  const commands: Record<
    AgentCommand,
    (args: unknown, caller: AgentCaller) => unknown
  > = {
    list: (args, caller) => listTabs(options, args, caller),

    // A multi-line text goes as a paste when the pane's program accepts one,
    // as the user's paste would (#1110); any other text is typed, its line
    // breaks as Enter. A final line break is an Enter after it. Keys follow
    // in their own write after a gap, so a program doesn't read them as part
    // of the text (#1109).
    send(args, caller) {
      const { sessionId, text, keys, multiLine } = sendRequest(args);
      position(sessionId);
      return inOrder(sessionId, async () => {
        caller.signal.throwIfAborted();
        let data = text;
        if (text !== undefined && multiLine) {
          if (options.modes) await caughtUp(sessionId, caller.signal);
          const modes = await options.modes?.(sessionId, caller.signal);
          if (disposed) throw revoked();
          data = modes?.bracketedPaste ? asPaste(text) : typedLines(text);
        }
        const { receipt, offset } = writeInput(sessionId, data ?? keys);
        if (data === undefined || keys === "" || receipt !== "accepted")
          return { receipt, offset };
        await pause(agentKeysGapMs(utf8Length(data)), caller.signal);
        // The grant may have ended while send waited; then no keys follow.
        if (disposed) throw revoked();
        const keysReceipt = options.sessions.write(sessionId, keys);
        // The text was written, so a refused key write is a partial send.
        return {
          receipt: keysReceipt === "accepted" ? "accepted" : "unknown",
          offset,
        };
      });
    },

    async read(args, caller) {
      const value = argumentsOf(args, ["pane"], ["lines", "source"]);
      const sessionId = pane(value.pane);
      let read: AgentPaneRead;
      if (value.source === "screen") {
        if (value.lines !== undefined)
          throw invalid("lines is only for the tail source.");
        read = { source: "screen" };
      } else if (value.source === undefined || value.source === "tail") {
        read = {
          source: "tail",
          lines: integer(
            value.lines,
            "lines",
            1,
            MAX_AGENT_READ_LINES,
            DEFAULT_AGENT_READ_LINES,
          ),
        };
      } else throw invalid('source must be "tail" or "screen".');
      await caughtUp(sessionId, caller.signal);
      const acknowledged = position(sessionId).acknowledged;
      const text = await options.read(sessionId, read, caller.signal);
      return {
        text: text.text,
        ...(text.cols === undefined
          ? {}
          : { cols: text.cols, rows: text.rows }),
        offset: acknowledged,
        truncated: text.truncated,
      };
    },

    // A chord that is one of the window's shortcuts runs its action (#1050);
    // named keys are encoded by the window for the pane's current modes, as
    // the user's key would be, then written here in one write.
    async press(args, caller) {
      const value = argumentsOf(args, ["pane", "keys"]);
      const sessionId = pane(value.pane);
      const names = keyNames(value.keys);
      const action = pressedShortcut(names, options.shortcut);
      if (action) {
        position(sessionId);
        return runShortcut(
          options,
          () => disposed,
          sessionId,
          action,
          caller.signal,
        );
      }
      const keys = pressChords(names, options.platform ?? process.platform);
      return inOrder(sessionId, async () => {
        await caughtUp(sessionId, caller.signal);
        const data = await options.encode(sessionId, keys, caller.signal);
        // The grant may have ended while the window encoded.
        if (disposed) throw revoked();
        if (data === "") throw unsupportedPress();
        return writeInput(sessionId, data);
      });
    },

    // What press does with each shortcut, from the table and live shortcuts
    // it matches against (#1051).
    keys(args) {
      argumentsOf(args, []);
      return { shortcuts: agentShortcutList(options) };
    },

    wait(args, caller) {
      const { sessionId, match, commandEnd, timeoutMs, idleMs, ...request } =
        waitRequest(args);
      const startedAt = now();
      const exited = () => {
        const exit = exits.get(sessionId);
        return exit && { reason: "exited", ...exit };
      };
      if (!options.sessions.position(sessionId) && exits.has(sessionId))
        return exited();
      const start = position(sessionId);
      const after = integer(request.after, "after", 0, start.sent, start.sent);
      const screen =
        match === undefined
          ? undefined
          : screens.watch(sessionId, match, after, start.sent, caller.signal);
      const ended = commandEnd
        ? commandEndWatch(options.sessions, sessionId, after, () =>
            Math.max(lastOutput.get(sessionId) ?? 0, startedAt),
          )
        : undefined;
      let last = start;
      return watch<object>(
        watchers,
        caller.signal,
        timeoutMs,
        () => {
          const current = options.sessions.position(sessionId);
          if (!current) {
            const exit = exited();
            if (exit) return exit;
            throw new AgentApiError("unknown-pane", "The pane was closed.");
          }
          last = current;
          const found = screen?.check();
          if (found !== undefined) return { reason: "match", offset: found };
          const end = ended?.check(current, now());
          if (end) return end;
          if (idleMs === undefined) return undefined;
          const quiet = now() - (lastOutput.get(sessionId) ?? 0);
          return current.sent > after &&
            quiet >= idleMs &&
            current.acknowledged >= current.sent
            ? { reason: "idle", offset: current.sent }
            : undefined;
        },
        () => ({ reason: "timeout", offset: last.sent }),
        () => {
          const output = lastOutput.get(sessionId);
          const idle =
            idleMs !== undefined && last.sent > after && output !== undefined
              ? output + idleMs - now()
              : undefined;
          return earliest(idle, ended?.nextCheckIn(now()));
        },
      ).finally(() => screen?.stop());
    },
  };

  return {
    run(command: AgentCommand, args: unknown, caller: AgentCaller) {
      return Promise.resolve().then(() => commands[command](args, caller));
    },
    dispose() {
      disposed = true;
      screens.dispose();
      unobserve();
      watchers.clear();
    },
  };
}

export type AgentCommands = ReturnType<typeof createAgentCommands>;
