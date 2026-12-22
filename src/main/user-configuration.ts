import { validateLanguage } from "./user-configuration-language";
import { notificationPreferences } from "./user-configuration-notifications";
import { lstat, readFile, stat } from "node:fs/promises";
import { windowsShellTargetIsFile } from "./user-configuration-windows-shell";
import path from "node:path";
import type {
  OperationalLogLevel,
  UserConfiguration,
} from "../shared/user-configuration";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  DEFAULT_SCROLLBACK_LINES,
  DEFAULT_TERMINAL_FONT_LIGATURES,
  DEFAULT_TERMINAL_LINE_HEIGHT,
  DEFAULT_TERMINAL_PADDING,
  DEFAULT_TERMINAL_FONT_SIZE,
  MAX_TERMINAL_LINE_HEIGHT,
  MAX_TERMINAL_PADDING,
  MAX_SCROLLBACK_LINES,
  MAX_TERMINAL_FONT_SIZE,
  MIN_TERMINAL_LINE_HEIGHT,
  MIN_TERMINAL_PADDING,
  MIN_TERMINAL_FONT_SIZE,
} from "../shared/user-configuration";
import { answeredFontCheck } from "./answered-font-check";
import type { InstalledFontFamilyMetrics } from "./installed-font-family";
import { isTerminalFontFamily } from "../shared/terminal-font-data";
import { DEFAULT_TERMINAL_THEME } from "../shared/terminal-theme";
import {
  canonicalAccelerator,
  DEFAULT_TERMINAL_KEYBINDS,
  displayAccelerator,
  isValidAccelerator,
  shadowedControlKeyBindings,
  terminalDefaultKeybinds,
  TERMINAL_ACTION_NAMES,
  type TerminalActionName,
  type TerminalKeybinds,
} from "../shared/terminal-keybinds";
import { loadTerminalTheme, TerminalThemeError } from "./terminal-theme";
import {
  isUserConfigurationPathAbsent,
  resolveUserConfigurationPath,
} from "./user-configuration-path";
export { resolveUserConfigurationPath } from "./user-configuration-path";
import {
  UserConfigurationError,
  userConfigurationDiagnostic,
} from "./user-configuration-error";
export {
  UserConfigurationError,
  userConfigurationDiagnostic,
  configurationRejectionReason,
  type ConfigurationRejectionReason,
} from "./user-configuration-error";

export const USER_CONFIGURATION_VERSION = 1;

export const DEFAULT_USER_CONFIGURATION: UserConfiguration = Object.freeze({
  version: USER_CONFIGURATION_VERSION,
  confirmClose: true,
  language: "en-US",
  logLevel: "info",
  fontSize: DEFAULT_TERMINAL_FONT_SIZE,
  fontLineHeight: DEFAULT_TERMINAL_LINE_HEIGHT,
  fontLigatures: DEFAULT_TERMINAL_FONT_LIGATURES,
  terminalPadding: DEFAULT_TERMINAL_PADDING,
  terminalContextMenuEnabled: true,
  scrollbackLines: DEFAULT_SCROLLBACK_LINES,
  optionKeyMode: "none",
  auxiliaryPanelSide: "right",
  alwaysOnTop: false,
  blur: false,
  transparency: 0,
  showTitleBar: true,
  showTabBar: true,
  showPaneMarks: true,
  terminalTheme: DEFAULT_TERMINAL_THEME,
  keybinds: DEFAULT_TERMINAL_KEYBINDS,
  notifications: DEFAULT_NOTIFICATION_PREFERENCES,
});

export interface LoadUserConfigurationOptions {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly homeDirectory: string;
  readonly getInstalledFontFamilyMetrics: (
    family: string,
    fontSize: number,
  ) => Promise<InstalledFontFamilyMetrics | undefined>;
  // How long to wait for the installed-font check. Without it, until the check
  // ends by itself.
  readonly fontCheckGraceMs?: number;
  readonly read?: typeof readFile;
  readonly inspectWindowsShell?: typeof stat;
  readonly inspectWindowsShellLink?: typeof lstat;
  readonly platform?: NodeJS.Platform | string;
}

export interface LoadedUserConfiguration extends UserConfiguration {
  readonly configuredFontMetrics?: InstalledFontFamilyMetrics;
}

export type UserConfigurationFallbackSurface = "configuration" | "theme";

export interface UserConfigurationFallback {
  readonly surface: UserConfigurationFallbackSurface;
  readonly error: UserConfigurationError;
}

export interface UserConfigurationLoad {
  readonly configuration: LoadedUserConfiguration;
  readonly selectedTerminalThemePath?: string;
  readonly fallback?: UserConfigurationFallback;
  // Non-fatal notices for a valid configuration that stays active (#102).
  readonly warnings?: readonly string[];
}

export {
  startupUserFileNotices,
  userConfigurationFallbackNotice,
} from "./user-configuration-notices";

// Warn about the swallowed control key, never the raw accelerator contents.
export function keybindPortabilityWarnings(
  keybinds: TerminalKeybinds,
  configurationPath: string,
  platform: string,
): readonly string[] {
  return shadowedControlKeyBindings(keybinds, platform).map(
    ({ action, controlKey, shadows }) =>
      userConfigurationDiagnostic(
        configurationPath,
        `keybinds.${action}`,
        `resolves to ${controlKey}, which shadows the terminal's ${shadows} control key on this platform. The keybind stays active, so ${controlKey} no longer reaches the shell`,
      ),
  );
}

export async function loadUserConfiguration(
  options: LoadUserConfigurationOptions,
): Promise<UserConfigurationLoad> {
  const defaultKeybinds = terminalDefaultKeybinds(options.platform ?? "darwin");
  const defaultConfiguration =
    defaultKeybinds === DEFAULT_TERMINAL_KEYBINDS
      ? DEFAULT_USER_CONFIGURATION
      : Object.freeze({
          ...DEFAULT_USER_CONFIGURATION,
          keybinds: defaultKeybinds,
        });
  const configurationPath = resolveUserConfigurationPath(
    options.environment,
    options.homeDirectory,
  );
  // A config.json failure uses defaults and keeps its precise diagnostic.
  const configurationFallback = (
    location: string | undefined,
    reason: string,
  ): UserConfigurationLoad =>
    Object.freeze({
      configuration: defaultConfiguration,
      fallback: Object.freeze({
        surface: "configuration" as const,
        error: new UserConfigurationError(configurationPath, location, reason),
      }),
    });

  let bytes: Uint8Array;
  try {
    bytes = await (options.read ?? readFile)(configurationPath);
  } catch (cause) {
    if (
      isNotFound(cause) &&
      (await isUserConfigurationPathAbsent(configurationPath))
    )
      return Object.freeze({ configuration: defaultConfiguration });
    return configurationFallback(undefined, "the file could not be read");
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return configurationFallback(undefined, "the file is not valid UTF-8");
  }

  let document: unknown;
  try {
    document = JSON.parse(text) as unknown;
  } catch {
    return configurationFallback(undefined, "the file is not valid JSON");
  }
  const declaredFontFamily = configuredFontFamily(document);
  let preliminary: UserConfiguration;
  try {
    preliminary = validateUserConfiguration(
      document,
      configurationPath,
      new Set(declaredFontFamily === undefined ? [] : [declaredFontFamily]),
      defaultKeybinds,
      options.platform ?? "darwin",
    );
  } catch (cause) {
    if (cause instanceof UserConfigurationError)
      return configurationFallback(cause.location, cause.reason);
    throw cause;
  }
  if (
    (options.platform ?? "darwin") === "win32" &&
    preliminary.windowsShell !== undefined
  ) {
    let finalTargetIsFile: boolean;
    try {
      finalTargetIsFile = await windowsShellTargetIsFile(
        preliminary.windowsShell,
        options.inspectWindowsShell ?? stat,
        options.inspectWindowsShellLink ?? lstat,
      );
    } catch {
      return configurationFallback(
        "windowsShell",
        "the final target could not be inspected",
      );
    }
    if (!finalTargetIsFile)
      return configurationFallback(
        "windowsShell",
        "the final target must be an existing regular file",
      );
  }
  // Keybinds are valid but may still shadow PTY control keys on this platform;
  // that is a non-fatal warning, not a fallback (#102).
  const keybindWarnings = keybindPortabilityWarnings(
    preliminary.keybinds,
    configurationPath,
    options.platform ?? "darwin",
  );
  const warnings =
    keybindWarnings.length > 0
      ? { warnings: Object.freeze(keybindWarnings) }
      : {};
  const configuredThemePath = selectedTerminalThemePath(
    document,
    configurationPath,
  );
  let terminalTheme = DEFAULT_TERMINAL_THEME;
  let themeFallback: UserConfigurationFallback | undefined;
  if (configuredThemePath) {
    try {
      terminalTheme = await loadTerminalTheme(configuredThemePath);
    } catch (cause) {
      if (!(cause instanceof TerminalThemeError)) throw cause;
      themeFallback = Object.freeze({
        surface: "theme" as const,
        error: new UserConfigurationError(
          configurationPath,
          "theme.path",
          cause.message,
        ),
      });
    }
  }
  if (preliminary.fontFamily !== undefined) {
    let configuredFontMetrics:
      InstalledFontFamilyMetrics | "unanswered" | undefined;
    try {
      configuredFontMetrics = await answeredFontCheck(
        options.getInstalledFontFamilyMetrics(
          preliminary.fontFamily,
          preliminary.fontSize,
        ),
        options.fontCheckGraceMs,
      );
    } catch (cause) {
      const detail =
        cause instanceof Error
          ? cause.message.slice(0, 2_048)
          : "installed font families could not be discovered";
      return configurationFallback(
        "font.family",
        `installed font could not be validated: ${detail}`,
      );
    }
    if (configuredFontMetrics === undefined)
      return configurationFallback(
        "font.family",
        "must exactly name an installed font family",
      );
    return Object.freeze({
      configuration: Object.freeze({
        ...preliminary,
        terminalTheme,
        // A slow machine doesn't make the file wrong: keep it. Each tab loads
        // the font itself and reports it when it can't (#1244).
        ...(configuredFontMetrics === "unanswered"
          ? {}
          : { configuredFontMetrics }),
      }),
      ...(configuredThemePath
        ? { selectedTerminalThemePath: configuredThemePath }
        : {}),
      ...(themeFallback ? { fallback: themeFallback } : {}),
      ...warnings,
    });
  }
  return Object.freeze({
    configuration: Object.freeze({ ...preliminary, terminalTheme }),
    ...(configuredThemePath
      ? { selectedTerminalThemePath: configuredThemePath }
      : {}),
    ...(themeFallback ? { fallback: themeFallback } : {}),
    ...warnings,
  });
}

function configuredFontFamily(document: unknown): string | undefined {
  if (
    typeof document !== "object" ||
    document === null ||
    Array.isArray(document)
  )
    return undefined;
  const font = (document as Record<string, unknown>).font;
  if (!(
    typeof font === "object" &&
    font !== null &&
    !Array.isArray(font) &&
    "family" in font
  ))
    return undefined;
  const family = (font as Record<string, unknown>).family;
  return typeof family === "string" ? family : undefined;
}

export function validateUserConfiguration(
  document: unknown,
  configurationPath: string,
  installedFontFamilies: ReadonlySet<string>,
  defaultKeybinds: TerminalKeybinds = DEFAULT_TERMINAL_KEYBINDS,
  platform: string = "darwin",
): UserConfiguration {
  const root = requireObject(document, configurationPath, "$", "an object");
  rejectUnknownKeys(root, configurationPath, "$", [
    "version",
    "language",
    "confirmClose",
    "logLevel",
    "windowsShell",
    "font",
    "terminal",
    "scrollback",
    "keyboard",
    "window",
    "theme",
    "keybinds",
    "notifications",
  ]);
  if (!("version" in root)) fail(configurationPath, "version", "is required");
  if (root.version !== USER_CONFIGURATION_VERSION)
    fail(configurationPath, "version", "must be 1");

  const font = optionalObject(root.font, configurationPath, "font");
  const scrollback = optionalObject(
    root.scrollback,
    configurationPath,
    "scrollback",
  );
  const terminal = optionalObject(root.terminal, configurationPath, "terminal");
  const padding = optionalObject(
    terminal?.padding,
    configurationPath,
    "terminal.padding",
  );
  const keyboard = optionalObject(root.keyboard, configurationPath, "keyboard");
  const window = optionalObject(root.window, configurationPath, "window");
  const theme = optionalObject(root.theme, configurationPath, "theme");
  const keybinds = optionalObject(root.keybinds, configurationPath, "keybinds");
  if (font)
    rejectUnknownKeys(font, configurationPath, "font", [
      "family",
      "size",
      "lineHeight",
      "ligatures",
    ]);
  if (terminal)
    rejectUnknownKeys(terminal, configurationPath, "terminal", [
      "padding",
      "contextMenuEnabled",
    ]);
  if (padding)
    rejectUnknownKeys(padding, configurationPath, "terminal.padding", [
      "top",
      "right",
      "bottom",
      "left",
    ]);
  if (scrollback)
    rejectUnknownKeys(scrollback, configurationPath, "scrollback", ["lines"]);
  if (keyboard)
    rejectUnknownKeys(keyboard, configurationPath, "keyboard", ["optionAsAlt"]);
  if (window)
    rejectUnknownKeys(window, configurationPath, "window", [
      "alwaysOnTop",
      "auxiliaryPanelSide",
      "blur",
      "transparency",
      "showTitleBar",
      "showTabBar",
      "showPaneMarks",
    ]);
  if (theme) rejectUnknownKeys(theme, configurationPath, "theme", ["path"]);
  if (keybinds)
    rejectUnknownKeys(
      keybinds,
      configurationPath,
      "keybinds",
      TERMINAL_ACTION_NAMES,
    );
  const terminalKeybinds = validateTerminalKeybinds(
    keybinds,
    configurationPath,
    defaultKeybinds,
    platform,
  );

  if (theme) {
    if (!("path" in theme))
      fail(configurationPath, "theme.path", "is required");
    if (
      typeof theme.path !== "string" ||
      theme.path.length === 0 ||
      theme.path.includes("\0")
    )
      fail(
        configurationPath,
        "theme.path",
        "must be a non-empty string without a NUL character",
      );
  }

  const windowsShell = validateWindowsShell(
    root.windowsShell,
    configurationPath,
    platform,
  );

  const fontFamily = font?.family;
  if (fontFamily !== undefined) {
    if (!isTerminalFontFamily(fontFamily))
      fail(
        configurationPath,
        "font.family",
        "must be a printable family name of at most 256 characters",
      );
    if (!installedFontFamilies.has(fontFamily))
      fail(
        configurationPath,
        "font.family",
        "must exactly name an installed font family",
      );
  }

  const fontSize = integerInRange(
    font?.size,
    configurationPath,
    "font.size",
    MIN_TERMINAL_FONT_SIZE,
    MAX_TERMINAL_FONT_SIZE,
    DEFAULT_TERMINAL_FONT_SIZE,
  );
  const fontLineHeight = numberInRange(
    font?.lineHeight,
    configurationPath,
    "font.lineHeight",
    MIN_TERMINAL_LINE_HEIGHT,
    MAX_TERMINAL_LINE_HEIGHT,
    DEFAULT_TERMINAL_LINE_HEIGHT,
  );
  const fontLigatures = optionalBoolean(
    font?.ligatures,
    configurationPath,
    "font.ligatures",
    DEFAULT_TERMINAL_FONT_LIGATURES,
  );
  const readPadding = (side: keyof typeof DEFAULT_TERMINAL_PADDING) =>
    integerInRange(
      padding?.[side],
      configurationPath,
      `terminal.padding.${side}`,
      MIN_TERMINAL_PADDING,
      MAX_TERMINAL_PADDING,
      DEFAULT_TERMINAL_PADDING[side],
    );
  const terminalPadding = Object.freeze({
    top: readPadding("top"),
    right: readPadding("right"),
    bottom: readPadding("bottom"),
    left: readPadding("left"),
  });
  const scrollbackLines = integerInRange(
    scrollback?.lines,
    configurationPath,
    "scrollback.lines",
    0,
    MAX_SCROLLBACK_LINES,
    DEFAULT_SCROLLBACK_LINES,
  );
  const confirmClose = optionalBoolean(
    root.confirmClose,
    configurationPath,
    "confirmClose",
    true,
  );
  const logLevel = optionalEnum(
    root.logLevel,
    configurationPath,
    "logLevel",
    ["error", "info", "debug"] as const,
    "info",
  ) as OperationalLogLevel;
  const language = validateLanguage(root.language, configurationPath);
  const optionKeyMode = optionalEnum(
    keyboard?.optionAsAlt,
    configurationPath,
    "keyboard.optionAsAlt",
    ["none", "left", "right", "both"] as const,
    "none",
  );

  return Object.freeze({
    version: USER_CONFIGURATION_VERSION,
    language,
    confirmClose,
    logLevel,
    ...(windowsShell === undefined ? {} : { windowsShell }),
    ...(fontFamily === undefined ? {} : { fontFamily }),
    fontSize,
    fontLineHeight,
    fontLigatures,
    terminalPadding,
    terminalContextMenuEnabled: optionalBoolean(
      terminal?.contextMenuEnabled,
      configurationPath,
      "terminal.contextMenuEnabled",
      true,
    ),
    scrollbackLines,
    optionKeyMode,
    ...windowPreferences(window, configurationPath),
    terminalTheme: DEFAULT_TERMINAL_THEME,
    keybinds: terminalKeybinds,
    notifications: notificationPreferences(root, configurationPath, platform),
  });
}

function windowPreferences(
  window: Record<string, unknown> | undefined,
  configurationPath: string,
) {
  const read = (key: string, fallback: boolean) =>
    optionalBoolean(
      window?.[key],
      configurationPath,
      `window.${key}`,
      fallback,
    );
  return {
    auxiliaryPanelSide: optionalEnum(
      window?.auxiliaryPanelSide,
      configurationPath,
      "window.auxiliaryPanelSide",
      ["left", "right"] as const,
      "right",
    ),
    alwaysOnTop: read("alwaysOnTop", false),
    blur: read("blur", false),
    transparency: numberInRange(
      window?.transparency,
      configurationPath,
      "window.transparency",
      0,
      1,
      0,
    ),
    showTitleBar: read("showTitleBar", true),
    showTabBar: read("showTabBar", true),
    showPaneMarks: read("showPaneMarks", true),
  };
}

function validateWindowsShell(
  value: unknown,
  configurationPath: string,
  platform: string,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0 || value.includes("\0"))
    fail(
      configurationPath,
      "windowsShell",
      "must be a non-empty string without a NUL character",
    );
  if (platform === "win32" && !path.win32.isAbsolute(value))
    fail(
      configurationPath,
      "windowsShell",
      "must be an absolute Windows filesystem path",
    );
  return value;
}

const INVALID_KEYBIND =
  "must be null or an accelerator with one key and at least one non-Shift modifier (function keys F1-F24 may stand alone)";

function validateTerminalKeybinds(
  keybinds: Record<string, unknown> | undefined,
  configurationPath: string,
  defaultKeybinds: TerminalKeybinds,
  platform: string,
): TerminalKeybinds {
  if (!keybinds) return defaultKeybinds;
  const effective: Record<TerminalActionName, string | null> = {
    ...defaultKeybinds,
  };
  for (const action of TERMINAL_ACTION_NAMES) {
    const value = keybinds[action];
    if (value === undefined) continue;
    if (
      value !== null &&
      (typeof value !== "string" || !isValidAccelerator(value))
    )
      fail(configurationPath, `keybinds.${action}`, INVALID_KEYBIND);
    effective[action] = value;
  }
  // Duplicates are judged on the effective map. An explicit entry wins over
  // another action's default: that default is dropped (the action becomes
  // unbound), so a new default never invalidates an existing file. Two
  // explicit entries on one key are an error. Diagnostics name actions and the
  // parsed key identity, never raw accelerator contents. A null entry holds no
  // shortcut.
  const explicit = (action: TerminalActionName) =>
    keybinds[action] !== undefined;
  const actionsByAccelerator = new Map<string, TerminalActionName>();
  for (const action of TERMINAL_ACTION_NAMES) {
    const value = effective[action];
    if (value === null) continue;
    const canonical = canonicalAccelerator(value, platform);
    if (canonical === undefined)
      fail(configurationPath, `keybinds.${action}`, INVALID_KEYBIND);
    const holder = actionsByAccelerator.get(canonical);
    if (holder === undefined) {
      actionsByAccelerator.set(canonical, action);
      continue;
    }
    if (explicit(action) !== explicit(holder)) {
      const [winner, loser] = explicit(action)
        ? [action, holder]
        : [holder, action];
      effective[loser] = null;
      actionsByAccelerator.set(canonical, winner);
      continue;
    }
    // Defaults never collide with each other, so both entries are explicit.
    fail(
      configurationPath,
      `keybinds.${action}`,
      `conflicts with the "${holder}" keybind on ${displayAccelerator(value, platform)}. Choose another shortcut for one of them, or set one of them to null to disable its shortcut`,
    );
  }
  return Object.freeze(effective);
}

function selectedTerminalThemePath(
  document: unknown,
  configurationPath: string,
): string | undefined {
  if (
    typeof document !== "object" ||
    document === null ||
    Array.isArray(document)
  )
    return undefined;
  const theme = (document as Record<string, unknown>).theme;
  if (theme === undefined) return undefined;
  const selectedPath = (theme as Record<string, unknown>).path as string;
  return path.isAbsolute(selectedPath)
    ? selectedPath
    : path.resolve(path.dirname(configurationPath), selectedPath);
}

function isNotFound(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    cause.code === "ENOENT"
  );
}

function requireObject(
  value: unknown,
  configurationPath: string,
  location: string,
  expected: string,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    fail(configurationPath, location, `must be ${expected}`);
  return value as Record<string, unknown>;
}

function optionalObject(
  value: unknown,
  configurationPath: string,
  location: string,
): Record<string, unknown> | undefined {
  return value === undefined
    ? undefined
    : requireObject(value, configurationPath, location, "an object");
}

function rejectUnknownKeys(
  value: Record<string, unknown>,
  configurationPath: string,
  location: string,
  allowed: readonly string[],
): void {
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown !== undefined)
    fail(configurationPath, `${location}.${unknown}`, "is unknown");
}

function integerInRange(
  value: unknown,
  configurationPath: string,
  location: string,
  minimum: number,
  maximum: number,
  defaultValue: number,
): number {
  if (value === undefined) return defaultValue;
  if (!Number.isFinite(value) || !Number.isInteger(value))
    fail(configurationPath, location, "must be a finite integer");
  if ((value as number) < minimum || (value as number) > maximum)
    fail(
      configurationPath,
      location,
      `must be from ${minimum} through ${maximum}`,
    );
  return value as number;
}

function numberInRange(
  value: unknown,
  configurationPath: string,
  location: string,
  minimum: number,
  maximum: number,
  defaultValue: number,
): number {
  if (value === undefined) return defaultValue;
  if (typeof value !== "number" || !Number.isFinite(value))
    fail(configurationPath, location, "must be a finite number");
  if (value < minimum || value > maximum)
    fail(
      configurationPath,
      location,
      `must be from ${minimum} through ${maximum}`,
    );
  return value;
}

function optionalBoolean(
  value: unknown,
  configurationPath: string,
  location: string,
  defaultValue: boolean,
): boolean {
  if (value === undefined) return defaultValue;
  if (typeof value !== "boolean")
    fail(configurationPath, location, "must be a boolean");
  return value;
}

function optionalEnum<const Values extends readonly string[]>(
  value: unknown,
  configurationPath: string,
  location: string,
  values: Values,
  defaultValue: Values[number],
): Values[number] {
  if (value === undefined) return defaultValue;
  if (typeof value !== "string" || !values.includes(value))
    fail(configurationPath, location, `must be ${values.join(", ")}`);
  return value as Values[number];
}

function fail(
  configurationPath: string,
  location: string | undefined,
  reason: string,
): never {
  throw new UserConfigurationError(configurationPath, location, reason);
}
