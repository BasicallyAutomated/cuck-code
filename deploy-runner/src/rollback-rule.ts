/**
 * The one rollback rule, pure, shared by everything that may roll a job back: the executor (executor.ts
 * `restoreRule`, `changed`), the journal reader the watchdog's forced command calls (job-facts.ts), and what the
 * runner tells the watchdog on every poll (`WatchView`). Three readers of one rule, so a tool outside the runner can
 * never decide differently from the runner itself (docs/deploy-runner.md § Restoring a snapshot).
 *
 *   restore  the job has a snapshot its target can restore, the new version was started (its migrations may have
 *            run) and it never reached `deployed`: put the snapshot back, then move the images back
 *   image    move the images back only (a reversible deploy, or one whose new version never started)
 *   ask      the deploy cannot be undone and it went live: never by itself, a person chooses on the status page
 *   start    a cold snapshot stopped the target but no image was moved yet: bring the SAME images up again; moving
 *            `:rollback` to `:latest` here would put back the version from the deploy before the running one
 *   nothing  nothing that changes what runs has started: there is nothing to undo
 */
import type { StepPhase, StepStatus } from './types.ts';

export type RollbackRule = 'restore' | 'image' | 'ask' | 'start' | 'nothing';

export interface StepFact {
  readonly name: string;
  readonly phase: StepPhase;
  readonly status: StepStatus;
  readonly attempts: number;
}

export interface RuleFacts {
  /** The target has a restore command. */
  readonly canRestore: boolean;
  readonly snapshotPath: string | null;
  readonly deployedAt: string | null;
  readonly steps: readonly StepFact[];
}

const attempted = (steps: readonly StepFact[], name: string): boolean =>
  steps.some((s) => s.phase === 'deploy' && s.name === name && s.attempts > 0);

/** The new version was started: its migrations may have run. */
export const newVersionStarted = (steps: readonly StepFact[]): boolean => attempted(steps, 'restart');

/** `:latest` may have moved: place-new (which runs only after tag-rollback is done) was attempted. */
export const imagesMoved = (steps: readonly StepFact[]): boolean => attempted(steps, 'place-new');

/**
 * True once anything that changes what runs has started. On a target that restores, a snapshot that was ATTEMPTED
 * counts too: such a snapshot stops the target to copy it cold, so stopping the deploy there must bring the old
 * version back up (a rollback), never leave it stopped (an abort). Attempted, not only done: a snapshot whose command
 * stopped the target but whose copy the runner then judged incomplete left it stopped (measured on a
 * proof site, 2026-11-24); rolling back to the recorded images is harmless when nothing was stopped.
 */
export function changedFacts(steps: readonly StepFact[], canRestore: boolean): boolean {
  return steps.some(
    (s) =>
      s.phase === 'deploy' &&
      s.attempts > 0 &&
      (s.name === 'place-new' ||
        s.name === 'restart' ||
        s.name.startsWith('post:') ||
        s.name === 'health-gate' ||
        (s.name === 'snapshot' && canRestore)),
  );
}

/**
 * How a rollback the runner starts by itself goes. Never `start` or `nothing`: the runner's own rollback moves the
 * images back to the ids it recorded before the deploy, so it is right whether or not they moved.
 */
export function restoreRuleOf(f: RuleFacts): 'restore' | 'image' | 'ask' {
  if (!f.canRestore || f.snapshotPath === null) return 'image';
  if (f.deployedAt !== null) return 'ask';
  return newVersionStarted(f.steps) ? 'restore' : 'image';
}

/**
 * What a tool outside the runner may do for this job (the watchdog's forced command). It has no recorded image ids,
 * only `:rollback`, so it must tell apart a job whose images never moved (`start`, or `nothing`).
 */
export function rollbackRuleOf(f: RuleFacts): RollbackRule {
  if (!changedFacts(f.steps, f.canRestore)) return 'nothing';
  const rule = restoreRuleOf(f);
  if (rule === 'ask') return 'ask';
  return imagesMoved(f.steps) ? rule : 'start';
}

/**
 * When the first step that changes what runs started, or null while none has (the watchdog's deadline counts from
 * here, never from the job's creation: a long build pre-gate changes nothing and must not run the deadline out).
 * A cold snapshot on a target that restores counts from its start: it stops the target.
 */
export function changedAtOf(
  steps: readonly (StepFact & { readonly startedAt: string | null })[],
  canRestore: boolean,
): string | null {
  let first: string | null = null;
  for (const s of steps) {
    if (s.phase !== 'deploy' || s.attempts === 0 || s.startedAt === null) continue;
    const changing =
      s.name === 'place-new' ||
      s.name === 'restart' ||
      s.name.startsWith('post:') ||
      s.name === 'health-gate' ||
      (s.name === 'snapshot' && canRestore);
    if (changing && (first === null || s.startedAt < first)) first = s.startedAt;
  }
  return first;
}
