// What the System Monitor backend reports for this computer, and the checks
// the page applies before showing a reply. Figures the platform does not
// report are absent, never invented.

export interface MonitorUsage {
  readonly total: number;
  readonly used: number;
}

export interface MonitorDisk extends MonitorUsage {
  readonly mount: string;
}

export interface MonitorProcess {
  readonly pid: number;
  readonly name: string;
  // Percent of one CPU, like top.
  readonly cpu: number;
  // Percent of physical memory.
  readonly memory: number;
}

export interface MonitorSystem {
  readonly hostname?: string;
  readonly user?: string;
  readonly os?: string;
  readonly kernel?: string;
  readonly arch?: string;
  readonly uptimeSeconds?: number;
}

export interface MonitorCpu {
  // Absent on the first sample: usage needs two readings.
  readonly percent?: number;
  readonly cores: readonly number[];
  readonly count: number;
  readonly load?: readonly [number, number, number];
  readonly model?: string;
}

export interface MonitorSample {
  readonly collectedAt: number;
  readonly system: MonitorSystem;
  readonly cpu?: MonitorCpu;
  readonly memory?: MonitorUsage;
  readonly swap?: MonitorUsage;
  readonly disks: readonly MonitorDisk[];
  // Bytes per second over all non-loopback interfaces.
  readonly network?: { readonly rx: number; readonly tx: number };
  // CPU temperature in °C.
  readonly temperature?: number;
  readonly battery?: { readonly percent: number; readonly charging: boolean };
  readonly processes?: readonly MonitorProcess[];
}

// The extension runtime caps arrays at 256 members per reply.
export const MAX_MONITOR_CORES = 256;
export const MAX_MONITOR_DISKS = 8;
export const MAX_MONITOR_PROCESSES = 15;
const MAX_TEXT = 256;

export function isMonitorSample(value: unknown): value is MonitorSample {
  return (
    isRecord(value) &&
    isFiniteNumber(value.collectedAt) &&
    isSystem(value.system) &&
    optional(value.cpu, isCpu) &&
    optional(value.memory, isUsage) &&
    optional(value.swap, isUsage) &&
    isDisks(value.disks) &&
    optional(value.network, isNetwork) &&
    optional(value.temperature, isFiniteNumber) &&
    optional(value.battery, isBattery) &&
    optional(value.processes, isProcesses)
  );
}

const optional = (
  value: unknown,
  check: (value: unknown) => boolean,
): boolean => value === undefined || check(value);

const isDisks = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length <= MAX_MONITOR_DISKS &&
  value.every(
    (disk) => isUsage(disk) && isText((disk as { mount?: unknown }).mount),
  );

const isNetwork = (value: unknown): boolean =>
  isRecord(value) && isNonNegative(value.rx) && isNonNegative(value.tx);

const isBattery = (value: unknown): boolean =>
  isRecord(value) &&
  isPercent(value.percent) &&
  typeof value.charging === "boolean";

const isProcesses = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length <= MAX_MONITOR_PROCESSES &&
  value.every(isProcess);

function isSystem(value: unknown): value is MonitorSystem {
  return (
    isRecord(value) &&
    ["hostname", "user", "os", "kernel", "arch"].every(
      (key) => value[key] === undefined || isText(value[key]),
    ) &&
    (value.uptimeSeconds === undefined || isNonNegative(value.uptimeSeconds))
  );
}

function isCpu(value: unknown): value is MonitorCpu {
  return (
    isRecord(value) &&
    (value.percent === undefined || isPercent(value.percent)) &&
    Array.isArray(value.cores) &&
    value.cores.length <= MAX_MONITOR_CORES &&
    value.cores.every(isPercent) &&
    Number.isInteger(value.count) &&
    (value.count as number) >= 0 &&
    (value.load === undefined ||
      (Array.isArray(value.load) &&
        value.load.length === 3 &&
        value.load.every(isNonNegative))) &&
    (value.model === undefined || isText(value.model))
  );
}

function isUsage(value: unknown): value is MonitorUsage {
  return (
    isRecord(value) &&
    isNonNegative(value.total) &&
    isNonNegative(value.used) &&
    (value.used as number) <= (value.total as number)
  );
}

function isProcess(value: unknown): value is MonitorProcess {
  return (
    isRecord(value) &&
    Number.isInteger(value.pid) &&
    (value.pid as number) >= 0 &&
    isText(value.name) &&
    isNonNegative(value.cpu) &&
    isPercent(value.memory)
  );
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length <= MAX_TEXT;
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isNonNegative = (value: unknown): value is number =>
  isFiniteNumber(value) && value >= 0;
const isPercent = (value: unknown): value is number =>
  isNonNegative(value) && value <= 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;

export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${BYTE_UNITS[unit]}`;
}

export const formatRate = (bytesPerSecond: number) =>
  `${formatBytes(bytesPerSecond)}/s`;

export const usagePercent = (usage: MonitorUsage) =>
  usage.total > 0 ? (usage.used / usage.total) * 100 : 0;

// "3d 4h", "5h 12m", "7m".
export function formatUptime(seconds: number): string {
  const total = Math.floor(Math.max(0, seconds) / 60);
  const days = Math.floor(total / 1_440);
  const hours = Math.floor((total % 1_440) / 60);
  const minutes = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}
