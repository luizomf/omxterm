import type { MonitorMessages } from "./messages.js";
import {
  formatBytes,
  formatRate,
  formatUptime,
  usagePercent,
  type MonitorProcess,
  type MonitorSample,
  type MonitorUsage,
} from "./sample.js";

const SVG = "http://www.w3.org/2000/svg";

// The last readings drawn as small graphs, oldest first.
export interface MonitorHistory {
  readonly cpu: readonly number[];
  readonly memory: readonly number[];
  readonly rx: readonly number[];
  readonly tx: readonly number[];
}

export type SortKey = "cpu" | "memory";

interface Kit {
  readonly document: Document;
  readonly m: MonitorMessages;
}

export const percentText = (value: number) => `${Math.round(value)}%`;

function element<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function section(kit: Kit, title: string, ...children: Node[]) {
  const node = element(kit.document, "section", "monitor-section");
  node.append(element(kit.document, "h2", undefined, title), ...children);
  return node;
}

function row(kit: Kit, label: string, value: string) {
  const node = element(kit.document, "div", "monitor-row");
  node.append(
    element(kit.document, "span", "ui-meta", label),
    element(kit.document, "span", "monitor-value", value),
  );
  return node;
}

// A bar with its value exposed to assistive technology; the percentage is
// always printed beside it, so the bar is never the only signal.
function meter(document: Document, percent: number, label: string) {
  const bar = element(document, "div", "monitor-meter");
  bar.setAttribute("role", "meter");
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  bar.setAttribute("aria-valuenow", String(Math.round(percent)));
  bar.setAttribute("aria-label", label);
  const fill = element(document, "div", "monitor-meter-fill");
  fill.style.width = `${Math.min(100, Math.max(0, percent))}%`;
  bar.append(fill);
  return bar;
}

// A line graph of the last values from 0 to max, built from SVG nodes.
function sparkline(
  document: Document,
  values: readonly number[],
  options: { readonly max?: number; readonly label: string },
) {
  const width = 120;
  const height = 28;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "monitor-sparkline");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", options.label);
  if (values.length < 2) return svg;
  const max = Math.max(options.max ?? 0, ...values, 1);
  const step = width / (values.length - 1);
  const line = document.createElementNS(SVG, "polyline");
  line.setAttribute(
    "points",
    values
      .map(
        (value, index) =>
          `${(index * step).toFixed(1)},${(height - (value / max) * (height - 2) - 1).toFixed(1)}`,
      )
      .join(" "),
  );
  svg.append(line);
  return svg;
}

function usageRows(kit: Kit, title: string, usage: MonitorUsage) {
  const percent = usagePercent(usage);
  return [
    row(
      kit,
      title,
      `${percentText(percent)} · ${kit.m.usage(formatBytes(usage.used), formatBytes(usage.total))}`,
    ),
    meter(kit.document, percent, `${title} ${percentText(percent)}`),
  ];
}

function hostHeader(kit: Kit, sample: MonitorSample) {
  const { system } = sample;
  return element(
    kit.document,
    "p",
    "monitor-host",
    `${system.user ? `${system.user}@` : ""}${system.hostname ?? ""}`,
  );
}

function systemSection(kit: Kit, sample: MonitorSample) {
  const { system } = sample;
  const value = (text: string | undefined) => text ?? kit.m.unavailableText;
  return section(
    kit,
    kit.m.system,
    row(kit, kit.m.os, value(system.os)),
    row(kit, kit.m.kernel, value(system.kernel)),
    row(kit, kit.m.arch, value(system.arch)),
    row(
      kit,
      kit.m.uptime,
      value(
        system.uptimeSeconds === undefined
          ? undefined
          : formatUptime(system.uptimeSeconds),
      ),
    ),
  );
}

function cpuSection(kit: Kit, sample: MonitorSample, history: MonitorHistory) {
  const cpu = sample.cpu;
  if (!cpu) return [];
  const cores = element(kit.document, "div", "monitor-cores");
  cpu.cores.forEach((value, index) => {
    const core = meter(
      kit.document,
      value,
      kit.m.core(index, percentText(value)),
    );
    core.title = kit.m.core(index, percentText(value));
    cores.append(core);
  });
  const load = cpu.load
    ? [
        element(
          kit.document,
          "p",
          "ui-meta",
          kit.m.load(
            cpu.load[0].toFixed(2),
            cpu.load[1].toFixed(2),
            cpu.load[2].toFixed(2),
          ),
        ),
      ]
    : [];
  return [
    section(
      kit,
      kit.m.cpu,
      row(
        kit,
        kit.m.cores(cpu.count),
        cpu.percent === undefined ? "…" : percentText(cpu.percent),
      ),
      ...(cpu.model
        ? [element(kit.document, "p", "monitor-model ui-meta", cpu.model)]
        : []),
      sparkline(kit.document, history.cpu, { max: 100, label: kit.m.cpu }),
      ...load,
      ...(cpu.cores.length > 0 ? [cores] : []),
    ),
  ];
}

function memorySection(
  kit: Kit,
  sample: MonitorSample,
  history: MonitorHistory,
) {
  const title = kit.m.memory;
  return section(
    kit,
    title,
    ...(sample.memory
      ? [
          ...usageRows(kit, title, sample.memory),
          sparkline(kit.document, history.memory, { max: 100, label: title }),
        ]
      : [row(kit, title, kit.m.unavailableText)]),
    ...(sample.swap ? usageRows(kit, kit.m.swap, sample.swap) : []),
  );
}

function disksSection(kit: Kit, sample: MonitorSample) {
  return sample.disks.length === 0
    ? []
    : [
        section(
          kit,
          kit.m.disks,
          ...sample.disks.flatMap((disk) => usageRows(kit, disk.mount, disk)),
        ),
      ];
}

function networkSection(
  kit: Kit,
  sample: MonitorSample,
  history: MonitorHistory,
) {
  if (!sample.network) return [];
  return [
    section(
      kit,
      kit.m.network,
      row(kit, kit.m.download, formatRate(sample.network.rx)),
      sparkline(kit.document, history.rx, { label: kit.m.download }),
      row(kit, kit.m.upload, formatRate(sample.network.tx)),
      sparkline(kit.document, history.tx, { label: kit.m.upload }),
    ),
  ];
}

function sensorsSection(kit: Kit, sample: MonitorSample) {
  const { temperature, battery } = sample;
  if (temperature === undefined && !battery) return [];
  return [
    section(
      kit,
      kit.m.sensors,
      ...(temperature === undefined
        ? []
        : [row(kit, kit.m.temperature, `${temperature.toFixed(1)} °C`)]),
      ...(battery
        ? [
            row(
              kit,
              kit.m.battery,
              `${percentText(battery.percent)}${battery.charging ? ` · ${kit.m.charging}` : ""}`,
            ),
          ]
        : []),
    ),
  ];
}

function processTable(
  kit: Kit,
  processes: readonly MonitorProcess[],
  sortBy: SortKey,
  sort: (key: SortKey) => void,
) {
  const { document, m } = kit;
  const table = element(document, "table", "monitor-processes");
  const headRow = element(document, "tr");
  const sortHeader = (key: SortKey, label: string) => {
    const cell = element(document, "th", "monitor-number");
    cell.setAttribute("aria-sort", sortBy === key ? "descending" : "none");
    const button = element(
      document,
      "button",
      "page-control page-button page-button-text",
      label,
    );
    button.type = "button";
    button.dataset.sort = key;
    button.addEventListener("click", () => sort(key));
    cell.append(button);
    return cell;
  };
  headRow.append(
    element(document, "th", "monitor-number", m.pid),
    element(document, "th", undefined, m.name),
    sortHeader("cpu", m.cpu),
    sortHeader("memory", m.memory),
  );
  const head = element(document, "thead");
  head.append(headRow);
  const body = element(document, "tbody");
  for (const process of [...processes].sort(
    (left, right) => right[sortBy] - left[sortBy],
  )) {
    const line = element(document, "tr");
    line.append(
      element(document, "td", "monitor-number", String(process.pid)),
      element(document, "td", "monitor-name", process.name),
      element(document, "td", "monitor-number", `${process.cpu.toFixed(1)}%`),
      element(
        document,
        "td",
        "monitor-number",
        `${process.memory.toFixed(1)}%`,
      ),
    );
    body.append(line);
  }
  table.append(head, body);
  return table;
}

// Every section of one reading, in display order.
export function renderSample(
  document: Document,
  m: MonitorMessages,
  reading: {
    readonly sample: MonitorSample;
    readonly history: MonitorHistory;
    readonly sortBy: SortKey;
    readonly sort: (key: SortKey) => void;
  },
): HTMLElement[] {
  const kit: Kit = { document, m };
  const { sample, history } = reading;
  return [
    hostHeader(kit, sample),
    systemSection(kit, sample),
    ...cpuSection(kit, sample, history),
    memorySection(kit, sample, history),
    ...disksSection(kit, sample),
    ...networkSection(kit, sample, history),
    ...sensorsSection(kit, sample),
    section(
      kit,
      m.processes,
      sample.processes?.length
        ? processTable(kit, sample.processes, reading.sortBy, reading.sort)
        : element(document, "p", "ui-meta", m.processesUnavailable),
    ),
  ];
}
