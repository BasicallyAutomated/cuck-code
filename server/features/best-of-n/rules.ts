/** Best-of-N's pure rules (A5.9): which attempt the verifier recommends, what a run has spent, how the cards read. */
import type { BestOfNAttemptCard, BestOfNRunCard, BestOfNVerdictState } from '../../../src/api/contract/best-of-n.ts';
import type { Attempt, BestOfNRun } from './types.ts';

/** Attempts the verifier agreed with: the only ones that may be picked. */
export const passing = (attempts: readonly Attempt[]): readonly Attempt[] =>
  attempts.filter((attempt) => attempt.verdict?.agrees === true);

export const totalSpend = (attempts: readonly Attempt[]): number =>
  attempts.reduce((sum, attempt) => sum + attempt.spentUsd, 0);

/**
 * The verifier's own pick: among the attempts it agreed with, the one that spent least (the definition of done is
 * met by each, so the cheaper way wins), then the earlier started. NEVER by who finished first: a fast attempt the
 * verifier did not agree with is not a candidate, and a fast one it did agree with is not preferred for being fast.
 */
export function recommend(attempts: readonly Attempt[]): Attempt | null {
  const ranked = [...passing(attempts)].sort((a, b) => a.spentUsd - b.spentUsd);
  return ranked[0] ?? null;
}

const verdictState = (attempt: Attempt): BestOfNVerdictState =>
  attempt.verdict === null ? 'pending' : attempt.verdict.agrees ? 'passed' : 'failed';

export function cardOf(run: BestOfNRun): BestOfNRunCard {
  const recommended = run.status === 'picked' || run.status === 'closed' ? null : recommend(run.attempts);
  const attempts = run.attempts.map((attempt): BestOfNAttemptCard => ({
    id: attempt.id,
    label: attempt.approach.label,
    model: attempt.approach.model,
    branch: attempt.branch,
    status: attempt.status,
    spentUsd: attempt.spentUsd,
    verdict: verdictState(attempt),
    reasons: attempt.verdict?.reasons ?? [],
    recommended: recommended?.id === attempt.id,
  }));
  return {
    id: run.id,
    taskTitle: run.task.title,
    reason: run.reason,
    status: run.status,
    capUsd: run.capUsd,
    spentUsd: totalSpend(run.attempts),
    attempts,
    pickedAttemptId: run.pickedAttemptId,
    cleanupAt: run.cleanupAt === null ? null : new Date(run.cleanupAt).toISOString(),
  };
}
