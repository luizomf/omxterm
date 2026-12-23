/** The lookup gave no answer, which says nothing about the font itself. */
export class InstalledFontLookupError extends Error {}

export function parseLookupOutput(stdout: string): unknown {
  try {
    return JSON.parse(stdout) as unknown;
  } catch {
    throw new InstalledFontLookupError(
      "Installed font family lookup returned invalid data",
    );
  }
}
