/**
 * The one-click rollback's guard (A4b.9): whether an incident's deploy can be rolled back to the target's `:rollback`
 * images right now, and if not, why. Asked with the runner's FRESH view of the job at every attempt (and with the
 * stored snapshot for display). The runner itself rolls back whatever a person asks on its status page; this rule is
 * what keeps the app's one click from undoing a deploy that going back to old images cannot undo.
 *
 * `rollbackGuard` is a seam, not a setting: verify-incidents swaps it for a mutant that lets everything through and
 * must catch it (./verify-incidents.test.ts).
 */
import type { CodeIncidentRollbackBlock } from '../../../src/api/contract/index.ts';
import type { JobRecord } from '../../../deploy-runner/src/types.ts';

export type GuardedJob = Pick<JobRecord, 'status' | 'previousVersion'> & {
  readonly classification: Pick<JobRecord['classification'], 'reversible'>;
};

export type RollbackGuard = (job: GuardedJob) => CodeIncidentRollbackBlock | null;

export const rollbackBlockOf: RollbackGuard = (job) => {
  // First: a deploy that dropped or rewrote data cannot be undone by retagging images, whatever its status.
  if (!job.classification.reversible) return 'not_reversible';
  switch (job.status) {
    case 'rolled_back':
      return 'already_rolled_back';
    case 'rolling_back':
      return 'rolling_back';
    // Confirmed: `:rollback` was released for the next deploy, so there is no way back left to take.
    case 'succeeded':
      return 'rollback_released';
    // Stopped before anything changed.
    case 'aborted':
      return 'nothing_changed';
    case 'running':
    case 'deployed':
    case 'failed':
      return job.previousVersion === null ? 'no_previous_images' : null;
  }
};

/** The guard in use; only the verify replaces it (`setRollbackGuard`), and restores it after. */
let current: RollbackGuard = rollbackBlockOf;
export const rollbackGuard = (): RollbackGuard => current;
export function setRollbackGuard(guard: RollbackGuard): void {
  current = guard;
}
