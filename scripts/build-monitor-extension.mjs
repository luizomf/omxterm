import { pathToFileURL } from "node:url";
import { buildExtension } from "./build-files-extension.mjs";

export function buildMonitorExtension(output, suppliedCommit) {
  return buildExtension("monitor", output, suppliedCommit);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.length > 4)
    throw new Error(
      "Usage: build-monitor-extension.mjs [OUTPUT [SOURCE_COMMIT]]",
    );
  await buildMonitorExtension(process.argv[2], process.argv[3]);
  console.log(
    "Built separate System Monitor archive, checksum and unqualified build receipt.",
  );
}
