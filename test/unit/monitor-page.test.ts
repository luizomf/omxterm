// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  MONITOR_INTERVAL_MS,
  mountMonitorPage,
  type MonitorBridge,
} from "../../extensions/monitor/page";

const sample = (cpu: number) => ({
  collectedAt: 1,
  system: { hostname: "box", user: "me", os: "Test Linux", uptimeSeconds: 90 },
  cpu: { percent: cpu, cores: [cpu, cpu], count: 2, load: [1, 2, 3] },
  memory: { total: 100, used: 25 },
  disks: [{ mount: "/", total: 100, used: 50 }],
  processes: [
    { pid: 1, name: "light", cpu: 1, memory: 40 },
    { pid: 2, name: "busy", cpu: 80, memory: 2 },
  ],
});

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
});

function setup(reply: (count: number) => unknown) {
  const timers: { run: () => void; ms: number }[] = [];
  let visibility!: (visible: boolean) => void;
  let language!: (language: "en-US" | "pt-BR") => void;
  let samples = 0;
  const request = vi.fn<MonitorBridge["request"]>(async (value) => {
    const operation = (value as { operation: string }).operation;
    if (operation === "host.capabilities")
      return { capabilities: ["links.open.v1"] };
    if (operation === "sample") return reply(++samples);
    return { ok: true };
  });
  const page = mountMonitorPage(
    document,
    {
      onAppearance: () => () => {},
      onLanguage(listener) {
        language = listener;
        return () => {};
      },
      onVisibility(listener) {
        visibility = listener;
        return () => {};
      },
      request,
    },
    {
      setTimeout(run, ms) {
        timers.push({ run, ms });
        return timers.length;
      },
      clearTimeout(id) {
        timers[id - 1] = { run: () => {}, ms: -1 };
      },
    },
  );
  dispose = page.dispose;
  const sampleCalls = () =>
    request.mock.calls.filter(
      ([value]) => (value as { operation: string }).operation === "sample",
    ).length;
  return { page, timers, request, sampleCalls, visibility, language };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it("reads nothing until the panel is shown, then every interval", async () => {
  const view = setup((count) => ({ ok: true, sample: sample(count * 10) }));
  await view.page.ready;
  expect(view.sampleCalls()).toBe(0);
  view.visibility(true);
  await settle();
  expect(view.sampleCalls()).toBe(1);
  expect(document.body.textContent).toContain("me@box");
  expect(document.body.textContent).toContain("Test Linux");
  expect(view.timers.at(-1)?.ms).toBe(MONITOR_INTERVAL_MS);
  view.timers.at(-1)!.run();
  await settle();
  expect(view.sampleCalls()).toBe(2);
  expect(document.querySelectorAll('[role="meter"]').length).toBeGreaterThan(2);
  // Hidden: the pending reading is cancelled and nothing else is asked.
  view.visibility(false);
  expect(view.timers.at(-1)?.ms).toBe(-1);
  await settle();
  expect(view.sampleCalls()).toBe(2);
});

it("sorts processes and follows the interface language", async () => {
  const view = setup(() => ({ ok: true, sample: sample(5) }));
  view.visibility(true);
  await settle();
  const names = () =>
    [...document.querySelectorAll(".monitor-name")].map(
      (cell) => cell.textContent,
    );
  expect(names()).toEqual(["busy", "light"]);
  document.querySelector<HTMLButtonElement>('[data-sort="memory"]')!.click();
  expect(names()).toEqual(["light", "busy"]);
  view.language("pt-BR");
  expect(document.documentElement.lang).toBe("pt-BR");
  expect(document.body.textContent).toContain("Memória");
});

it("says when a reading fails and recovers on the next one", async () => {
  const view = setup((count) =>
    count === 1
      ? { ok: false, error: "unavailable" }
      : { ok: true, sample: sample(1) },
  );
  view.visibility(true);
  await settle();
  const notice = document.querySelector<HTMLElement>('[role="status"]')!;
  expect(notice.hidden).toBe(false);
  expect(notice.dataset.severity).toBe("warning");
  view.timers.at(-1)!.run();
  await settle();
  expect(notice.hidden).toBe(true);
  expect(document.body.textContent).toContain("me@box");
});

it("does not show malformed replies or treat a busy backend as a failure", async () => {
  const view = setup((count) =>
    count === 1
      ? { ok: false, error: "busy" }
      : { ok: true, sample: { ...sample(1), memory: { total: 1, used: 5 } } },
  );
  view.visibility(true);
  await settle();
  const notice = document.querySelector<HTMLElement>('[role="status"]')!;
  expect(notice.hidden).toBe(true);
  view.timers.at(-1)!.run();
  await settle();
  expect(notice.hidden).toBe(false);
  expect(document.body.textContent).not.toContain("me@box");
});

it("says once that it works on Linux only and stops asking", async () => {
  const view = setup(() => ({ ok: false, error: "unsupported" }));
  view.visibility(true);
  await settle();
  const notice = document.querySelector<HTMLElement>('[role="status"]')!;
  expect(notice.hidden).toBe(false);
  expect(notice.textContent).toContain("Linux");
  expect(notice.dataset.severity).not.toBe("warning");
  expect(view.timers.filter(({ ms }) => ms > 0)).toEqual([]);
  view.visibility(false);
  view.visibility(true);
  await settle();
  expect(view.sampleCalls()).toBe(1);
});
