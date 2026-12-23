import { readFile } from "node:fs/promises";
import {
  nodeSettingsFiles,
  revisionOf,
  SettingsFileError,
  type SettingsFile,
  type SettingsFiles,
} from "./settings-files";
export { nodeSettingsFiles, type SettingsFiles } from "./settings-files";
import {
  SETTINGS_FIELDS,
  type SettingsLifetime,
  type SettingsChange,
  type SettingsPath,
  type SettingsResult,
  type SettingsSnapshot,
} from "../shared/settings";
import type { UserConfiguration } from "../shared/user-configuration";
import type { SettingsThemesResult } from "../shared/settings-themes";
import { discoverSettingsThemes } from "./settings-themes";
import { createSettingsQueue } from "./settings-queue";
import { createSettingsThemeDocuments } from "./settings-theme-documents";
import type { SettingsMessage } from "../shared/settings-messages";
import {
  TERMINAL_ACTION_NAMES,
  terminalDefaultKeybinds,
  type TerminalActionName,
  type TerminalKeybinds,
} from "../shared/terminal-keybinds";
import type {
  KeybindState,
  SettingsKeybind,
  SettingsKeybindChange,
} from "../shared/settings-keybinds";
import type { UserConfigurationReloadOutcome } from "./user-configuration-reloader";
import {
  DEFAULT_USER_CONFIGURATION,
  loadUserConfiguration,
  UserConfigurationError,
  resolveUserConfigurationPath,
  type LoadUserConfigurationOptions,
} from "./user-configuration";

export interface SettingsService {
  readonly themeDocumentFiles?: ReturnType<typeof createSettingsThemeDocuments>;
  snapshot(): Promise<SettingsSnapshot>;
  themes(): Promise<SettingsThemesResult>;
  change(change: SettingsChange): Promise<SettingsResult>;
  saveText(text: string, revision: string): Promise<SettingsResult>;
  changeKeybind(change: SettingsKeybindChange): Promise<SettingsResult>;
}

interface CurrentDocument {
  readonly revision: string;
  readonly text: string | null;
  readonly file?: SettingsFile;
  readonly document?: Record<string, unknown>;
  readonly configuration?: UserConfiguration;
  readonly problem?: SettingsMessage;
}

const encoder = new TextEncoder();
const RESTART_SUFFIX = " Fix the file and restart OMXTerm.";

// Persistence adapted from ruscher/omxterm PR #622's preferences service at
// b3c3a4ad6c1f2224bded65873ba0b09a07ec5d38 (MIT).
// Explicit, user-requested writes to config.json. Requests run one at a time;
// consecutive not-started theme/transparency choices coalesce to the latest value.
// A graphical change rereads the file and changes only its own field, so other
// entries, including external edits, are kept; a raw JSON save must start from
// the file's current revision. Every candidate passes the same loader as
// startup before it is written, and nothing is written on open.
export function createSettingsService(options: {
  readonly loadOptions: LoadUserConfigurationOptions;
  readonly reload: () => Promise<UserConfigurationReloadOutcome>;
  readonly files?: SettingsFiles;
}): SettingsService {
  const files = options.files ?? nodeSettingsFiles;
  const configurationPath = resolveUserConfigurationPath(
    options.loadOptions.environment,
    options.loadOptions.homeDirectory,
  );
  const validate = (bytes: Uint8Array) =>
    loadUserConfiguration({ ...options.loadOptions, read: fixedRead(bytes) });

  const readCurrent = async (): Promise<CurrentDocument> => {
    let file: SettingsFile;
    try {
      file = await files.read(configurationPath);
    } catch (cause) {
      return {
        revision: "unreadable",
        text: null,
        problem: { kind: settingsFileError(cause, "read") },
      };
    }
    const revision = revisionOf(file);
    const { bytes } = file;
    if (bytes === null) return { revision, text: null, file };
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return {
        revision,
        text: null,
        file,
        problem: { kind: "utf8" },
      };
    }
    let document: unknown;
    try {
      document = JSON.parse(text);
    } catch {
      return { revision, text, file, problem: { kind: "json" } };
    }
    if (!isRecord(document))
      return { revision, text, file, problem: { kind: "object" } };
    const load = await loadUserConfiguration({
      ...options.loadOptions,
      read: fixedRead(bytes),
    });
    return load.fallback
      ? {
          revision,
          text,
          file,
          document,
          problem: describe(load.fallback.error),
        }
      : { revision, text, file, document, configuration: load.configuration };
  };

  const snapshotOf = (current: CurrentDocument): SettingsSnapshot => ({
    configurationPath,
    platform: options.loadOptions.platform ?? process.platform,
    revision: current.revision,
    text: current.text,
    values: settingsValues(
      current.configuration ?? DEFAULT_USER_CONFIGURATION,
      current.document,
    ),
    ...(current.problem ? { problem: current.problem } : {}),
    keybinds: settingsKeybinds(
      current.configuration?.keybinds ??
        terminalDefaultKeybinds(
          options.loadOptions.platform ?? process.platform,
        ),
      current.document,
    ),
  });

  const conflict = async (): Promise<SettingsResult> => ({
    status: "conflict",
    message: { kind: "conflict" },
    snapshot: snapshotOf(await readCurrent()),
  });

  const commit = async (
    text: string,
    current: CurrentDocument,
  ): Promise<SettingsResult> => {
    // A read failure has no safe destination or revision, including for raw saves.
    if (!current.file)
      return {
        status: "rejected",
        message: current.problem ?? { kind: "read" },
        snapshot: snapshotOf(current),
      };
    const bytes = encoder.encode(text);
    const candidate = await validate(bytes);
    if (candidate.fallback)
      return {
        status: "rejected",
        message: describe(candidate.fallback.error),
        snapshot: snapshotOf(await readCurrent()),
      };
    // A slow check keeps a font already in the file, but can't vouch for a new
    // one: the next launch could reject the whole document for it.
    const { fontFamily, configuredFontMetrics } = candidate.configuration;
    if (
      fontFamily !== undefined &&
      !configuredFontMetrics &&
      fontFamily !== current.configuration?.fontFamily
    )
      return {
        status: "rejected",
        message: describe(
          new UserConfigurationError(
            configurationPath,
            "font.family",
            "the installed font check gave no answer; try saving again",
          ),
        ),
        snapshot: snapshotOf(current),
      };
    // Build the response before writing, using the same UTF-8 decoding as the
    // loader/read snapshots (including BOM removal). Its revision identifies
    // the destination and exact submitted bytes; parsing happens before persistence.
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const savedSnapshot = snapshotOf({
      revision: revisionOf({ ...current.file, bytes }),
      text: decoded,
      document: JSON.parse(decoded) as Record<string, unknown>,
      configuration: candidate.configuration,
    });
    const lifetimes = changedLifetimes(
      current.configuration ?? DEFAULT_USER_CONFIGURATION,
      candidate.configuration,
      options.loadOptions.platform ?? process.platform,
    );
    try {
      if (!(await files.replace(configurationPath, text, current.file)))
        return conflict();
    } catch (cause) {
      if (cause instanceof SettingsFileError && cause.kind === "conflict")
        return conflict();
      return {
        status: "failed",
        message: { kind: settingsFileError(cause, "write") },
        snapshot: snapshotOf(await readCurrent()),
      };
    }
    // Persistence already succeeded. Exceptional consumer/transport failure
    // cannot turn it into a "not saved" response or imply rollback.
    let application: UserConfigurationReloadOutcome;
    try {
      application = await options.reload();
    } catch {
      application = {
        applied: false,
        notice: { kind: "application" },
      };
    }
    return {
      status: "saved",
      // This snapshot belongs to the bytes we saved, not an external edit that
      // might arrive while reload applies. New typing must retain that base.
      snapshot: savedSnapshot,
      application,
      lifetimes,
    };
  };

  // A graphical edit rereads the file and changes only its own entry.
  const edit = async (
    mutate: (document: Record<string, unknown>) => void,
  ): Promise<SettingsResult> => {
    const current = await readCurrent();
    // A parsed but invalid document may be repaired by this very change;
    // the candidate still passes full validation before it is written.
    if (current.problem && !current.document)
      return {
        status: "rejected",
        message: current.problem,
        snapshot: snapshotOf(current),
      };
    const document = structuredClone(current.document ?? { version: 1 });
    mutate(document);
    return commit(`${JSON.stringify(document, null, 2)}\n`, current);
  };

  const queue = createSettingsQueue((change) =>
    edit((document) => setField(document, change.path, change.value)),
  );

  const documents = createSettingsThemeDocuments({ configurationPath });
  return {
    themeDocumentFiles: {
      openTheme: (path) => queue.run(() => documents.openTheme(path)),
      saveTheme: (request) => queue.run(() => documents.saveTheme(request)),
      importTheme: (path) => queue.run(() => documents.importTheme(path)),
      exportTheme: (path, theme) =>
        queue.run(() => documents.exportTheme(path, theme)),
    },
    snapshot: () => queue.run(async () => snapshotOf(await readCurrent())),
    themes: () => queue.run(() => discoverSettingsThemes(configurationPath)),
    change: queue.change,
    changeKeybind: (change) =>
      queue.run(() => edit((document) => setKeybind(document, change))),
    saveText: (text, revision) =>
      queue.run(async () => {
        const current = await readCurrent();
        if (current.revision !== revision)
          return {
            status: "conflict",
            message: { kind: "conflict" },
            snapshot: snapshotOf(current),
          };
        return commit(text, current);
      }),
  };
}

// Sets one dotted path, or removes it (null) together with emptied groups.
export function setField(
  document: Record<string, unknown>,
  fieldPath: SettingsPath,
  value: unknown,
): void {
  const keys = fieldPath.split(".");
  const last = keys.pop()!;
  const parents: Record<string, unknown>[] = [document];
  for (const key of keys) {
    const parent = parents.at(-1)!;
    if (!isRecord(parent[key])) {
      if (value === null) return;
      parent[key] = {};
    }
    parents.push(parent[key] as Record<string, unknown>);
  }
  const target = parents.at(-1)!;
  if (value !== null) {
    target[last] = value;
    return;
  }
  delete target[last];
  for (let index = keys.length - 1; index >= 0; index -= 1) {
    const group = parents[index + 1]!;
    if (Object.keys(group).length > 0) break;
    delete parents[index]![keys[index]!];
  }
}

function settingsValues(
  configuration: UserConfiguration,
  document: Record<string, unknown> | undefined,
): SettingsSnapshot["values"] {
  const theme = isRecord(document?.theme) ? document.theme.path : undefined;
  return {
    language: configuration.language,
    confirmClose: configuration.confirmClose,
    logLevel: configuration.logLevel,
    windowsShell: configuration.windowsShell ?? "",
    "font.family": configuration.fontFamily ?? "",
    "font.size": configuration.fontSize,
    "font.lineHeight": configuration.fontLineHeight,
    "font.ligatures": configuration.fontLigatures,
    "terminal.contextMenuEnabled": configuration.terminalContextMenuEnabled,
    "terminal.padding.top": configuration.terminalPadding.top,
    "terminal.padding.right": configuration.terminalPadding.right,
    "terminal.padding.bottom": configuration.terminalPadding.bottom,
    "terminal.padding.left": configuration.terminalPadding.left,
    "scrollback.lines": configuration.scrollbackLines,
    "keyboard.optionAsAlt": configuration.optionKeyMode,
    "window.auxiliaryPanelSide": configuration.auxiliaryPanelSide,
    "window.transparency": configuration.transparency,
    "window.blur": configuration.blur,
    "window.alwaysOnTop": configuration.alwaysOnTop,
    "window.showTitleBar": configuration.showTitleBar,
    "window.showTabBar": configuration.showTabBar,
    "window.showPaneMarks": configuration.showPaneMarks,
    "theme.path": typeof theme === "string" ? theme : "",
    "notifications.enabled": configuration.notifications.enabled,
    "notifications.sound": configuration.notifications.sound,
    "notifications.soundFile": configuration.notifications.soundFile ?? "",
  };
}

// Inherit removes the action's entry (and an emptied keybinds group); unbound
// writes null; custom writes the accelerator. Other entries are kept.
export function setKeybind(
  document: Record<string, unknown>,
  change: SettingsKeybindChange,
): void {
  const keybinds = isRecord(document.keybinds) ? document.keybinds : {};
  if (change.choice.state === "inherit") delete keybinds[change.action];
  else
    keybinds[change.action] =
      change.choice.state === "unbound" ? null : change.choice.accelerator;
  if (Object.keys(keybinds).length > 0) document.keybinds = keybinds;
  else delete document.keybinds;
}

function settingsKeybinds(
  effective: TerminalKeybinds,
  document: Record<string, unknown> | undefined,
): Partial<Record<TerminalActionName, SettingsKeybind>> {
  const entries = isRecord(document?.keybinds) ? document.keybinds : {};
  return Object.fromEntries(
    TERMINAL_ACTION_NAMES.map((action) => {
      const entry = Object.hasOwn(entries, action)
        ? entries[action]
        : undefined;
      const state: KeybindState =
        entry === undefined ? "inherit" : entry === null ? "unbound" : "custom";
      return [action, { effective: effective[action], state }];
    }),
  );
}

// Serves the candidate bytes to the startup loader instead of the disk.
function fixedRead(bytes: Uint8Array): typeof readFile {
  return (async () => Buffer.from(bytes)) as unknown as typeof readFile;
}

function describe(error: { readonly message: string }): string {
  return error.message.replace(RESTART_SUFFIX, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Compare validated effective values, not document spelling: removing an entry
// can change its lifetime, while explicitly writing its default may be a no-op.
function changedLifetimes(
  before: UserConfiguration,
  after: UserConfiguration,
  platform: string,
): Exclude<SettingsLifetime, "live">[] {
  const previous = settingsValues(before, undefined);
  const next = settingsValues(after, undefined);
  return [
    ...new Set(
      (Object.keys(SETTINGS_FIELDS) as SettingsPath[])
        .filter((field) => field !== "windowsShell" || platform === "win32")
        .filter((field) => previous[field] !== next[field])
        .map((field) => SETTINGS_FIELDS[field].lifetime)
        .filter((lifetime) => lifetime !== "live"),
    ),
  ];
}

function settingsFileError(
  cause: unknown,
  fallback: "read" | "write",
): "symlink" | "target" | "conflict" | "cleanup" | "read" | "write" {
  return cause instanceof SettingsFileError && cause.kind !== "size"
    ? cause.kind
    : fallback;
}
