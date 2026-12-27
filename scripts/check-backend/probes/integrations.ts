/** Probes for the integrations feature (removed with it by `pnpm feature:remove integrations`). */
import type { Probes } from './types.ts';

export const integrationsProbes: Probes = {
  getPluginStorage: { skip: 'answers only for a plugin that declared storage (forbidden otherwise)' },
};
