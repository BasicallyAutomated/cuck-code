/**
 * Asking for an evaluation: a person's "Evaluate these models" or "Run now" (./service.ts `requestRun`), and the
 * models module after a chain or ladder save ONLY when `EVALUATIONS_AUTO_RUN` is on (`evaluatesOnSave`; in the same
 * transaction, so the job exists only if the change commits). The job (./job.ts) compares every model's place with the
 * one it was last evaluated in and re-runs the suite for those that moved. Imports nothing of the models module, so
 * that module can call it without a cycle.
 */
import type { Kysely } from 'kysely';
import { enqueue } from '../../core/jobs/queue.ts';

export const EVALUATIONS_RUN_JOB = 'evaluations.run';

export interface EvaluationJobPayload {
  readonly orgId: string;
  /** Who asked (their pools pay for the suite's model calls). */
  readonly userId: string;
  /** Models run whatever changed (a person's "Run now"); absent: only the ones whose place changed. */
  readonly force?: readonly string[];
}

export async function requestEvaluation<T>(db: Kysely<T>, payload: EvaluationJobPayload): Promise<void> {
  await enqueue(db, EVALUATIONS_RUN_JOB, payload, { maxAttempts: 2 });
}

/**
 * Whether a chain or ladder save queues the suite by itself: never by default (each run is real model calls with the
 * saver's keys), only with `EVALUATIONS_AUTO_RUN` on, and never for "Restore the default" (an empty list).
 */
export const evaluatesOnSave = (
  config: { readonly EVALUATIONS_AUTO_RUN: boolean },
  entries: readonly unknown[],
): boolean => config.EVALUATIONS_AUTO_RUN && entries.length > 0;
