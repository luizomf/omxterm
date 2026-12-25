import { mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { skipWithoutHostFixtureFonts } from "../fixtures/native-fixture-fonts";
import {
  buildContextReleaseFixture,
  resultPrefix,
} from "../fixtures/restty-context-release-build";
import type { ContextReleaseResult } from "../fixtures/restty-context-release-renderer";
import { runNativeFixture } from "../fixtures/run-native-fixture";
import { supportedFixtureChromiumArguments } from "../fixtures/supported-fixture-chromium-arguments";

skipWithoutHostFixtureFonts();

// Set to a file to also time tab switches (docs/dev/restty-development.md).
const evidence = process.env.OMXTERM_CONTEXT_RELEASE_EVIDENCE;
const created = process.env.OMXTERM_CONTEXT_RELEASE_VARIANT === "created";

it("draws a released pane from its kept glyphs, with the pixels of a fresh one", async (testContext) => {
  const root = await mkdtemp(path.join(tmpdir(), "omxterm-context-release-"));
  const run = await runNativeFixture({
    executable: createRequire(import.meta.url)("electron") as string,
    args: [...supportedFixtureChromiumArguments(), root],
    root,
    timeout: 60_000,
    testContext,
    prepare: () =>
      buildContextReleaseFixture(root, { runs: evidence ? 12 : 0, created }),
  });
  const line = run.stdout
    .split("\n")
    .find((entry) => entry.startsWith(resultPrefix));
  expect(line, run.stderr).toBeDefined();
  const result = JSON.parse(
    line!.slice(resultPrefix.length),
  ) as ContextReleaseResult;
  if (evidence) await writeFile(evidence, JSON.stringify(result));

  expect(run.exitCode, run.stderr).toBe(0);
  expect(run.cleanupErrors).toEqual([]);
  expect(result.failures).toEqual([]);
  // Same content, first draw ever against a draw after a release.
  expect(result.cold.probe.rasterized).toBeGreaterThan(0);
  expect(result.kept.pixels).toEqual(result.cold.pixels);
  // Text and zoom that changed while the pane was released.
  expect(result.newGlyphs.pixels).toEqual(result.newGlyphsCold.pixels);
  expect(result.newGlyphs.pixels).not.toEqual(result.kept.pixels);
  expect(result.zoomed.pixels).toEqual(result.zoomedCold.pixels);
  expect(result.zoomed.pixels).not.toEqual(result.newGlyphs.pixels);
  expect(result.kept.probe.rasterized).toBe(0);
  // Drawn on the canvas another pane released, the frame is the one a pane
  // that never gave its context up draws.
  if (!created) expect(result.kept.probe.handed).toBe(1);
  expect(result.kept.pixels).toEqual(result.untouched);
  expect(result.listeners.untouched).not.toEqual([]);
  expect(result.listeners.handed).toEqual(result.listeners.untouched);
  // Glyphs that overflowed an atlas leave every later character drawn.
  expect(result.filled.full.pixels).toEqual(result.filled.fresh.pixels);
  // A restored pane follows its box as one that never released does.
  const [shown, smaller, again] = result.resized.kept;
  expect(smaller!.canvas).toEqual(smaller!.box);
  for (const axis of [0, 1])
    expect(smaller!.grid[axis]).toBeLessThan(shown!.grid[axis]!);
  expect(again).toEqual(shown);
  expect.soft(result.resized.released).toEqual(result.resized.kept);
  // Panes of different sizes, scrolled into their history, trading a canvas.
  const { big, bigKept, small, smallKept } = result.traded;
  if (!created) expect([big.handed, small.handed]).toEqual([1, 1]);
  expect({ ...big, handed: 0 }).toEqual(bigKept);
  expect({ ...small, handed: 0 }).toEqual(smallKept);
  expect(big.fit.canvas).not.toEqual(small.fit.canvas);
  expect(big.magenta).toBeGreaterThan(0);
  expect(small.magenta).toBe(0);
  for (const { scroll } of [big, small]) expect(scroll[0]).toBeGreaterThan(0);
}, 90_000);
