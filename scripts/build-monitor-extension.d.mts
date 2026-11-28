import type { FilesBuildReceipt } from "./build-files-extension.mjs";

export function buildMonitorExtension(
  output?: string,
  suppliedCommit?: string,
): Promise<FilesBuildReceipt>;
