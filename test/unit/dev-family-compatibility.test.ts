import { expect, it } from "vitest";
import { packageCompatible } from "../../src/installed-packages/compatibility";

// Each development family admits a range only when it admits both stable
// endpoints. The 0.26.1 family is covered in more depth by patch-dev-compatibility.
const families = [
  { host: "0.24.1-dev.0", from: "0.24.0", to: "0.24.1" },
  { host: "0.25.0-dev.0", from: "0.24.0", to: "0.25.0" },
  { host: "0.26.0-dev.0", from: "0.25.0", to: "0.26.0" },
  { host: "0.27.0-dev.0", from: "0.26.0", to: "0.27.0" },
  { host: "0.27.1-dev.0", from: "0.27.0", to: "0.27.1" },
  { host: "0.28.0-dev.0", from: "0.27.0", to: "0.28.0" },
  { host: "0.28.1-dev.0", from: "0.28.0", to: "0.28.1" },
  { host: "0.29.1-dev.0", from: "0.29.0", to: "0.29.1" },
  { host: "0.30.1-dev.0", from: "0.30.0", to: "0.30.1" },
  { host: "0.31.0-dev.0", from: "0.30.0", to: "0.31.0" },
  { host: "0.31.1-dev.0", from: "0.31.0", to: "0.31.1" },
  { host: "0.32.0-dev.0", from: "0.31.0", to: "0.32.0" },
  { host: "0.32.1-dev.0", from: "0.32.0", to: "0.32.1" },
  { host: "0.33.0-dev.0", from: "0.32.0", to: "0.33.0" },
  { host: "0.33.1-dev.0", from: "0.33.0", to: "0.33.1" },
  { host: "0.34.0-dev.0", from: "0.33.0", to: "0.34.0" },
  { host: "0.34.1-dev.0", from: "0.34.0", to: "0.34.1" },
  { host: "0.35.0-dev.0", from: "0.34.0", to: "0.35.0" },
  { host: "0.35.1-dev.0", from: "0.35.0", to: "0.35.1" },
  { host: "0.36.0-dev.0", from: "0.35.0", to: "0.36.0" },
  { host: "0.36.1-dev.0", from: "0.36.0", to: "0.36.1" },
  { host: "0.36.2-dev.0", from: "0.36.1", to: "0.36.2" },
  { host: "0.37.0-dev.0", from: "0.36.1", to: "0.37.0" },
  { host: "0.37.1-dev.0", from: "0.37.0", to: "0.37.1" },
  { host: "0.38.0-dev.0", from: "0.37.0", to: "0.38.0" },
  { host: "0.38.1-dev.0", from: "0.38.0", to: "0.38.1" },
  { host: "0.39.0-dev.0", from: "0.38.0", to: "0.39.0" },
  { host: "0.39.1-dev.0", from: "0.39.0", to: "0.39.1" },
  { host: "0.39.2-dev.0", from: "0.39.1", to: "0.39.2" },
  { host: "0.39.3-dev.0", from: "0.39.2", to: "0.39.3" },
  { host: "0.39.4-dev.0", from: "0.39.3", to: "0.39.4" },
];
const compatible = (range: string, appVersion: string, apiVersion = "0.1.0") =>
  packageCompatible(
    {
      id: "example.extension",
      version: "1.0.0",
      engines: { omxterm: range, api: "0.1.x" },
    },
    { appVersion, apiVersion },
  );

it.each(families)(
  "bridges $host only for ranges admitting both $from and $to",
  ({ host, from, to }) => {
    expect(compatible(`${from} || ${to}`, host)).toBe(true);
    expect(compatible(">=0.24.0-dev.8", host)).toBe(true);
    expect(compatible("*", host)).toBe(true);
    expect(compatible(from, host)).toBe(false);
    expect(compatible(to, host)).toBe(false);
    expect(compatible(`>=${to}`, host)).toBe(false);
    expect(compatible(`<${to}`, host)).toBe(false);
    expect(compatible("not a range", host)).toBe(false);
    expect(compatible(">=0.24.0-dev.8", host, "0.2.0")).toBe(false);
  },
);

it.each([
  ["0.25.0-dev.37", true],
  ["0.25.0-dev.9007199254740992", true],
  ["0.25.0-dev.01", false],
  ["0.25.0-dev.-1", false],
  ["0.25.0-dev.0.extra", false],
  ["0.25.0-dev.0+build", false],
  ["0.25.0-dev.0\n", false],
  ["v0.25.0-dev.0", false],
  [" 0.25.0-dev.0", false],
  ["0.25.0-alpha.0", false],
  ["0.25.0-rc.0", false],
  ["0.24.2-dev.0", false],
  ["0.25.1-dev.0", false],
  ["0.27.1-dev.0", true],
  ["0.27.2-dev.0", false],
  ["0.28.0-dev.0", true],
  ["0.28.1-dev.0", true],
  ["0.28.2-dev.0", false],
  ["0.29.0-dev.0", false],
  ["0.29.1-dev.0", true],
  ["0.29.2-dev.0", false],
  ["0.30.0-dev.0", false],
  ["0.30.1-dev.0", true],
  ["0.30.2-dev.0", false],
  ["0.31.0-dev.0", true],
  ["0.31.0-dev.7", true],
  ["0.31.1-dev.0", true],
  ["0.31.2-dev.0", false],
  ["0.32.0-dev.0", true],
  ["0.32.0-dev.3", true],
  ["0.32.1-dev.0", true],
  ["0.32.2-dev.0", false],
  ["0.33.0-dev.0", true],
  ["0.33.0-dev.2", true],
  ["0.33.1-dev.0", true],
  ["0.33.2-dev.0", false],
  ["0.34.0-dev.0", true],
  ["0.34.0-dev.3", true],
  ["0.34.1-dev.0", true],
  ["0.34.2-dev.0", false],
  ["0.35.0-dev.0", true],
  ["0.35.0-dev.2", true],
  ["0.35.1-dev.0", true],
  ["0.35.2-dev.0", false],
  ["0.36.0-dev.0", true],
  ["0.36.0-dev.4", true],
  ["0.36.1-dev.0", true],
  ["0.36.2-dev.0", true],
  ["0.36.3-dev.0", false],
  ["0.37.0-dev.0", true],
  ["0.37.0-dev.2", true],
  ["0.37.1-dev.0", true],
  ["0.37.2-dev.0", false],
  ["0.38.0-dev.0", true],
  ["0.38.0-dev.2", true],
  ["0.38.1-dev.0", true],
  ["0.38.2-dev.0", false],
  ["0.39.0-dev.0", true],
  ["0.39.0-dev.2", true],
  ["0.39.1-dev.0", true],
  ["0.39.2-dev.0", true],
  ["0.39.3-dev.0", true],
  ["0.39.4-dev.0", true],
  ["0.39.5-dev.0", false],
  ["0.29.0-dev.0", false],
  ["invalid", false],
  [`0.25.0-dev.${"9".repeat(300)}`, false],
])("limits the bridge to canonical development host %j", (host, expected) => {
  expect(compatible(">=0.24.0-dev.21", host)).toBe(expected);
});

it("keeps ordinary semver admission for explicit prerelease ranges", () => {
  for (const [host, range] of [
    ["0.25.0-dev.0+build", ">=0.25.0-dev.0 <0.25.0"],
    ["0.27.0-dev.0", ">=0.27.0-dev.0 <0.27.0"],
    ["0.26.0-alpha.1", ">=0.26.0-alpha.0 <0.26.0"],
    ["0.25.0", ">=0.25.0"],
  ])
    expect(compatible(range!, host!)).toBe(true);
});
