/** Probes for the projects feature (removed with it by `pnpm feature:remove projects`). */
import type { Probes } from './types.ts';

export const projectsProbes: Probes = {
  // The members editor's people picker asks for a few at a time (the project comes from GET /v1/projects).
  listProjectCandidates: { query: () => ({ limit: 5 }) },
};
