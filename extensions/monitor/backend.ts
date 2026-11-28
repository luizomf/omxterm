import {
  createLocalCollector,
  nodeSystemAccess,
  type LocalSystemAccess,
} from "./collector.js";

// Reads this computer's figures on request. The view asks only while it is
// visible; nothing runs in the background, and nothing leaves the computer.
export function activate(
  { signal }: { signal: AbortSignal },
  access: LocalSystemAccess = nodeSystemAccess(),
) {
  const sample = createLocalCollector(access);
  let running = false;
  return {
    async invoke(value: unknown, requestSignal: AbortSignal) {
      if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        Object.keys(value).sort().join() !== "detail,operation" ||
        (value as { operation: unknown }).operation !== "sample" ||
        typeof (value as { detail: unknown }).detail !== "boolean"
      )
        return { ok: false, error: "invalid-request" };
      if (signal.aborted || requestSignal.aborted)
        return { ok: false, error: "unavailable" };
      // One reading at a time: overlapping ones would skew the CPU deltas.
      if (running) return { ok: false, error: "busy" };
      running = true;
      try {
        return {
          ok: true,
          sample: await sample({
            detail: (value as { detail: boolean }).detail,
          }),
        };
      } catch {
        return { ok: false, error: "unavailable" };
      } finally {
        running = false;
      }
    },
  };
}
