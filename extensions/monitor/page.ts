import {
  createApplicationPage,
  setPageNotice,
} from "../../src/renderer/application-page.js";
import type { SupportedLanguage } from "../../src/shared/i18n.js";
import {
  mountHostedAppearance,
  type AppearanceBridge,
} from "../shared/appearance.js";
import { monitorMessages } from "./messages.js";
import { isMonitorSample, usagePercent, type MonitorSample } from "./sample.js";
import { renderSample, type MonitorHistory, type SortKey } from "./sections.js";

export interface MonitorBridge extends AppearanceBridge {
  onLanguage(listener: (language: SupportedLanguage) => void): () => void;
  request(value: unknown): Promise<unknown>;
  onVisibility(listener: (visible: boolean) => void): () => void;
}

export const MONITOR_INTERVAL_MS = 2_000;
const HISTORY_POINTS = 60;

function sampleOf(reply: unknown): MonitorSample | undefined {
  if (!reply || typeof reply !== "object") return undefined;
  const { ok, sample } = reply as { ok?: unknown; sample?: unknown };
  return ok === true && isMonitorSample(sample) ? sample : undefined;
}

const pushed = (values: readonly number[], value: number | undefined) =>
  value === undefined ? values : [...values, value].slice(-HISTORY_POINTS);

// The System Monitor panel: this computer's figures, refreshed every two
// seconds while the panel is visible and never otherwise. One reading is in
// flight at a time; a hidden panel drops a late reply.
export function mountMonitorPage(
  document: Document,
  bridge: MonitorBridge,
  timers: {
    readonly setTimeout: (run: () => void, ms: number) => number;
    readonly clearTimeout: (id: number) => void;
  } = {
    setTimeout: (run, ms) => document.defaultView!.setTimeout(run, ms),
    clearTimeout: (id) => document.defaultView!.clearTimeout(id),
  },
) {
  const unsubscribeAppearance = mountHostedAppearance(document, bridge);
  const hint = document.createElement("p");
  hint.className = "ui-hint";
  const hintText = document.createTextNode("");
  const learnMore = document.createElement("button");
  learnMore.type = "button";
  learnMore.className = "ui-link";
  learnMore.hidden = true;
  learnMore.addEventListener("click", () => {
    void bridge
      .request({ operation: "links.open.v1", link: "docs" })
      .catch(() => {});
  });
  hint.append(hintText, " ", learnMore);
  const notice = document.createElement("div");
  notice.hidden = true;
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  const readings = document.createElement("div");
  readings.className = "monitor-readings";
  const content = document.createElement("section");
  content.append(hint, readings);
  const page = createApplicationPage(document, { notice, content });
  page.setAttribute("role", "region");
  page.setAttribute("aria-label", "System Monitor");
  document.body.append(page);

  let language: SupportedLanguage = "en-US";
  let visible = false;
  let disposed = false;
  let failed = false;
  let unsupported = false;
  let inFlight = false;
  let generation = 0;
  let timer: number | undefined;
  let sortBy: SortKey = "cpu";
  let latest: MonitorSample | undefined;
  let history: MonitorHistory = { cpu: [], memory: [], rx: [], tx: [] };

  function render() {
    const m = monitorMessages(language);
    document.documentElement.lang = language;
    hintText.data = m.hint;
    learnMore.textContent = m.learnMore;
    setPageNotice(notice, {
      text: unsupported ? m.unsupported : failed ? m.failed : "",
      severity: unsupported ? "info" : failed ? "warning" : "info",
    });
    if (!latest) {
      const loading = document.createElement("p");
      loading.className = "ui-meta";
      loading.textContent = failed || unsupported ? "" : m.loading;
      readings.replaceChildren(loading);
      return;
    }
    readings.replaceChildren(
      ...renderSample(document, m, {
        sample: latest,
        history,
        sortBy,
        sort(key) {
          sortBy = key;
          render();
        },
      }),
    );
  }

  function schedule() {
    if (timer !== undefined) timers.clearTimeout(timer);
    timer = undefined;
    if (disposed || !visible || unsupported) return;
    timer = timers.setTimeout(() => {
      timer = undefined;
      void read();
    }, MONITOR_INTERVAL_MS);
  }

  async function read() {
    if (disposed || !visible || inFlight || unsupported) return;
    inFlight = true;
    const intent = generation;
    let reply: unknown;
    try {
      reply = await bridge.request({ operation: "sample", detail: true });
    } catch {
      reply = undefined;
    }
    inFlight = false;
    if (disposed || intent !== generation) return;
    const sample = sampleOf(reply);
    const error =
      !!reply && typeof reply === "object"
        ? (reply as { error?: unknown }).error
        : undefined;
    // A busy backend is still finishing the previous reading: not a failure.
    const busy = error === "busy";
    // Outside Linux it never answers: say so once and stop asking.
    unsupported = error === "unsupported";
    if (sample) {
      latest = sample;
      failed = false;
      history = {
        cpu: pushed(history.cpu, sample.cpu?.percent),
        memory: pushed(
          history.memory,
          sample.memory && usagePercent(sample.memory),
        ),
        rx: pushed(history.rx, sample.network?.rx),
        tx: pushed(history.tx, sample.network?.tx),
      };
    } else if (!busy && !unsupported) failed = true;
    render();
    schedule();
  }

  const unsubscribeVisibility = bridge.onVisibility((next) => {
    if (next === visible) return;
    visible = next;
    generation++;
    if (next) void read();
    else schedule();
  });
  const unsubscribeLanguage = bridge.onLanguage((next) => {
    if (disposed) return;
    language = next;
    render();
  });
  render();
  const ready = (async () => {
    try {
      const reply = (await bridge.request({
        operation: "host.capabilities",
      })) as { capabilities?: unknown };
      if (!disposed)
        learnMore.hidden = !(
          Array.isArray(reply.capabilities) &&
          reply.capabilities.includes("links.open.v1")
        );
    } catch {
      // Without the capability list the link stays hidden; readings go on.
    }
  })();
  return {
    ready,
    dispose() {
      disposed = true;
      generation++;
      if (timer !== undefined) timers.clearTimeout(timer);
      unsubscribeVisibility();
      unsubscribeLanguage();
      unsubscribeAppearance();
      page.remove();
    },
  };
}
