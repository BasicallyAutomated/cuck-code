/** Probes for the display preferences (capability `personalize.sync`): `--writes` PATCHes nothing (a no-op update). */
import type { Probes } from './types.ts';

export const personalizeProbes: Probes = {
  updateDisplayPreferences: { write: { body: () => ({}) } },
};
