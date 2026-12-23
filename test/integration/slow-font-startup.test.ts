import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { applyChromiumSandboxPolicy } from "../../src/main/chromium-sandbox-policy";
import { buildFixture } from "../fixtures/production-shutdown-build";
import { nativeFixturePlatform } from "../fixtures/restty-host-platform";
import { runNativeFixture } from "../fixtures/run-native-fixture";

const executable = createRequire(import.meta.url)("electron") as string;
const prefix = "__OMXTERM_SLOW_FONT_STARTUP_RESULT__";

it(
  "launches with the whole configuration while the font check hangs",
  { timeout: 60_000 },
  async (testContext) => {
    const root = await mkdtemp(path.join(tmpdir(), "omxterm-slow-font-"));
    let supervised = false;
    try {
      testContext.signal.throwIfAborted();
      const args: string[] = [];
      applyChromiumSandboxPolicy({
        appendSwitch(name) {
          args.push(`--${name}`);
        },
      });
      if (process.platform === "linux") args.push("--ozone-platform=x11");
      supervised = true;
      const execution = await runNativeFixture({
        executable,
        args: [...args, root],
        root,
        timeout: 45_000,
        testContext,
        prepare: () =>
          buildFixture(
            root,
            "runner",
            "test/fixtures/slow-font-startup-main.ts",
          ),
      });
      const evidence = `stdout:\n${execution.stdout}\nstderr:\n${execution.stderr}`;
      expect(execution, evidence).toMatchObject({
        exitCode: 0,
        signal: null,
        reason: "exit",
        cleanupErrors: [],
      });
      const line = execution.stdout
        .split("\n")
        .find((value) => value.startsWith(prefix));
      const result = JSON.parse(line!.slice(prefix.length)) as {
        opening: { hanging: boolean; ms: number };
        page: unknown;
      };
      const family = nativeFixturePlatform.configuredFontFamily;
      expect(result.page, evidence).toEqual({
        fontFamily: family,
        fontSize: 21,
        shownFont: family,
        notices: ["", ""],
      });
      // Windows allows the check 10 seconds; the window must not wait them out.
      if (process.platform === "win32")
        expect(result.opening.hanging, evidence).toBe(true);
    } finally {
      if (!supervised) await rm(root, { recursive: true, force: true });
    }
  },
);
