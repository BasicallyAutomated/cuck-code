/**
 * Running a definition of done's checks (A2b.3): tests, a build, a preview, a custom command and the invariants
 * registry; and the registry of round two's quality checks (`QUALITY_CHECKS`: review, repro, duplication, diff-size). Every check answers a `DoneCheckResult`; a check that could not run says so (`skipped` with why, or
 * `error`), never `passed`. Commands go through the host's `DoneCommandPort` (a server: its test-job service, on a
 * snapshot of the task's tree); invariants are the registry's own rules (../invariants) over the changed files.
 */
import type { DoneCheck, DoneCheckOutcome, DoneCheckResult } from '../contract/done.ts';
import { checkContent } from '../invariants/index.ts';
import type { DoneCommandOutcome, DoneCommandRequest, DoneTask, DoneVerifierDeps } from './types.ts';
import type { QualityCheckKind } from '../checks/kinds.ts';
import type {
  QualityCheck,
  QualityCheckAnswer,
  QualityCheckInput,
  QualityCheckResult,
} from '../checks/quality-check.ts';
import { diffSizeCheck } from '../checks/kind-diff-size.ts';
import { duplicationCheck } from '../checks/kind-duplication.ts';
import { reproCheck } from '../checks/kind-repro.ts';
import { reviewCheck } from '../checks/kind-review.ts';

export const outcomeOf = (status: DoneCommandOutcome['status']): DoneCheckOutcome =>
  status === 'passed' ? 'passed' : status === 'failed' ? 'failed' : status === 'cancelled' ? 'skipped' : 'error';

async function runInvariants(
  check: Extract<DoneCheck, { kind: 'invariants' }>,
  task: DoneTask,
  deps: Pick<DoneVerifierDeps, 'invariants' | 'workspace'>,
  signal: AbortSignal,
): Promise<{ outcome: DoneCheckOutcome; detail: string | null }> {
  const all = (await deps.invariants(task.projectId, signal)).filter((invariant) => invariant.status === 'accepted');
  const wanted = check.invariantIds.length === 0 ? all : all.filter((i) => check.invariantIds.includes(i.id));
  const missing = check.invariantIds.filter((id) => !all.some((invariant) => invariant.id === id));
  if (missing.length > 0) return { outcome: 'error', detail: `no accepted invariant ${missing.join(', ')}` };
  if (wanted.length === 0) return { outcome: 'skipped', detail: 'the project has no accepted invariants' };
  if (deps.workspace === null) return { outcome: 'skipped', detail: 'no workspace to read the changed files from' };
  const found: string[] = [];
  for (const path of task.changedPaths) {
    const content = await deps.workspace.read(path, signal);
    if (content === null) continue;
    const errors = checkContent(wanted, path, content).filter((violation) => violation.severity === 'error');
    found.push(...errors.map((violation) => violation.message));
  }
  return found.length === 0
    ? { outcome: 'passed', detail: null }
    : { outcome: 'failed', detail: found.slice(0, 5).join('; ') };
}

/** The command run a tests, build or command check asks for; null for the other kinds. */
export function commandRequestOf(check: DoneCheck, task: DoneTask, signal: AbortSignal): DoneCommandRequest | null {
  if (check.kind !== 'tests' && check.kind !== 'build' && check.kind !== 'command') return null;
  return {
    task,
    command: check.command,
    files: check.kind === 'tests' && check.filter !== null ? [check.filter] : null,
    expectExit: check.kind === 'command' ? check.expectExit : 0,
    label: check.kind === 'command' ? check.label : `${check.kind} ${check.id}`,
    timeoutMs: null,
    signal,
  };
}

/** A check's result, and what failed in its command run when the host could name it (./types.ts › failures). */
export interface DetailedCheckResult {
  readonly result: DoneCheckResult;
  readonly failures: readonly string[] | null;
}

export async function runDoneCheck(
  check: DoneCheck,
  task: DoneTask,
  deps: Pick<DoneVerifierDeps, 'commands' | 'invariants' | 'preview' | 'workspace' | 'now'>,
  signal: AbortSignal,
): Promise<DoneCheckResult> {
  return (await runDoneCheckDetailed(check, task, deps, signal)).result;
}

export async function runDoneCheckDetailed(
  check: DoneCheck,
  task: DoneTask,
  deps: Pick<DoneVerifierDeps, 'commands' | 'invariants' | 'preview' | 'workspace' | 'now'>,
  signal: AbortSignal,
): Promise<DetailedCheckResult> {
  let failures: readonly string[] | null = null;
  const result = await runOne(check, task, deps, signal, (outcome) => {
    failures = outcome.failures ?? null;
  });
  return { result, failures };
}

async function runOne(
  check: DoneCheck,
  task: DoneTask,
  deps: Pick<DoneVerifierDeps, 'commands' | 'invariants' | 'preview' | 'workspace' | 'now'>,
  signal: AbortSignal,
  seen: (outcome: DoneCommandOutcome) => void,
): Promise<DoneCheckResult> {
  const started = deps.now();
  const done = (outcome: DoneCheckOutcome, detail: string | null): DoneCheckResult => ({
    checkId: check.id,
    kind: check.kind,
    outcome,
    detail,
    durationMs: Math.max(0, deps.now() - started),
  });
  try {
    switch (check.kind) {
      case 'tests':
      case 'build':
      case 'command': {
        const request = commandRequestOf(check, task, signal);
        if (request === null) return done('error', 'the check could not run');
        const outcome = await deps.commands.run(request);
        seen(outcome);
        return done(outcomeOf(outcome.status), outcome.detail);
      }
      case 'preview': {
        if (deps.preview === null) return done('skipped', 'the project has no preview to ask');
        const answer = await deps.preview.probe(task, check.path, signal);
        if (answer === null) return done('skipped', 'no preview is running for this task');
        if (answer.status !== check.expectStatus) {
          return done('failed', `${check.path} answered ${String(answer.status)}, not ${String(check.expectStatus)}`);
        }
        if (check.screenshot && !answer.screenshot) return done('failed', `no screenshot of ${check.path} was taken`);
        return done('passed', null);
      }
      case 'invariants': {
        const { outcome, detail } = await runInvariants(check, task, deps, signal);
        return done(outcome, detail);
      }
    }
  } catch (error) {
    return done('error', error instanceof Error ? error.message : 'the check could not run');
  }
}

// ── round two's quality checks (A5.42) ────────────────────────────────────────────────────────────────────────────

/** The registry: one check per quality kind (../checks/kinds.ts), each its lane's file. */
export const QUALITY_CHECKS: Readonly<Record<QualityCheckKind, QualityCheck>> = {
  review: reviewCheck,
  repro: reproCheck,
  duplication: duplicationCheck,
  'diff-size': diffSizeCheck,
};

/** Runs one quality check; a check that throws answers `error`, never `passed`. */
export async function runQualityCheck(
  kind: QualityCheckKind,
  input: QualityCheckInput,
  now: () => number,
): Promise<QualityCheckResult> {
  const started = now();
  const answer = await QUALITY_CHECKS[kind].run(input).catch((error: unknown): QualityCheckAnswer => ({
    outcome: 'error',
    detail: error instanceof Error ? error.message : 'the check could not run',
    findings: [],
  }));
  return { kind, ...answer, durationMs: Math.max(0, now() - started) };
}
