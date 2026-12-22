import { expect, it } from "vitest";
import { runFontMetricsCommand } from "../../src/main/installed-font-family";

it.each([
  ["timed out", "setInterval(() => {}, 1000)", { timeoutMs: 200 }],
  ["failed (3)", "process.exit(3)", { timeoutMs: 20_000 }],
])(
  "reports a lookup that %s without its script",
  async (outcome, script, options) => {
    await expect(
      runFontMetricsCommand(process.execPath, ["-e", script], options),
    ).rejects.toThrow(
      expect.objectContaining({ message: `Installed font lookup ${outcome}` }),
    );
  },
);
