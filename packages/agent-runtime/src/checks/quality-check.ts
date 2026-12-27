/**
 * One round-two quality check (./kinds.ts › QUALITY_CHECK_KINDS): what each `./kind-<kind>.ts` implements and the
 * verifier's registry (../verifier/checks.ts › QUALITY_CHECKS) runs. A check that could not run says so (`skipped`
 * with why, or `error`), never `passed`, exactly as a definition of done's own checks do.
 */
import type { DoneCheckOutcome } from '../contract/done.ts';
import type { RuntimePorts } from '../ports.ts';
import type { DoneTask } from '../verifier/types.ts';
import type { QualityCheckKind } from './kinds.ts';

export interface QualityCheckInput {
  readonly task: DoneTask;
  /** The runtime's ports: the tool host reads the task's tree, git and checkpoints its diff. */
  readonly ports: RuntimePorts;
  readonly signal: AbortSignal;
  /**
   * The turn the check runs at the end of (a stop gate passes it): its input names the checkpoint the turn started
   * from, so a check can measure the turn's own change (lane HYGIENE, ./diff-lines.ts). Absent: the newest one.
   */
  readonly turn?: { readonly input: string };
}

export interface QualityCheckAnswer {
  readonly outcome: DoneCheckOutcome;
  /** One line about the run; null when there is nothing to say. */
  readonly detail: string | null;
  /** What the check found, one line each (a finding, a duplicated helper, the split asked for). */
  readonly findings: readonly string[];
}

export interface QualityCheckResult extends QualityCheckAnswer {
  readonly kind: QualityCheckKind;
  readonly durationMs: number;
}

export interface QualityCheck {
  readonly kind: QualityCheckKind;
  run(input: QualityCheckInput): Promise<QualityCheckAnswer>;
}

/** A stub's answer: the check does not exist yet (the lane that builds it is named). */
export const notBuilt = (lane: string): QualityCheckAnswer => ({
  outcome: 'skipped',
  detail: `not built yet (lane ${lane})`,
  findings: [],
});
