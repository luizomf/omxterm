import { execFile } from "node:child_process";
import { open, type FileHandle } from "node:fs/promises";
import { readAppleEmojiShapingInput } from "./apple-emoji-shaping-input";
import path from "node:path";
import { installedFontStyleFaces } from "./installed-font-style-faces";
import { promisify } from "node:util";
import {
  validateInstalledFontFace,
  UnavailableFontStyle,
} from "./installed-font-face-validation";
import {
  MAX_TERMINAL_FONT_BYTES,
  MAX_TERMINAL_FONT_DATA_BYTES,
  type TerminalFontStyle,
} from "../shared/terminal-font-data";

const MACOS_FONT_SCRIPT = `
ObjC.import("AppKit");
ObjC.import("CoreText");
const arguments = $.NSProcessInfo.processInfo.arguments;
const family = ObjC.unwrap(arguments.objectAtIndex(arguments.count - 2));
const size = Number(ObjC.unwrap(arguments.lastObject));
const manager = $.NSFontManager.sharedFontManager;
const members = manager.availableMembersOfFontFamily(family);
if (members.isNil()) {
  JSON.stringify({ status: "missing" });
} else {
  const regularWeight = 5;
  const font = manager.fontWithFamilyTraitsWeightSize(family, 0, regularWeight, size);
  const installedFamily = font.isNil() ? null : ObjC.unwrap(font.familyName);
  const traits = font.isNil() ? 0 : Number(manager.traitsOfFont(font));
  const boldOrItalic = (traits & 3) !== 0;
  const descriptor = font.isNil() ? null : font.fontDescriptor;
  const url = descriptor ? $.CTFontDescriptorCopyAttribute(descriptor, $.kCTFontURLAttribute) : null;
  if (installedFamily !== family || boldOrItalic || !url || url.isNil()) {
    JSON.stringify({ status: "missing-regular" });
  } else {
    const attributes = $.NSDictionary.dictionaryWithObjectForKey(font, $.NSFontAttributeName);
    const cellWidth = Number($("W").sizeWithAttributes(attributes).width);
    const cellHeight = Number(font.ascender - font.descender + Math.max(0, font.leading));
    JSON.stringify({ status: "available", family: installedFamily, postScriptName: ObjC.unwrap(font.fontName), path: ObjC.unwrap(url.path), cellWidth, cellHeight });
  }
}
`;

// Family input travels through the environment. The fixed script invokes no
// shell and never interpolates renderer- or configuration-controlled text.
// GlyphTypeface identifies the actual regular file, unlike GDI family-level
// IsStyleAvailable, which can report regular availability for a bold-only file.
// Enumerate installed faces only: a Typeface constructed from raw family text
// would interpret WPF URI/fallback syntax before exact-name validation.
const WINDOWS_FONT_SCRIPT = `
Add-Type -AssemblyName PresentationCore
$family = $env:OMXTERM_FONT_FAMILY
$candidates = [Windows.Media.Fonts]::SystemTypefaces | Where-Object {
  $_.Style -eq [Windows.FontStyles]::Normal -and $_.Weight.ToOpenTypeWeight() -lt 650
} | Sort-Object @{ Expression = { [Math]::Abs($_.Weight.ToOpenTypeWeight() - 400) } }
foreach ($candidate in $candidates) {
  $glyph = $null
  if (-not $candidate.TryGetGlyphTypeface([ref]$glyph)) { continue }
  $names = @($glyph.FamilyNames.Values) + @($glyph.Win32FamilyNames.Values)
  if ($names -cnotcontains $family -or
      $glyph.StyleSimulations -ne [Windows.Media.StyleSimulations]::None -or
      -not $glyph.FontUri.IsFile) { continue }
  @{ status = 'available'; family = $family; path = $glyph.FontUri.LocalPath } | ConvertTo-Json -Compress; exit
}
@{ status = 'missing-regular' } | ConvertTo-Json -Compress
`;

export interface InstalledFontFamilyMetrics {
  readonly cellWidth: number;
  readonly cellHeight: number;
}

export interface InstalledFontFace extends InstalledFontFamilyMetrics {
  readonly family: string;
  readonly postScriptName?: string;
  readonly style?: TerminalFontStyle;
  readonly path: string;
}

export interface InstalledFontData {
  readonly data: Uint8Array;
  readonly sourceFamily: string;
  readonly faceIndex: number;
}

export interface InstalledFontFamilyData extends InstalledFontData {
  readonly styles: Partial<Record<TerminalFontStyle, InstalledFontData>>;
}

export interface FontMetricsCommandOptions {
  readonly timeoutMs?: number;
  readonly environment?: Readonly<Record<string, string>>;
}

export type FontMetricsCommand = (
  file: string,
  arguments_: readonly string[],
  options?: FontMetricsCommandOptions,
) => Promise<{ readonly stdout: string }>;

/** The lookup gave no answer, which says nothing about the font itself. */
export class InstalledFontLookupError extends Error {}

const lookups = new AbortController();
/** On Windows, quitting with a lookup still running can freeze the app's exit. */
export const stopFontLookups = () => lookups.abort();

const execFileAsync = promisify(execFile);
export const runFontMetricsCommand: FontMetricsCommand = async (
  file,
  arguments_,
  options,
) =>
  execFileAsync(file, [...arguments_], {
    encoding: "utf8",
    maxBuffer: 16_384,
    signal: lookups.signal,
    timeout: options?.timeoutMs ?? 2_000,
    ...(options?.environment
      ? { env: { ...process.env, ...options.environment } }
      : {}),
  }).catch((cause: Error & { code?: unknown; killed?: boolean }) => {
    // Node's message repeats the whole inline script; users see this one.
    throw new InstalledFontLookupError(
      cause.killed && cause.code === null
        ? "Installed font lookup timed out"
        : `Installed font lookup failed (${String(cause.code)})`,
      { cause },
    );
  });

export async function installedFontFamilyMetrics(
  family: string,
  fontSize: number,
  run: FontMetricsCommand = runFontMetricsCommand,
  platform: string = process.platform,
  readFace: (face: InstalledFontFace) => Promise<Uint8Array> = async (face) =>
    (
      await readInstalledFontFamilyFaces(
        face,
        await installedFontStyleFaces(face.family, run, platform),
      )
    ).data,
): Promise<InstalledFontFamilyMetrics | undefined> {
  const face = await resolveInstalledFontFace(family, fontSize, run, platform);
  if (!face) return undefined;
  // Validation includes a bounded readable-font check. Bytes are discarded;
  // the active-family IPC rereads them on demand and keeps no main byte cache.
  await readFace(face);
  return Object.freeze({
    cellWidth: face.cellWidth,
    cellHeight: face.cellHeight,
  });
}

export async function installedFontData(
  family: string,
  run: FontMetricsCommand = runFontMetricsCommand,
  platform: string = process.platform,
  readFace: (
    face: InstalledFontFace,
    maxBytes?: number,
  ) => Promise<Uint8Array> = readInstalledFontFace,
): Promise<Uint8Array | undefined> {
  const face = await resolveInstalledFontFace(family, 16, run, platform);
  return face ? readFace(face) : undefined;
}

export async function installedFontDataForRestty(
  family: string,
  run: FontMetricsCommand = runFontMetricsCommand,
  platform: string = process.platform,
): Promise<InstalledFontFamilyData | undefined> {
  const face = await resolveInstalledFontFace(family, 16, run, platform);
  return face
    ? readInstalledFontFamilyFaces(
        face,
        await installedFontStyleFaces(face.family, run, platform),
      )
    : undefined;
}

/** Reads and validates a resolved regular face and its resolved real styles. */
export async function readInstalledFontFamilyFaces(
  face: InstalledFontFace,
  styleFaces: readonly InstalledFontFace[],
): Promise<InstalledFontFamilyData> {
  const regular = await readInstalledFontFaceData(face);
  const sources = new Map([[face.path, regular.data]]);
  const styles: Partial<Record<TerminalFontStyle, InstalledFontData>> = {};
  let remaining = MAX_TERMINAL_FONT_DATA_BYTES - regular.data.byteLength;
  for (const candidate of styleFaces) {
    try {
      const shared = sources.get(candidate.path);
      const loaded = shared
        ? {
            data: shared,
            ...(await validateInstalledFontFace(candidate, shared)),
          }
        : await readInstalledFontFaceData(candidate, remaining);
      if (!shared) {
        sources.set(candidate.path, loaded.data);
        remaining -= loaded.data.byteLength;
      }
      styles[candidate.style!] = Object.freeze(loaded);
    } catch (error) {
      if (!(error instanceof UnavailableFontStyle)) throw error;
      // The pinned shaper cannot materialize non-default variable instances.
    }
  }
  return Object.freeze({ ...regular, styles: Object.freeze(styles) });
}

export async function installedFallbackFontData(
  run: FontMetricsCommand = runFontMetricsCommand,
  platform: string = process.platform,
  byteBudget: number = MAX_TERMINAL_FONT_DATA_BYTES,
  readFace: (
    face: InstalledFontFace,
    maxBytes?: number,
  ) => Promise<Uint8Array> = readInstalledFontFace,
): Promise<readonly InstalledFallbackFontData[]> {
  return readFallbackFontData(
    await resolveFallbackFontFaces(run, platform),
    byteBudget,
    readFace,
  );
}

/** Resolves the installed OS fallback faces, in precedence order. */
export async function resolveFallbackFontFaces(
  run: FontMetricsCommand,
  platform: string,
): Promise<readonly InstalledFontFace[]> {
  const faces = [];
  for (const family of fallbackFontFamilies(platform)) {
    try {
      const face = await resolveInstalledFontFace(family, 16, run, platform);
      if (face) faces.push(face);
    } catch {
      // OS fallbacks are best-effort additions after the licensed bundled face.
    }
  }
  return Object.freeze(faces);
}

export interface InstalledFallbackFontData {
  readonly family: string;
  readonly data: Uint8Array;
}

/** The OS fallback families, in precedence order, for one platform. */
export function fallbackFontFamilies(platform: string): readonly string[] {
  return platform === "darwin"
    ? [
        "Apple Color Emoji",
        "Hiragino Sans GB",
        // Hiragino has no Hangul syllables; AppleGothic ships with macOS (one face, ~15 MB).
        "AppleGothic",
        "Apple Symbols",
      ]
    : platform === "win32"
      ? [
          "Segoe UI Emoji",
          "Microsoft YaHei UI",
          // YaHei has no Hangul syllables; Malgun Gothic ships with Windows.
          "Malgun Gothic",
          "Segoe UI Symbol",
        ]
      : [
          "Noto Color Emoji",
          "Noto Sans CJK SC",
          "DejaVu Sans Mono",
          "Source Han Sans CN",
        ];
}

/** Reads resolved fallback faces in order, keeping their bytes in budget. */
export async function readFallbackFontData(
  faces: readonly InstalledFontFace[],
  byteBudget: number = MAX_TERMINAL_FONT_DATA_BYTES,
  readFace: (
    face: InstalledFontFace,
    maxBytes?: number,
  ) => Promise<Uint8Array> = readInstalledFontFace,
): Promise<readonly InstalledFallbackFontData[]> {
  const loaded = [];
  let remaining = Math.max(0, byteBudget);
  for (const face of faces) {
    if (remaining === 0) break;
    try {
      const data = await readFace(face, remaining);
      if (data.byteLength <= remaining) {
        loaded.push(Object.freeze({ family: face.family, data }));
        remaining -= data.byteLength;
      }
    } catch {
      // OS fallbacks are best-effort additions after the licensed bundled face.
    }
  }
  return Object.freeze(loaded);
}

export async function resolveInstalledFontFace(
  family: string,
  fontSize: number,
  run: FontMetricsCommand,
  platform: string,
): Promise<InstalledFontFace | undefined> {
  if (platform === "linux") {
    const { stdout } = await run("/usr/bin/fc-match", [
      // Fontconfig does not decode \\0. A literal separator survives its
      // formatter; an extra separator in any field is rejected below.
      "--format=%{family}\u001f%{weight}\u001f%{slant}\u001f%{file}\u001f%{postscriptname}\\n",
      "--",
      `${family}:style=Regular`,
    ]);
    const [installedFamilies, weight, slant, file, postScriptName, extra] =
      stdout.replace(/\n$/u, "").split("\u001f");
    if (
      extra !== undefined ||
      !installedFamilies
        ?.split(",")
        .map((value) => value.trim())
        .includes(family)
    )
      return undefined;
    if (!(["75", "80"].includes(weight ?? "") && slant === "0") || !file)
      return undefined;
    return Object.freeze({
      family,
      path: file,
      ...(postScriptName ? { postScriptName } : {}),
      cellWidth: fontSize * 0.6,
      cellHeight: fontSize * 1.2,
    });
  }

  const { stdout } =
    platform === "win32"
      ? await run(
          windowsPowerShell(),
          ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_FONT_SCRIPT],
          { timeoutMs: 10_000, environment: { OMXTERM_FONT_FAMILY: family } },
        )
      : await run("/usr/bin/osascript", [
          "-l",
          "JavaScript",
          "-e",
          MACOS_FONT_SCRIPT,
          family,
          String(fontSize),
        ]);
  let result: unknown;
  try {
    result = JSON.parse(stdout) as unknown;
  } catch {
    throw invalidFontResult();
  }
  return installedFontFaceFromResult(result, platform, fontSize);
}

export function windowsPowerShell(): string {
  return path.join(
    process.env["SystemRoot"] ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
}

/** Validates one parsed native regular-face answer; throws on invalid data. */
export function installedFontFaceFromResult(
  result: unknown,
  platform: string,
  fontSize: number,
): InstalledFontFace | undefined {
  if (isStatus(result, "missing") || isStatus(result, "missing-regular"))
    return undefined;
  if (!isAvailableResult(result, platform)) throw invalidFontResult();
  return Object.freeze({
    family: result.family,
    ...(result.postScriptName ? { postScriptName: result.postScriptName } : {}),
    path: result.path,
    cellWidth: platform === "win32" ? fontSize * 0.6 : result.cellWidth,
    cellHeight: platform === "win32" ? fontSize * 1.2 : result.cellHeight,
  });
}

export async function readInstalledFontFace(
  face: InstalledFontFace,
  maxBytes: number = MAX_TERMINAL_FONT_BYTES,
): Promise<Uint8Array> {
  return (await readInstalledFontFaceData(face, maxBytes)).data;
}

export async function readInstalledFontFaceData(
  face: InstalledFontFace,
  maxBytes: number = MAX_TERMINAL_FONT_BYTES,
): Promise<InstalledFontData> {
  let handle;
  try {
    handle = await open(face.path, "r");
    const info = await handle.stat();
    if (!info.isFile())
      throw new Error("the selected font face is not a regular file");
    const boundedMaximum = Math.min(MAX_TERMINAL_FONT_BYTES, maxBytes);
    if (info.size <= 0 || info.size > boundedMaximum)
      throw new Error(
        `the selected font face exceeds the ${boundedMaximum}-byte limit`,
      );
    const file = handle;
    const compact =
      face.family === "Apple Color Emoji"
        ? await readAppleEmojiShapingInput(
            (offset, length) => readFontRange(file, offset, length),
            info.size,
          )
        : undefined;
    const bytes = compact ?? (await readFontRange(file, 0, info.size));
    if (!hasSupportedSfntSignature(bytes))
      throw new Error(
        "the selected font face has an unsupported or corrupt format",
      );
    const selection = await validateInstalledFontFace(face, bytes);
    return Object.freeze({ data: bytes, ...selection });
  } catch (cause) {
    if (cause instanceof UnavailableFontStyle) throw cause;
    const detail =
      cause instanceof Error ? cause.message : "unknown read failure";
    throw new Error(
      `Installed font family ${JSON.stringify(face.family)} could not be read: ${detail}`,
    );
  } finally {
    await handle?.close();
  }
}

async function readFontRange(
  handle: FileHandle,
  start: number,
  length: number,
): Promise<Buffer> {
  const bytes = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await handle.read(
      bytes,
      offset,
      length - offset,
      start + offset,
    );
    if (bytesRead === 0)
      throw new Error("the selected font face ended before its declared size");
    offset += bytesRead;
  }
  return bytes;
}

function hasSupportedSfntSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const signature = String.fromCharCode(...bytes.subarray(0, 4));
  return (
    signature === "OTTO" ||
    signature === "ttcf" ||
    signature === "true" ||
    (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)
  );
}

function isStatus(value: unknown, status: string): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).length === 1 &&
    value.status === status
  );
}

function isAvailableResult(
  value: unknown,
  platform: string,
): value is {
  readonly status: "available";
  readonly family: string;
  readonly path: string;
  readonly postScriptName?: string;
  readonly cellWidth: number;
  readonly cellHeight: number;
} {
  if (
    !isRecord(value) ||
    value.status !== "available" ||
    typeof value.family !== "string" ||
    typeof value.path !== "string" ||
    value.path.length === 0
  )
    return false;
  const expected =
    platform === "win32"
      ? ["status", "family", "path"]
      : [
          "status",
          "family",
          "path",
          "postScriptName",
          "cellWidth",
          "cellHeight",
        ];
  return (
    (Object.keys(value).length === expected.length ||
      (platform !== "win32" &&
        value.postScriptName === undefined &&
        Object.keys(value).length === expected.length - 1)) &&
    Object.keys(value).every((key) => expected.includes(key)) &&
    (value.postScriptName === undefined ||
      typeof value.postScriptName === "string") &&
    (platform === "win32" ||
      (isPositiveFiniteNumber(value.cellWidth) &&
        isPositiveFiniteNumber(value.cellHeight)))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}
function invalidFontResult(): InstalledFontLookupError {
  return new InstalledFontLookupError(
    "Installed font family lookup returned invalid data",
  );
}
