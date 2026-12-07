import { mountMonitorPage, type MonitorBridge } from "./page.js";
mountMonitorPage(
  document,
  (window as unknown as { omxHostedContent: MonitorBridge }).omxHostedContent,
);
