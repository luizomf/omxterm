import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { applyChromiumGpuPolicy } from "../../src/main/chromium-gpu-policy";
import { installedFallbackFontData } from "../../src/main/installed-font-family";
import { prepareFixture } from "./prepare-fixture";

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));

export const resultPrefix = "__OMXTERM_CONTEXT_RELEASE_RESULT__";

export interface ContextReleaseProbe {
  // Milliseconds creating the context and compiling its shaders.
  context: number;
  // Of those, compiling and linking the shaders.
  shaders: number;
  // Milliseconds waiting for the GPU process after the draws were queued.
  wait: number;
  // Milliseconds building or converting glyph atlases, before their upload.
  atlas: number;
  // Glyphs rasterized; zero when every atlas was kept.
  rasterized: number;
  // Whole atlases uploaded; a tile added to one doesn't count.
  uploads: number;
  // Bytes of the atlases uploaded, as the runtime keeps them in memory.
  atlasBytes: number;
  // Contexts taken over from the pane that released them.
  handed: number;
}

// Counts work inside the prepared runtime. Exact seams fail on a changed one.
// "created" makes every restore create its context, to measure against it.
function probe(created: boolean): Plugin {
  return {
    name: "restty-context-release-probe",
    setup(api) {
      api.onLoad({ filter: /chunk-c0rcpsc5\.js$/ }, async (args) => {
        let contents = await readFile(args.path, "utf8");
        const replace = (needle: string, replacement: string) => {
          if (contents.split(needle).length !== 2)
            throw new Error(`Context release probe seam drift: ${needle}`);
          contents = contents.replace(needle, () => replacement);
        };
        replace(
          "    const usable = handed && !handed.state.gl.isContextLost();",
          created
            ? "    handed?.free();\n    const usable = false;"
            : `    const usable = handed && !handed.state.gl.isContextLost();
    if (usable) contextReleaseProbe.handed += 1;`,
        );
        const timed = (declaration: string, name: string, key: string) =>
          replace(
            declaration,
            `${declaration}
  const started = performance.now();
  try { return ${name}Probed(...arguments); }
  finally { contextReleaseProbe.${key} += performance.now() - started; }
}
${declaration.replace(name, `${name}Probed`)}`,
          );
        timed("function initWebGL2(canvas) {", "initWebGL2", "context");
        timed(
          "function createProgram(gl, vertSrc, fragSrc) {",
          "createProgram",
          "shaders",
        );
        timed(
          "function buildFontAtlasIfNeeded(params) {",
          "buildFontAtlasIfNeeded",
          "atlas",
        );
        replace(
          "  const rasterize = (wantedGlyphIds) => {",
          "  const rasterize = (wantedGlyphIds) => {\n  contextReleaseProbe.rasterized += wantedGlyphIds.size;",
        );
        replace(
          "    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, atlas.bitmap.width,",
          `    contextReleaseProbe.uploads += 1;
    contextReleaseProbe.atlasBytes += atlas.bitmap.buffer.byteLength;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, atlas.bitmap.width,`,
        );
        return { contents, loader: "js" };
      });
    },
  };
}

export async function buildContextReleaseFixture(
  root: string,
  options: { readonly runs: number; readonly created: boolean },
): Promise<void> {
  return prepareFixture(root, async (start) => {
    const imports: string[] = [];
    const entries: string[] = [];
    for (const [index, font] of (await installedFallbackFontData()).entries()) {
      await writeFile(path.join(root, `fallback-${index}.ttf`), font.data);
      imports.push(`import data${index} from './fallback-${index}.ttf';`);
      entries.push(
        `{ family: ${JSON.stringify(font.family)}, data: data${index} }`,
      );
    }
    const injected = path.join(root, "fallbacks.ts");
    await writeFile(
      injected,
      `${imports.join("\n")}
export const contextReleaseFallbacks = [${entries.join(",")}];
export const contextReleaseProbe = { context: 0, shaders: 0, wait: 0, atlas: 0, rasterized: 0, uploads: 0, atlasBytes: 0, handed: 0 };`,
    );
    void start(() => mkdir(path.join(root, "home"), { recursive: true }));
    void start(() =>
      build({
        absWorkingDir: projectRoot,
        bundle: true,
        entryPoints: ["test/fixtures/restty-context-release-renderer.ts"],
        inject: [injected],
        plugins: [probe(options.created)],
        format: "iife",
        loader: { ".ttf": "binary" },
        logLevel: "silent",
        outfile: path.join(root, "renderer.js"),
        platform: "browser",
      }),
    );
    // The layout that gives a pane its height in the app.
    void start(() =>
      copyFile(
        path.join(projectRoot, "src/renderer/terminal-window.css"),
        path.join(root, "terminal-window.css"),
      ),
    );
    void start(async () => {
      const policy = (
        await readFile(
          path.join(projectRoot, "src/renderer/index.html"),
          "utf8",
        )
      ).match(/content="(?<policy>[^"]+)"/u)?.groups?.policy;
      if (!policy) throw new Error("Production renderer CSP is missing");
      await writeFile(
        path.join(root, "index.html"),
        `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}"><link rel="stylesheet" href="./terminal-window.css"></head><body style="margin:0"><div id="terminal-tabs" style="position:relative;width:960px;height:640px"></div><script src="./renderer.js"></script></body></html>`,
      );
    });
    void start(() =>
      writeFile(
        path.join(root, "package.json"),
        `${JSON.stringify({ name: "omxterm-context-release", main: "main.cjs" })}\n`,
      ),
    );
    void start(() =>
      writeFile(path.join(root, "main.cjs"), electronMain(options.runs)),
    );
  });
}

function electronMain(runs: number): string {
  return `
const { app, BrowserWindow } = require("electron");
(${applyChromiumGpuPolicy.toString()})(app.commandLine);
const path = require("node:path");
for (const name of ["userData", "sessionData"]) {
  const directory = path.join(__dirname, name);
  require("node:fs").mkdirSync(directory, { recursive: true });
  app.setPath(name, directory);
}
app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 960,
    height: 640,
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  window.webContents.on("console-message", (event) => process.stderr.write(event.message + "\\n"));
  await window.loadFile(path.join(__dirname, "index.html"));
  window.showInactive();
  const result = await window.webContents.executeJavaScript("globalThis.__contextRelease(${runs})", true);
  process.stdout.write(${JSON.stringify(resultPrefix)} + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + "\\n");
  app.exit(1);
});
`;
}
