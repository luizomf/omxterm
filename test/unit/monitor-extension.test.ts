import { describe, expect, it } from "vitest";
import { activate } from "../../extensions/monitor/backend";
import { createLocalCollector } from "../../extensions/monitor/collector";
import {
  cpuUsage,
  parseCpuTimes,
  parseHwmon,
  parseLoadavg,
  parseMeminfo,
  parseNetDev,
  parseOsRelease,
  parseThermal,
  rate,
} from "../../extensions/monitor/metrics";
import {
  formatBytes,
  formatUptime,
  isMonitorSample,
} from "../../extensions/monitor/sample";

const STAT_1 = `cpu  100 0 100 800 0 0 0 0 0 0
cpu0 50 0 50 400 0 0 0 0 0 0
cpu1 50 0 50 400 0 0 0 0 0 0
intr 12345`;
const STAT_2 = `cpu  200 0 200 1000 0 0 0 0 0 0
cpu0 150 0 50 400 0 0 0 0 0 0
cpu1 50 0 150 600 0 0 0 0 0 0`;

const MEMINFO = `MemTotal:       16000000 kB
MemFree:         2000000 kB
MemAvailable:    8000000 kB
SwapTotal:       4000000 kB
SwapFree:        3000000 kB`;

const NET = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 999999      10    0    0    0     0          0         0   999999      10    0    0    0     0       0          0
  eth0: 1000       10    0    0    0     0          0         0   2000       10    0    0    0     0       0          0
 wlan0: 500        10    0    0    0     0          0         0   500        10    0    0    0     0       0          0`;

describe("System Monitor /proc parsers", () => {
  it("computes total and per-core CPU usage between two readings", () => {
    const first = parseCpuTimes(STAT_1)!;
    const second = parseCpuTimes(STAT_2)!;
    expect(first.cores).toHaveLength(2);
    expect(cpuUsage(undefined, first)).toBeUndefined();
    const usage = cpuUsage(first, second)!;
    // 200 busy of 400 total ticks.
    expect(usage.percent).toBeCloseTo(50);
    expect(usage.cores[0]).toBeCloseTo(100);
    expect(usage.cores[1]).toBeCloseTo(100 / 3);
  });

  it("refuses to compare readings after a counter reset", () => {
    expect(
      cpuUsage(parseCpuTimes(STAT_2), parseCpuTimes(STAT_1)!),
    ).toBeUndefined();
    expect(parseCpuTimes("garbage\ncpu x y z")).toBeUndefined();
  });

  it("reads memory as total minus available, and swap", () => {
    const { memory, swap } = parseMeminfo(MEMINFO);
    expect(memory).toEqual({
      total: 16_000_000 * 1024,
      used: 8_000_000 * 1024,
    });
    expect(swap).toEqual({ total: 4_000_000 * 1024, used: 1_000_000 * 1024 });
    expect(parseMeminfo("nothing here")).toEqual({});
  });

  it("sums network bytes without loopback and derives rates", () => {
    expect(parseNetDev(NET)).toEqual({ rx: 1500, tx: 2500 });
    expect(parseNetDev("lo: 1 2 3 4 5 6 7 8 9")).toBeUndefined();
    expect(
      rate({ rx: 0, tx: 0, at: 0 }, { rx: 2048, tx: 1024, at: 2000 }),
    ).toEqual({ rx: 1024, tx: 512 });
    expect(
      rate({ rx: 10, tx: 10, at: 0 }, { rx: 0, tx: 0, at: 1000 }),
    ).toBeUndefined();
  });

  it("parses load, the OS name and the hottest sane sensor", () => {
    expect(parseLoadavg("0.50 1.25 2.00 1/200 999")).toEqual([0.5, 1.25, 2]);
    expect(parseLoadavg("x")).toBeUndefined();
    expect(parseOsRelease('NAME=Fedora\nPRETTY_NAME="Fedora Linux 44"\n')).toBe(
      "Fedora Linux 44",
    );
    expect(parseOsRelease("NAME=Unnamed")).toBeUndefined();
    expect(parseThermal("45000\n-273000\n61500\n999999\n")).toBe(61.5);
    expect(parseThermal("")).toBeUndefined();
  });
});

describe("CPU temperature sensors", () => {
  it("prefers the CPU's hwmon sensor over GPU and NVMe readings", () => {
    expect(
      parseHwmon("nvme 33850\namdgpu 72000\nk10temp 54625\nacpitz 40000"),
    ).toBe(54.6);
    expect(parseHwmon("acpitz 40000\nnvme 30000")).toBe(40);
    expect(parseHwmon("amdgpu 72000\nnvme 33850\nbroken")).toBeUndefined();
    // A broken reading does not hide a valid one from the same driver.
    expect(parseHwmon("coretemp -1\ncoretemp 50000")).toBe(50);
  });
});

describe("local collector", () => {
  const files: Record<string, string> = {
    "/proc/stat": STAT_1,
    "/proc/meminfo": MEMINFO,
    "/proc/net/dev": NET,
    "/proc/loadavg": "1 2 3 1/1 1",
    "/proc/uptime": "120 1",
    "/etc/os-release": 'PRETTY_NAME="Test Linux"',
    "/sys/class/power_supply/BAT0/type": "Battery\n",
    "/sys/class/power_supply/BAT0/capacity": "87\n",
    "/sys/class/power_supply/BAT0/status": "Charging\n",
    "/sys/class/thermal/thermal_zone0/temp": "50000",
    "/proc/7/stat":
      "7 (my (odd) proc) S 1 1 1 0 -1 0 0 0 0 0 100 50 0 0 20 0 1 0 0 0 256",
  };
  const fakeOs = {
    hostname: () => "box",
    userInfo: () => ({ username: "me" }) as never,
    type: () => "Linux",
    release: () => "6.1.0",
    version: () => "#1 SMP",
    arch: () => "arm64",
    uptime: () => 5,
    cpus: () => [
      {
        model: "Test CPU",
        speed: 1,
        times: { user: 1, nice: 0, sys: 1, idle: 8, irq: 0 },
      },
    ],
    loadavg: () => [0, 0, 0],
    totalmem: () => 1024 * 1024,
    freemem: () => 512 * 1024,
  };

  it("reads Linux /proc and /sys, with processes only on request", async () => {
    let now = 1_000;
    const collect = createLocalCollector({
      platform: "linux",
      readText: async (file) => {
        if (file in files) return files[file]!;
        throw new Error("ENOENT");
      },
      readSmallTextSync: (file) => {
        if (file in files) return files[file]!;
        throw new Error("ENOENT");
      },
      listDirectory: async (directory) =>
        ({
          "/sys/class/power_supply": ["AC", "BAT0"],
          "/sys/class/thermal": ["thermal_zone0", "cooling_device0"],
          "/proc": ["7", "8", "self", "cpuinfo"],
        })[directory] ?? [],
      statfs: async () => ({ blocks: 100, bfree: 40, bavail: 30, bsize: 1024 }),
      os: fakeOs as never,
      now: () => now,
      homeDirectory: "/home/me",
    });
    const sample = await collect({ detail: false });
    expect(sample.system).toMatchObject({
      hostname: "box",
      user: "me",
      os: "Test Linux",
      uptimeSeconds: 120,
    });
    expect(sample.cpu).toMatchObject({
      count: 2,
      load: [1, 2, 3],
      model: "Test CPU",
    });
    expect(sample.cpu?.percent).toBeUndefined();
    // "/" and the home folder are the same file system here: shown once.
    expect(sample.disks).toEqual([
      { mount: "/", total: 90 * 1024, used: 60 * 1024 },
    ]);
    expect(sample.battery).toEqual({ percent: 87, charging: true });
    expect(sample.temperature).toBe(50);
    expect(sample.processes).toBeUndefined();
    expect(isMonitorSample(sample)).toBe(true);

    now = 2_000;
    files["/proc/stat"] = STAT_2;
    const detailed = await collect({ detail: true });
    expect(detailed.cpu?.percent).toBeCloseTo(50);
    expect(detailed.processes?.[0]).toMatchObject({
      pid: 7,
      name: "my (odd) proc",
    });
    expect(isMonitorSample(detailed)).toBe(true);
  });

  it("uses portable figures elsewhere and leaves out what is unknown", async () => {
    const collect = createLocalCollector({
      platform: "win32",
      readText: async () => {
        throw new Error("no /proc here");
      },
      readSmallTextSync: () => {
        throw new Error("no /proc here");
      },
      listDirectory: async () => [],
      statfs: async () => {
        throw new Error("unreadable");
      },
      os: fakeOs as never,
      now: () => 0,
      homeDirectory: "C:\\Users\\me",
    });
    const sample = await collect({ detail: true });
    expect(sample.memory).toEqual({ total: 1024 * 1024, used: 512 * 1024 });
    expect(sample.cpu?.load).toBeUndefined();
    expect(sample.swap).toBeUndefined();
    expect(sample.network).toBeUndefined();
    expect(sample.processes).toBeUndefined();
    expect(sample.disks).toEqual([]);
    expect(sample.system.os).toBe("#1 SMP");
    expect(isMonitorSample(sample)).toBe(true);
  });
});

describe("System Monitor backend", () => {
  const backend = () =>
    activate(
      { signal: new AbortController().signal },
      {
        platform: "linux",
        readText: async () => {
          throw new Error("unused");
        },
        readSmallTextSync: () => {
          throw new Error("unused");
        },
        listDirectory: async () => [],
        statfs: async () => {
          throw new Error("unused");
        },
        os: {
          hostname: () => "box",
          userInfo: () => ({ username: "me" }) as never,
          type: () => "Linux",
          release: () => "6.1.0",
          version: () => "#1",
          arch: () => "x64",
          machine: () => "x86_64",
          uptime: () => 1,
          cpus: () => [],
          loadavg: () => [0, 0, 0],
          totalmem: () => 1024,
          freemem: () => 512,
        },
        now: () => 1,
        homeDirectory: "/home/me",
      },
    );

  it("answers only a well-formed sample request", async () => {
    const { invoke } = backend();
    const signal = new AbortController().signal;
    for (const value of [
      null,
      [],
      { operation: "sample" },
      { operation: "sample", detail: "yes" },
      { operation: "other", detail: true },
      { operation: "sample", detail: true, extra: 1 },
    ])
      expect(await invoke(value, signal)).toEqual({
        ok: false,
        error: "invalid-request",
      });
    const reply = (await invoke(
      { operation: "sample", detail: false },
      signal,
    )) as {
      ok: boolean;
      sample: unknown;
    };
    expect(reply.ok).toBe(true);
    expect(isMonitorSample(reply.sample)).toBe(true);
  });

  it("refuses after cancellation and while a reading is running", async () => {
    const { invoke } = backend();
    const aborted = new AbortController();
    aborted.abort();
    expect(
      await invoke({ operation: "sample", detail: true }, aborted.signal),
    ).toEqual({ ok: false, error: "unavailable" });
    const signal = new AbortController().signal;
    const first = invoke({ operation: "sample", detail: true }, signal);
    expect(await invoke({ operation: "sample", detail: true }, signal)).toEqual(
      { ok: false, error: "busy" },
    );
    expect(await first).toMatchObject({ ok: true });
  });
});

describe("System Monitor samples", () => {
  it("rejects replies a page must not show", () => {
    const valid = { collectedAt: 1, system: {}, disks: [] };
    expect(isMonitorSample(valid)).toBe(true);
    expect(isMonitorSample({ ...valid, memory: { total: 1, used: 2 } })).toBe(
      false,
    );
    expect(
      isMonitorSample({ ...valid, system: { hostname: "x".repeat(300) } }),
    ).toBe(false);
    expect(
      isMonitorSample({ ...valid, battery: { percent: 101, charging: true } }),
    ).toBe(false);
    expect(isMonitorSample({ ...valid, disks: undefined })).toBe(false);
  });

  it("formats sizes and durations", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.50 KiB");
    expect(formatBytes(150 * 1024 * 1024)).toBe("150 MiB");
    expect(formatUptime(59)).toBe("0m");
    expect(formatUptime(3 * 3600 + 120)).toBe("3h 2m");
    expect(formatUptime(2 * 86_400 + 3600)).toBe("2d 1h");
  });
});
