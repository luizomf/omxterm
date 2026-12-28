import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runNativeFixture } from "../fixtures/run-native-fixture";

const inspection = vi.hoisted(() => ({
  failures: 0,
  /** Fail only once this file exists, with no processes listed before. */
  after: undefined as string | undefined,
}));
vi.mock("../fixtures/native-fixture-processes", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("../fixtures/native-fixture-processes")
    >();
  return {
    ...original,
    fixtureProcesses: () => {
      if (inspection.after && !existsSync(inspection.after)) return [];
      if (inspection.failures > 0) {
        inspection.failures -= 1;
        throw new Error("spawnSync powershell.exe ETIMEDOUT");
      }
      return inspection.after ? [] : original.fixtureProcesses();
    },
  };
});

let root = "";
beforeEach(async () => {
  inspection.after = undefined;
  root = await mkdtemp(path.join(os.tmpdir(), "omxterm-fixture-runner-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const run = (script = "setTimeout(() => console.log('finished'), 1500)") =>
  runNativeFixture({
    executable: process.execPath,
    args: ["-e", script],
    root,
    timeout: 15_000,
  });

function speedUpClock(factor: number) {
  const now = Date.now;
  const started = now();
  vi.spyOn(Date, "now").mockImplementation(
    () => started + (now() - started) * factor,
  );
}

it("lets a healthy fixture finish when process inspection fails briefly", async () => {
  inspection.failures = 2;
  const result = await run();
  expect(result).toMatchObject({
    exitCode: 0,
    signal: null,
    reason: "exit",
    cleanupErrors: [],
  });
  expect(result.stdout).toContain("finished");
});

it("gives up once process inspection keeps failing", async () => {
  inspection.failures = Infinity;
  // The 30 s allowance passes before the fixture's 1.5 s.
  speedUpClock(40);
  try {
    const result = await run();
    expect(result.exitCode).toBeNull();
    expect(result.cleanupErrors[0]).toContain(
      "Fixture process inspection failed",
    );
  } finally {
    vi.restoreAllMocks();
  }
});

it("cleans up when process inspection fails for a while after the fixture", async () => {
  inspection.after = path.join(root, "finished");
  // A try every 100 ms: 10 s on this clock, past the 6 s that cleanup allows
  // processes that are listed and still alive.
  inspection.failures = 10;
  speedUpClock(10);
  try {
    const result = await run("fs.writeFileSync('finished', '')");
    expect(inspection.failures).toBe(0);
    expect(result).toMatchObject({ exitCode: 0, cleanupErrors: [] });
  } finally {
    vi.restoreAllMocks();
  }
});
