import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { startWithUserConfiguration } from "../../src/main/configured-startup";
import {
  installedFontFamilyMetrics,
  type InstalledFontFamilyMetrics,
} from "../../src/main/installed-font-family";
import { InstalledFontLookupError } from "../../src/main/installed-font-lookup";
import { loadUserConfiguration } from "../../src/main/user-configuration";

const roots: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

async function configured(
  check: () => Promise<InstalledFontFamilyMetrics | undefined>,
) {
  const root = await mkdtemp(path.join(tmpdir(), "omxterm-font-check-"));
  roots.push(root);
  await mkdir(path.join(root, "omxterm"));
  await writeFile(
    path.join(root, "omxterm", "config.json"),
    '{"version":1,"scrollback":{"lines":7},"font":{"family":"Slow","size":21}}',
  );
  return {
    environment: { XDG_CONFIG_HOME: root },
    homeDirectory: root,
    getInstalledFontFamilyMetrics: vi.fn(check),
  };
}
const kept = { fontFamily: "Slow", fontSize: 21, scrollbackLines: 7 };

it("keeps the configuration when the font lookup ends without an answer", async () => {
  const load = await loadUserConfiguration(
    await configured(async () => {
      throw new InstalledFontLookupError("Installed font lookup timed out");
    }),
  );
  expect(load.configuration).toMatchObject(kept);
  expect(load.configuration).not.toHaveProperty("configuredFontMetrics");
  expect(load.fallback).toBeUndefined();
});

it("starts with the configuration while a font check still hangs, and ignores its late answer", async () => {
  let answer!: (metrics: undefined) => void;
  const options = await configured(
    () => new Promise((resolve) => (answer = resolve)),
  );
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const started = startWithUserConfiguration(options, (load) => load);
  await vi.waitFor(() =>
    expect(options.getInstalledFontFamilyMetrics).toHaveBeenCalled(),
  );
  await vi.advanceTimersByTimeAsync(3_000);
  const load = await started;
  answer(undefined);
  expect(load.configuration).toMatchObject(kept);
  expect(load.fallback).toBeUndefined();
});

it("still rejects a font the check answers is not installed", async () => {
  const load = await startWithUserConfiguration(
    await configured(async () => undefined),
    (value) => value,
  );
  expect(load.fallback?.error.location).toBe("font.family");
});

const regular =
  '{"status":"available","family":"Slow","path":"/f","cellWidth":8,"cellHeight":16}';
it.each([
  ["no output", [""], undefined],
  ["garbage for the other styles", [regular, "garbage"], undefined],
  ["unusable metrics", [regular.replace("16", "null")], "font.family"],
])(
  "on %s from the lookup, rejects only a real answer",
  async (_, outputs, location) => {
    const load = await loadUserConfiguration(
      await configured(() =>
        installedFontFamilyMetrics(
          "Slow",
          21,
          async () => ({ stdout: outputs.shift() ?? "" }),
          "darwin",
        ),
      ),
    );
    expect(load.fallback?.error.location).toBe(location);
  },
);
