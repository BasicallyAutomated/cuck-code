/**
 * Probes for previews (src/api/contract/previews.ts). Its routes take a CODE project's id under `/v1/projects/…`:
 * the reference server keeps code projects and projects in one table, but the generic discovery reads `projectId`
 * from whichever collection lists one first, which in the mock is not a code project. The writes still go to an id
 * that does not exist and must answer the error envelope.
 */
import type { Probes } from './types.ts';

export const previewsProbes: Probes = {
  getPreviews: {
    skip: 'takes a code project’s id, which the generic discovery does not pick (server/features/previews/previews.test.ts and verify-previews cover it)',
  },
};
