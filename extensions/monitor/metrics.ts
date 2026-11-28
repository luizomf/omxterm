import type { MonitorUsage } from "./sample.js";

// Parsers for the Linux /proc and /sys text the System Monitor reads. Every
// parser accepts arbitrary text and returns undefined for what it does not
// recognize; values are never invented.

export interface CpuTimes {
  readonly idle: number;
  readonly total: number;
}

export interface CpuReading {
  readonly all: CpuTimes;
  readonly cores: readonly CpuTimes[];
}

const MAX_LINE_FIELDS = 32;

function times(fields: readonly string[]): CpuTimes | undefined {
  const values = fields.slice(0, 10).map(Number);
  if (values.length < 4 || values.some((value) => !Number.isFinite(value)))
    return undefined;
  // user nice system idle iowait irq softirq steal guest guest_nice; guest
  // time is already counted in user and nice.
  const [
    user,
    nice,
    system,
    idle,
    iowait = 0,
    irq = 0,
    softirq = 0,
    steal = 0,
  ] = values as [number, number, number, number, ...number[]];
  const idleAll = idle + iowait;
  return {
    idle: idleAll,
    total: user + nice + system + idleAll + irq + softirq + steal,
  };
}

// The "cpu" and "cpuN" lines of /proc/stat.
export function parseCpuTimes(text: string): CpuReading | undefined {
  let all: CpuTimes | undefined;
  const cores: CpuTimes[] = [];
  for (const line of text.split("\n")) {
    const fields = line.trim().split(/\s+/u).slice(0, MAX_LINE_FIELDS);
    const name = fields[0];
    if (!name?.startsWith("cpu")) continue;
    const reading = times(fields.slice(1));
    if (!reading) continue;
    if (name === "cpu") all = reading;
    else if (/^cpu\d+$/u.test(name)) cores.push(reading);
  }
  return all ? { all, cores } : undefined;
}

function busyPercent(previous: CpuTimes, next: CpuTimes): number | undefined {
  const total = next.total - previous.total;
  const idle = next.idle - previous.idle;
  if (!(total > 0) || idle < 0) return undefined;
  return clampPercent(((total - idle) / total) * 100);
}

// Usage between two readings of the same host; undefined when the readings
// cannot be compared (first sample, counter reset, CPU hot-plug).
export function cpuUsage(
  previous: CpuReading | undefined,
  next: CpuReading,
): { readonly percent: number; readonly cores: readonly number[] } | undefined {
  if (!previous) return undefined;
  const percent = busyPercent(previous.all, next.all);
  if (percent === undefined) return undefined;
  const cores =
    previous.cores.length === next.cores.length
      ? next.cores.map(
          (core, index) => busyPercent(previous.cores[index]!, core) ?? 0,
        )
      : [];
  return { percent, cores };
}

// /proc/meminfo, in kB, as used = total - available (like free's "used").
export function parseMeminfo(text: string): {
  readonly memory?: MonitorUsage;
  readonly swap?: MonitorUsage;
} {
  const values = new Map<string, number>();
  for (const line of text.split("\n")) {
    const match = /^(\w+):\s+(\d+)\s*kB/u.exec(line.trim());
    if (match) values.set(match[1]!, Number(match[2]) * 1024);
  }
  const total = values.get("MemTotal");
  const available =
    values.get("MemAvailable") ??
    (values.has("MemFree")
      ? (values.get("MemFree") ?? 0) +
        (values.get("Buffers") ?? 0) +
        (values.get("Cached") ?? 0)
      : undefined);
  const swapTotal = values.get("SwapTotal");
  const swapFree = values.get("SwapFree");
  return {
    ...(total !== undefined && available !== undefined && total > 0
      ? { memory: usage(total, total - available) }
      : {}),
    ...(swapTotal !== undefined && swapFree !== undefined
      ? { swap: usage(swapTotal, swapTotal - swapFree) }
      : {}),
  };
}

// Received and transmitted byte totals over every interface but loopback,
// from /proc/net/dev (header lines are skipped by shape).
export function parseNetDev(
  text: string,
): { readonly rx: number; readonly tx: number } | undefined {
  let rx = 0;
  let tx = 0;
  let found = false;
  for (const line of text.split("\n")) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const name = line.slice(0, separator).trim();
    const fields = line
      .slice(separator + 1)
      .trim()
      .split(/\s+/u);
    if (name === "" || name === "lo" || fields.length < 9) continue;
    const received = Number(fields[0]);
    const sent = Number(fields[8]);
    if (!Number.isFinite(received) || !Number.isFinite(sent)) continue;
    rx += received;
    tx += sent;
    found = true;
  }
  return found ? { rx, tx } : undefined;
}

export function parseLoadavg(
  text: string,
): readonly [number, number, number] | undefined {
  const values = text.trim().split(/\s+/u).slice(0, 3).map(Number);
  return values.length === 3 &&
    values.every((value) => Number.isFinite(value) && value >= 0)
    ? (values as unknown as readonly [number, number, number])
    : undefined;
}

export function parseUptime(text: string): number | undefined {
  const value = Number(text.trim().split(/\s+/u)[0]);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

// PRETTY_NAME from os-release, quotes removed.
export function parseOsRelease(text: string): string | undefined {
  for (const line of text.split("\n")) {
    const match = /^PRETTY_NAME=(.*)$/u.exec(line.trim());
    if (!match) continue;
    const value = match[1]!.replace(/^(["'])(.*)\1$/u, "$2").trim();
    return value === "" ? undefined : bounded(value);
  }
  return undefined;
}

// The hottest thermal zone, from millidegree readings, in °C.
export function parseThermal(text: string): number | undefined {
  let hottest: number | undefined;
  for (const line of text.split("\n")) {
    const value = Number(line.trim());
    if (line.trim() === "" || !Number.isFinite(value)) continue;
    const celsius = value / 1000;
    // Sensors report nonsense (-273, 0, huge) when absent or broken.
    if (celsius <= 0 || celsius > 150) continue;
    hottest = hottest === undefined ? celsius : Math.max(hottest, celsius);
  }
  return hottest === undefined ? undefined : Math.round(hottest * 10) / 10;
}

// CPU sensor drivers in order of preference: the package or die sensor of
// AMD and Intel processors, then ARM SoCs, then ACPI's generic zone. GPU,
// NVMe and other hwmon devices are never reported as the CPU temperature.
const CPU_SENSORS = [
  "k10temp",
  "zenpower",
  "coretemp",
  "cpu_thermal",
  "soc_thermal",
  "acpitz",
] as const;

// "name millidegrees" lines, one per hwmon device.
export function parseHwmon(text: string): number | undefined {
  const readings = new Map<string, number>();
  for (const line of text.split("\n")) {
    const [name, value] = line.trim().split(/\s+/u);
    if (!name || value === undefined || readings.has(name)) continue;
    const celsius = parseThermal(value);
    if (celsius !== undefined) readings.set(name, celsius);
  }
  for (const sensor of CPU_SENSORS) {
    const celsius = readings.get(sensor);
    if (celsius !== undefined) return celsius;
  }
  return undefined;
}

export function usage(total: number, used: number): MonitorUsage {
  const safeTotal = Math.max(0, total);
  return { total: safeTotal, used: Math.min(safeTotal, Math.max(0, used)) };
}

export function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
}

export function bounded(text: string): string {
  // Control characters never reach the window.
  const clean = text.replace(/\p{Cc}/gu, " ").trim();
  return clean.length > 200 ? `${clean.slice(0, 199)}…` : clean;
}

// Bytes per second between two counter readings.
export function rate(
  previous:
    | { readonly rx: number; readonly tx: number; readonly at: number }
    | undefined,
  next: { readonly rx: number; readonly tx: number; readonly at: number },
): { readonly rx: number; readonly tx: number } | undefined {
  if (!previous) return undefined;
  const seconds = (next.at - previous.at) / 1000;
  if (!(seconds > 0)) return undefined;
  const rx = (next.rx - previous.rx) / seconds;
  const tx = (next.tx - previous.tx) / seconds;
  // A counter reset (interface restart) would show a negative rate.
  return rx >= 0 && tx >= 0 ? { rx, tx } : undefined;
}

type Compact<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

// The object without its undefined fields, as exactOptionalPropertyTypes
// wants optional fields: absent, never undefined.
export function compact<T extends object>(value: T): Compact<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as Compact<T>;
}
