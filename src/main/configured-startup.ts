import { createInitialConfigurationKit } from "./initial-configuration-kit";
import {
  loadUserConfiguration,
  type LoadUserConfigurationOptions,
  type UserConfigurationLoad,
} from "./user-configuration";

// The first window waits for this check. It normally takes under a second.
const STARTUP_FONT_GRACE_MS = 3_000;

export async function startWithUserConfiguration<Result>(
  options: LoadUserConfigurationOptions,
  start: (load: UserConfigurationLoad) => Result | Promise<Result>,
): Promise<Result> {
  const notice = await createInitialConfigurationKit(options);
  const load = await loadUserConfiguration({
    ...options,
    fontCheckGraceMs: STARTUP_FONT_GRACE_MS,
  });
  return start(
    notice ? { ...load, warnings: [...(load.warnings ?? []), notice] } : load,
  );
}
