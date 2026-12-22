import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { InstalledFontLookupError } from "../../src/main/installed-font-family";
import { createSettingsService } from "../../src/main/settings-service";

let root = "";
afterEach(() => rm(root, { recursive: true, force: true }));

it("without an answer from the font check, saves other fields but no new font", async () => {
  root = await mkdtemp(path.join(tmpdir(), "omxterm-settings-font-"));
  const file = path.join(root, "omxterm", "config.json");
  await mkdir(path.dirname(file));
  await writeFile(file, '{"version":1,"font":{"family":"Kept Mono"}}');
  const service = createSettingsService({
    loadOptions: {
      environment: { XDG_CONFIG_HOME: root },
      homeDirectory: root,
      platform: "linux",
      getInstalledFontFamilyMetrics: async () => {
        throw new InstalledFontLookupError("Installed font lookup timed out");
      },
    },
    reload: vi.fn(async () => ({ applied: true as const, notices: [] })),
  });
  const read = async () => JSON.parse(await readFile(file, "utf8")) as unknown;

  await expect(
    service.change({ path: "font.size", value: 18 }),
  ).resolves.toMatchObject({ status: "saved" });
  const saved = { version: 1, font: { family: "Kept Mono", size: 18 } };
  expect(await read()).toEqual(saved);
  await expect(
    service.change({ path: "font.family", value: "Mistyped" }),
  ).resolves.toMatchObject({
    status: "rejected",
    message: expect.stringContaining("gave no answer") as unknown,
  });
  expect(await read()).toEqual(saved);
});
