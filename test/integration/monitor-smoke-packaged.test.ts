import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { launchPackaged } from "../fixtures/packaged-inspector.js";

// Packaged System Monitor smoke: install a local archive through Settings,
// open the panel tool and check that it shows this computer's readings.
//
//   OMXTERM_MONITOR_SMOKE_APP         .AppImage, .app bundle, packaged
//                                     executable or a built checkout
//   OMXTERM_MONITOR_SMOKE_ARCHIVE     monitor-X.Y.Z.omxext
//   OMXTERM_MONITOR_SMOKE_SCREENSHOT  optional PNG path for the panel view
const app = process.env.OMXTERM_MONITOR_SMOKE_APP;
const archive = process.env.OMXTERM_MONITOR_SMOKE_ARCHIVE;
const screenshot = process.env.OMXTERM_MONITOR_SMOKE_SCREENSHOT;

it.skipIf(!app || !archive)(
  "installs System Monitor and shows this computer's readings in the panel",
  { timeout: 300000 },
  async () => {
    const root = await realpath(
      await mkdtemp(path.join(os.tmpdir(), "omxterm-monitor-smoke-")),
    );
    const omxterm = await launchPackaged(
      app!,
      root,
      {},
      { defaultShell: process.platform === "win32" },
    );
    try {
      const result = (await omxterm.call(
        `monitor(${JSON.stringify({
          archive: path.resolve(archive!),
          marker: path.join(root, "monitor"),
          screenshot: screenshot && path.resolve(screenshot),
        })})`,
        180000,
      )) as {
        consents: string[];
        icon: boolean;
        host?: string;
        sections: string[];
        meters: number;
        processes: number;
        notices: string[];
      };
      expect(result.notices).toEqual([]);
      expect(result.host).toContain(os.hostname());
      expect(result.icon).toBe(true);
      expect(result.sections).toEqual(
        expect.arrayContaining(["System", "CPU", "Memory", "Disks"]),
      );
      // Memory, a disk and at least one core.
      expect(result.meters).toBeGreaterThanOrEqual(3);
      if (process.platform === "linux") {
        expect(result.sections).toContain("Network");
        expect(result.processes).toBeGreaterThan(0);
      }
      await omxterm.quit();
    } finally {
      await omxterm.stop();
    }
    await rm(root, { recursive: true, force: true });
  },
);
