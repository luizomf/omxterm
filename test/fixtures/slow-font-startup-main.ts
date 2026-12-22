import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { app, BrowserWindow, dialog } from "electron";
import { mkdirSync, writeFileSync, writeSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type * as NodePty from "node-pty";
import { spawnFixturePty } from "./native-fixture-pty";
import { nativeFixturePlatform } from "./restty-host-platform";

// The separately built, unchanged production main starts here with a valid
// config.json, while the operating system's first font lookup hangs (#1244).
const root = path.dirname(fileURLToPath(import.meta.url));
const family = nativeFixturePlatform.configuredFontFamily;
const home = path.join(root, "home");
mkdirSync(home, { recursive: true });
for (const name of ["userData", "sessionData"] as const) {
  mkdirSync(path.join(root, name), { recursive: true });
  app.setPath(name, path.join(root, name));
}
const userInfo = os.userInfo;
os.userInfo = ((...args: Parameters<typeof userInfo>) => ({
  ...userInfo(...args),
  homedir: home,
})) as typeof userInfo;

type Lookup = (
  file: string,
  args: string[],
  options?: { env?: NodeJS.ProcessEnv },
) => Promise<{ stdout: string }>;
const execFile = childProcess.execFile;
const lookup = promisify(execFile) as unknown as Lookup;
let hung = false;
let hanging = false;
const hangFirstLookup: Lookup = async (file, args, options) => {
  const asksFamily =
    options?.env?.["OMXTERM_FONT_FAMILY"] === family ||
    args.some((argument) => argument.startsWith(family));
  if (hung || !asksFamily) return lookup(file, args, options);
  hung = hanging = true;
  // The real command and its real time limit; only its start is delayed.
  const [slowFile, slowArgs] =
    process.platform === "win32"
      ? [file, [...args.slice(0, -1), `Start-Sleep 60; ${args.at(-1)}`]]
      : process.platform === "darwin"
        ? [
            file,
            args.map((argument, index) =>
              args[index - 1] === "-e" ? `delay(60);${argument}` : argument,
            ),
          ]
        : ["/bin/sleep", ["60"]];
  try {
    return await lookup(slowFile as string, slowArgs as string[], options);
  } finally {
    hanging = false;
  }
};
childProcess.execFile = Object.assign(
  (...args: Parameters<typeof execFile>) => execFile(...args),
  { [promisify.custom]: hangFirstLookup },
) as unknown as typeof execFile;
syncBuiltinESMExports();

const configurationDirectory = path.join(root, "config", "omxterm");
mkdirSync(configurationDirectory, { recursive: true });
writeFileSync(
  path.join(configurationDirectory, "config.json"),
  JSON.stringify({
    version: 1,
    confirmClose: false,
    font: { family, size: 21 },
  }),
);

function fail(error: unknown) {
  writeSync(2, `${error instanceof Error ? error.stack : String(error)}\n`);
  app.exit(1);
}
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
dialog.showErrorBox = (title, content) =>
  fail(new Error(`${title} ${content}`));

const pty = createRequire(import.meta.url)("node-pty") as typeof NodePty;
const spawn = pty.spawn;
let exits = 0;
pty.spawn = (...args) => {
  const terminal = spawnFixturePty(...args, { spawn });
  terminal.onExit(() => (exits += 1));
  return terminal;
};

const started = performance.now();
const opened = new Promise<{
  window: BrowserWindow;
  hanging: boolean;
  ms: number;
}>((resolve) =>
  app.once("browser-window-created", (_event, window) =>
    resolve({ window, hanging, ms: performance.now() - started }),
  ),
);

void (async () => {
  await import(pathToFileURL(path.join(root, "dist", "main", "index.js")).href);
  const { window, ...opening } = await opened;
  const evaluate = (script: string): Promise<unknown> =>
    window.webContents.executeJavaScript(script);
  const shownFont = `document.querySelector('.restty-terminal-surface')?.dataset.resttyFont ?? null`;
  // The defaults would settle on the bundled family; the notice check below
  // reports that failure with its cause.
  while ((await evaluate(shownFont)) === null)
    await new Promise((resolve) => setTimeout(resolve, 50));
  const deadline = performance.now() + 10_000;
  while ((await evaluate(shownFont)) !== family && performance.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 50));
  const page = await evaluate(`(async () => {
    const { fontFamily, fontSize } = await omxterm.terminal.configuration();
    return {
      fontFamily, fontSize, shownFont: ${shownFont},
      notices: ['#user-file-errors', '#terminal-surface-failure'].map((id) => document.querySelector(id).textContent),
    };
  })()`);
  assert.ok(hung, "The launch never asked for the configured font");
  app.on("quit", () => {
    writeSync(
      1,
      `__OMXTERM_SLOW_FONT_STARTUP_RESULT__${JSON.stringify({ opening, page, exits })}\n`,
    );
  });
  app.quit();
})().catch(fail);
