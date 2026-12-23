import type { InstalledFontFamilyMetrics } from "./installed-font-family";
import { InstalledFontLookupError } from "./installed-font-lookup";

export type FontCheckAnswer =
  InstalledFontFamilyMetrics | "unanswered" | undefined;

/** Settles as "unanswered" when the lookup fails to run or outlasts `graceMs`. */
export async function answeredFontCheck(
  check: Promise<InstalledFontFamilyMetrics | undefined>,
  graceMs: number | undefined,
): Promise<FontCheckAnswer> {
  const answer = check.catch((cause: unknown) => {
    if (cause instanceof InstalledFontLookupError) return "unanswered" as const;
    throw cause;
  });
  if (graceMs === undefined) return answer;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      answer,
      new Promise<"unanswered">((resolve) => {
        timer = setTimeout(resolve, graceMs, "unanswered");
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
