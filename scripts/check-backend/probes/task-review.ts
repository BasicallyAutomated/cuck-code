/**
 * Probes for a task's branch and review (src/api/contract/task-review.ts). Its routes take a CODE project's id and a
 * task with a branch, which the generic discovery does not pick; verify-lanes and the module test cover them.
 */
import type { Probes } from './types.ts';

export const taskReviewProbes: Probes = {
  getCodeTaskReview: {
    skip: 'takes a code project’s id and a task with a branch (scripts/verify/lanes.ts `taskBranch` covers it)',
  },
};
