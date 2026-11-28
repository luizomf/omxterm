import os from "node:os";
import { readFileSync } from "node:fs";
import { readdir, readFile, statfs } from "node:fs/promises";
import type {
  MonitorCpu,
  MonitorDisk,
  MonitorProcess,
  MonitorSample,
  MonitorSystem,
} from "./sample.js";
import { MAX_MONITOR_DISKS, MAX_MONITOR_PROCESSES } from "./sample.js";
import {
  bounded,
  clampPercent,
  compact,
  cpuUsage,
  parseCpuTimes,
  parseHwmon,
  parseLoadavg,
  parseMeminfo,
  parseNetDev,
  parseOsRelease,
  parseThermal,
  parseUptime,
  rate,
  usage,
  type CpuReading,
} from "./metrics.js";

// Everything the local collector touches, so tests run on any platform.
export interface LocalSystemAccess {
  readonly platform: string;
  readonly readText: (file: string) => Promise<string>;
  // A small procfs file read at once: the process scan reads hundreds of
  // them, and a synchronous read of these tiny files costs far less CPU than
  // a promise per file.
  readonly readSmallTextSync: (file: string) => string;
  readonly listDirectory: (directory: string) => Promise<readonly string[]>;
  readonly statfs: (directory: string) => Promise<{
    readonly blocks: number;
    readonly bavail: number;
    readonly bfree: number;
    readonly bsize: number;
  }>;
  readonly os: Pick<
    typeof os,
    | "hostname"
    | "userInfo"
    | "type"
    | "release"
    | "version"
    | "arch"
    | "machine"
    | "uptime"
    | "cpus"
    | "loadavg"
    | "totalmem"
    | "freemem"
  >;
  readonly now: () => number;
  readonly homeDirectory: string;
  // Clock ticks per second for /proc/<pid>/stat (USER_HZ, 100 on Linux).
  readonly clockTicks?: number;
}

export function nodeSystemAccess(): LocalSystemAccess {
  return {
    platform: process.platform,
    readText: (file) => readFile(file, "utf8"),
    readSmallTextSync: (file) => readFileSync(file, "utf8"),
    listDirectory: (directory) => readdir(directory),
    statfs: (directory) => statfs(directory),
    os,
    now: () => Date.now(),
    homeDirectory: os.homedir(),
  };
}

interface LocalCounters {
  cpu?: CpuReading;
  network?: { readonly rx: number; readonly tx: number; readonly at: number };
  // pid → [utime + stime ticks, reading time].
  processes?: Map<number, number>;
  processesAt?: number;
}

const MAX_PROCESS_SCAN = 4_096;
const PROCESS_SCAN_CHUNK = 64;

const yieldToEventLoop = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

interface ProcessReading {
  readonly pid: number;
  readonly name: string;
  readonly cpuTicks: number;
  readonly rss: number;
}

// One /proc/<pid>/stat line: "pid (comm) state ..."; comm may itself
// contain spaces or ")", so fields are counted after the last ")".
function processReading(
  pid: string,
  text: string,
  pageSize: number,
): ProcessReading | undefined {
  const open = text.indexOf("(");
  const close = text.lastIndexOf(")");
  if (open < 0 || close < open) return undefined;
  const fields = text.slice(close + 2).split(" ");
  const cpuTicks = Number(fields[11]) + Number(fields[12]);
  const rssPages = Number(fields[21]);
  if (!Number.isFinite(cpuTicks)) return undefined;
  return {
    pid: Number(pid),
    name: bounded(text.slice(open + 1, close)),
    cpuTicks,
    rss: Number.isFinite(rssPages) ? rssPages * pageSize : 0,
  };
}

// Samples this computer. On Linux it reads /proc and /sys; elsewhere it uses
// Node's portable figures and leaves out what the platform does not report
// (swap, network, temperature, battery, processes).
export function createLocalCollector(access: LocalSystemAccess) {
  const counters: LocalCounters = {};
  const linux = access.platform === "linux";
  const tryText = (file: string) =>
    access.readText(file).catch(() => undefined);

  async function cpuReading(): Promise<CpuReading | undefined> {
    if (linux) {
      const text = await tryText("/proc/stat");
      return text === undefined ? undefined : parseCpuTimes(text);
    }
    const cpus = access.os.cpus();
    if (cpus.length === 0) return undefined;
    const cores = cpus.map(({ times }) => {
      const idle = times.idle;
      return {
        idle,
        total: times.user + times.nice + times.sys + times.irq + idle,
      };
    });
    return {
      all: cores.reduce(
        (sum, core) => ({
          idle: sum.idle + core.idle,
          total: sum.total + core.total,
        }),
        { idle: 0, total: 0 },
      ),
      cores,
    };
  }

  // The root file system and the one holding the home folder, once each.
  async function disks(): Promise<MonitorDisk[]> {
    const candidates =
      access.platform === "win32"
        ? [access.homeDirectory]
        : ["/", access.homeDirectory];
    const result: MonitorDisk[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates) {
      try {
        const stats = await access.statfs(candidate);
        const total = stats.blocks * stats.bsize;
        const identity = `${stats.blocks}:${stats.bfree}:${stats.bsize}`;
        if (!(total > 0) || seen.has(identity)) continue;
        seen.add(identity);
        // Used like df: reserved blocks are neither used nor available.
        const used = (stats.blocks - stats.bfree) * stats.bsize;
        const available = stats.bavail * stats.bsize;
        result.push({
          mount: bounded(candidate),
          ...usage(used + available, used),
        });
      } catch {
        // A folder that cannot be read is left out, not reported as empty.
      }
    }
    return result.slice(0, MAX_MONITOR_DISKS);
  }

  async function battery(): Promise<MonitorSample["battery"]> {
    if (!linux) return undefined;
    const supplies = await access
      .listDirectory("/sys/class/power_supply")
      .catch(() => [] as const);
    for (const supply of supplies.slice(0, 16)) {
      if (!/^[\w.-]+$/u.test(supply)) continue;
      const base = `/sys/class/power_supply/${supply}`;
      const type = (await tryText(`${base}/type`))?.trim();
      if (type !== "Battery") continue;
      const capacity = Number((await tryText(`${base}/capacity`))?.trim());
      if (!Number.isFinite(capacity)) continue;
      const status = (await tryText(`${base}/status`))?.trim();
      return {
        percent: clampPercent(capacity),
        charging: status === "Charging" || status === "Full",
      };
    }
    return undefined;
  }

  // The CPU sensor among hwmon devices, else the hottest thermal zone.
  async function thermal(): Promise<number | undefined> {
    if (!linux) return undefined;
    const devices = await access
      .listDirectory("/sys/class/hwmon")
      .catch(() => [] as const);
    const sensors = await Promise.all(
      devices
        .filter((device) => /^hwmon\d+$/u.test(device))
        .slice(0, 32)
        .map(async (device) => {
          const base = `/sys/class/hwmon/${device}`;
          const [name, value] = await Promise.all([
            tryText(`${base}/name`),
            tryText(`${base}/temp1_input`),
          ]);
          return `${name?.trim() ?? ""} ${value?.trim() ?? ""}`;
        }),
    );
    const cpu = parseHwmon(sensors.join("\n"));
    if (cpu !== undefined) return cpu;
    const zones = await access
      .listDirectory("/sys/class/thermal")
      .catch(() => [] as const);
    const readings = await Promise.all(
      zones
        .filter((zone) => /^thermal_zone\d+$/u.test(zone))
        .slice(0, 16)
        .map((zone) => tryText(`/sys/class/thermal/${zone}/temp`)),
    );
    return parseThermal(readings.filter(Boolean).join("\n"));
  }

  // Top processes by CPU from /proc/<pid>/stat deltas (Linux only).
  async function processes(
    at: number,
    totalMemory: number,
  ): Promise<MonitorProcess[] | undefined> {
    if (!linux) return undefined;
    const entries = await access.listDirectory("/proc").catch(() => undefined);
    if (!entries) return undefined;
    const ticks = access.clockTicks ?? 100;
    const pageSize = 4096;
    const pids = entries
      .filter((entry) => /^\d+$/u.test(entry))
      .slice(0, MAX_PROCESS_SCAN);
    const readings: (ProcessReading | undefined)[] = [];
    for (let index = 0; index < pids.length; index += PROCESS_SCAN_CHUNK) {
      // Yield between chunks so a scan never holds the backend's event loop.
      if (index > 0) await yieldToEventLoop();
      for (const pid of pids.slice(index, index + PROCESS_SCAN_CHUNK)) {
        let text: string;
        try {
          text = access.readSmallTextSync(`/proc/${pid}/stat`);
        } catch {
          // The process ended between listing and reading.
          continue;
        }
        readings.push(processReading(pid, text, pageSize));
      }
    }
    const previous = counters.processes;
    const seconds =
      counters.processesAt === undefined
        ? 0
        : (at - counters.processesAt) / 1000;
    const next = new Map<number, number>();
    const result: MonitorProcess[] = [];
    for (const reading of readings) {
      if (!reading) continue;
      next.set(reading.pid, reading.cpuTicks);
      const before = previous?.get(reading.pid);
      const cpu =
        before === undefined || !(seconds > 0)
          ? 0
          : Math.max(0, ((reading.cpuTicks - before) / ticks / seconds) * 100);
      result.push({
        pid: reading.pid,
        name: reading.name,
        cpu: Math.round(cpu * 10) / 10,
        memory:
          totalMemory > 0
            ? clampPercent(Math.round((reading.rss / totalMemory) * 1000) / 10)
            : 0,
      });
    }
    counters.processes = next;
    counters.processesAt = at;
    return result
      .sort((left, right) => right.cpu - left.cpu || right.memory - left.memory)
      .slice(0, MAX_MONITOR_PROCESSES);
  }

  // /proc text on Linux; nothing elsewhere.
  const linuxText = (file: string) =>
    linux ? tryText(file) : Promise.resolve(undefined);

  // Throughput since the previous sample, remembering this reading.
  const networkRate = (text: string | undefined, at: number) => {
    const totals = text === undefined ? undefined : parseNetDev(text);
    if (!totals) return undefined;
    const reading = { ...totals, at };
    const throughput = rate(counters.network, reading);
    counters.network = reading;
    return throughput;
  };

  const localCpu = (
    reading: CpuReading,
    loadText: string | undefined,
  ): MonitorCpu => {
    const percent = cpuUsage(counters.cpu, reading);
    counters.cpu = reading;
    const model = access.os.cpus()[0]?.model;
    return {
      cores: percent?.cores ?? [],
      count: reading.cores.length,
      ...compact({
        percent: percent?.percent,
        load: loadAverage(access, loadText),
        model: model && bounded(model),
      }),
    };
  };

  return async function sample(request: {
    readonly detail: boolean;
  }): Promise<MonitorSample> {
    const [cpu, memText, netText, loadText, uptimeText, osText] =
      await Promise.all([
        cpuReading(),
        linuxText("/proc/meminfo"),
        linuxText("/proc/net/dev"),
        linuxText("/proc/loadavg"),
        linuxText("/proc/uptime"),
        linuxText("/etc/os-release").then(
          (text) => text ?? linuxText("/usr/lib/os-release"),
        ),
      ]);
    const collectedAt = access.now();
    const meminfo = memText === undefined ? {} : parseMeminfo(memText);
    const totalMemory = access.os.totalmem();
    const [disk, temperature, power, top] = await Promise.all([
      disks(),
      thermal(),
      battery(),
      request.detail ? processes(collectedAt, totalMemory) : undefined,
    ]);
    return {
      collectedAt,
      system: localSystem(access, osText, uptimeText),
      memory:
        meminfo.memory ?? usage(totalMemory, totalMemory - access.os.freemem()),
      disks: disk,
      ...compact({
        cpu: cpu && localCpu(cpu, loadText),
        swap: meminfo.swap?.total ? meminfo.swap : undefined,
        network: networkRate(netText, collectedAt),
        temperature,
        battery: power,
        processes: top?.length ? top : undefined,
      }),
    };
  };
}

// Windows reports [0, 0, 0]: it has no load average.
function loadAverage(
  access: LocalSystemAccess,
  loadText: string | undefined,
): readonly [number, number, number] | undefined {
  if (loadText !== undefined) return parseLoadavg(loadText);
  if (access.platform === "win32") return undefined;
  return access.os.loadavg() as unknown as readonly [number, number, number];
}

function localSystem(
  access: LocalSystemAccess,
  osText: string | undefined,
  uptimeText: string | undefined,
): MonitorSystem {
  let user: string | undefined;
  try {
    user = bounded(access.os.userInfo().username);
  } catch {
    // An account without a passwd entry has no user name to show.
    user = undefined;
  }
  return {
    hostname: bounded(access.os.hostname()),
    ...compact({ user }),
    os:
      (osText === undefined ? undefined : parseOsRelease(osText)) ??
      bounded(platformName(access)),
    kernel: bounded(access.os.release()),
    // The machine name uname reports (x86_64, aarch64).
    arch: bounded(access.os.machine?.() ?? access.os.arch()),
    uptimeSeconds:
      (uptimeText === undefined ? undefined : parseUptime(uptimeText)) ??
      access.os.uptime(),
  };
}

function platformName(access: LocalSystemAccess): string {
  // os.release() is the Darwin version, not the macOS one; the kernel field
  // shows it.
  if (access.platform === "darwin") return "macOS";
  try {
    return access.os.version() || access.os.type();
  } catch {
    return access.os.type();
  }
}
