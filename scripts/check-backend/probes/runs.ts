/**
 * Probes for multi-machine runs (src/api/contract/runs.ts). Its project routes take a CODE project's id under
 * `/v1/projects/…`, which the generic discovery does not pick (in the mock the first collection listing a `projectId`
 * is not a code project); the writes still go to an id that does not exist and must answer the error envelope.
 */
import type { Probes } from './types.ts';

export const runsProbes: Probes = {
  listRuns: {
    skip: 'takes a code project’s id, which the generic discovery does not pick (scripts/verify/runs.ts and tests/unit/runs cover it)',
  },
  listMatrices: {
    skip: 'takes a code project’s id, which the generic discovery does not pick (scripts/verify/test-matrices.ts and tests/unit/runs/matrices.test.ts cover it)',
  },
};
