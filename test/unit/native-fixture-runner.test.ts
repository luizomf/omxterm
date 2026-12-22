import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runNativeFixture } from "../fixtures/run-native-fixture";

const inspection = vi.hoisted(() => ({ failures: 0 }));
vi.mock("../fixtures/native-fixture-processes", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("../fixtures/native-fixture-processes")
    >();
  return {
    ...original,
    fixtureProcesses: () => {
      if (inspection.failures > 0) {
        inspection.failures -= 1;
        throw new Error("spawnSync powershell.exe ETIMEDOUT");
      }
      return original.fixtureProcesses();
    },
  };
});

let root = "";
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "omxterm-fixture-runner-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const run = () =>
  runNativeFixture({
    executable: process.execPath,
    args: ["-e", "setTimeout(() => console.log('finished'), 1500)"],
    root,
    timeout: 15_000,
  });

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
  const now = Date.now;
  const started = now();
  // 40x clock: the 30 s allowance passes before the fixture's 1.5 s.
  vi.spyOn(Date, "now").mockImplementation(
    () => started + (now() - started) * 40,
  );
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
