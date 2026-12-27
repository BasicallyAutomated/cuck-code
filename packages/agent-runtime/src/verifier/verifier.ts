/**
 * The definition-of-done verifier (A2b.3, A2b.4; DESIGN § Long-horizon › Additions 3, § The supervisor): "the agent
 * may not call a task done until a separate verifier has run those checks and agrees".
 *
 *  - `verify` reads the project's definition AGAIN at every call, so a person's change mid-task is applied at the
 *    next check (the report names the version it ran under);
 *  - every check runs (a required one failing does not hide the others), then mutation testing when the definition
 *    asks for it and the task added tests;
 *  - it agrees only when every required check passed and mutation testing has nothing against the task;
 *  - `closeTask` is the gate: a task that does not pass is RETURNED to the agent with the report, never closed;
 *  - a required command check that is red is run again on the tree as it was BEFORE the task's change, when the host
 *    can build it (`DoneCommandPort.runBefore`): red there too, with nothing new failing, it is a red the change did
 *    not make (`skipped`: "already red before this change"), which the task cannot fix and is never told to;
 *  - every reason is sorted as it is found (`red`: a check that ran and failed, mutation testing's verdict; `unrun`:
 *    what could not run, a red that was already there, a required check missing), so a gate never reads the text.
 *
 * The report is A2.29's `VerifierReport` too (`checksRun`, `checksSkipped`, coverage), so a host passes
 * `harnessVerifier(...)` as the harness's verifier and the known unknowns list what the definition did not prove.
 */
import type { DoneCheckResult, DoneDefinition, VerifierReportWithDone } from '../contract/done.ts';
import type { HookInput, HookVerdict } from '../contract/hooks.ts';
import type { VerifierRequest } from '../planning/harness.ts';
import { commandRequestOf, outcomeOf, runDoneCheckDetailed } from './checks.ts';
import { runMutation, type MutationOutcome } from './mutation.ts';
import type { DoneTask, DoneVerifierDeps } from './types.ts';

/** What one verification found: the report, and why it does not agree (empty when it does). */
export interface DoneVerdict {
  readonly report: VerifierReportWithDone;
  readonly reasons: readonly string[];
  /**
   * `reasons`, sorted: what the task can fix (a required check that RAN and failed; mutation testing's verdict on its
   * new tests), and what it cannot (a required check that errored, was skipped or is missing; a red that was already
   * there before the change). Absent on a verifier that does not sort them (a gate then sorts `reasons` itself).
   */
  readonly red?: readonly string[];
  readonly unrun?: readonly string[];
}

/** The detail of a red that was already there before the task's change. */
export const ALREADY_RED = 'already red before this change';

/**
 * A red required check, judged against the tree before the change (`runBefore`): `preexisting` when it is red there
 * too and nothing new fails (the failures both runs could name, compared; none named: red before is enough).
 */
async function againstBefore(
  check: DoneDefinition['checks'][number],
  result: DoneCheckResult,
  failures: readonly string[] | null,
  task: DoneTask,
  deps: DoneVerifierDeps,
  signal: AbortSignal,
): Promise<DoneCheckResult> {
  const commands = deps.commands;
  const request = commandRequestOf(check, task, signal);
  if (commands.runBefore === undefined || request === null) return result;
  const before = await commands.runBefore(request).catch(() => null);
  if (before === null || outcomeOf(before.status) !== 'failed') return result;
  const was = new Set(before.failures ?? []);
  const now = failures ?? [];
  const added = was.size === 0 || now.length === 0 ? [] : now.filter((line) => !was.has(line));
  if (added.length > 0) {
    const shown = added.slice(0, 3).join('; ');
    return { ...result, detail: `${result.detail ?? 'failed'} (new since before the change: ${shown})` };
  }
  return {
    ...result,
    outcome: 'skipped',
    detail: `${ALREADY_RED}${result.detail === null ? '' : `: ${result.detail}`}`,
  };
}

export interface DoneVerifier {
  verify(task: DoneTask, signal: AbortSignal): Promise<DoneVerdict>;
}

export interface DoneVerifierOptions {
  /** A project with no definition of done does not agree (default: it agrees, and the report says none exists). */
  readonly requireDefinition?: boolean;
}

/** Mutation testing's verdicts the task can fix: a new test that catches no planted bug, or fails as it is. */
export const MUTATION_RED = /proves? nothing|fail on the unmutated code/;

const checkName = (result: DoneCheckResult): string => `done ${result.kind} "${result.checkId}"`;

function reportOf(
  definition: DoneDefinition | null,
  task: DoneTask,
  results: readonly DoneCheckResult[],
  mutation: MutationOutcome | null,
  reasons: readonly string[],
): VerifierReportWithDone {
  const testsPassed = results.some((result) => result.kind === 'tests' && result.outcome === 'passed');
  return {
    checksRun: results
      .filter((result) => result.outcome === 'passed' || result.outcome === 'failed')
      .map((result) => ({
        name: `${checkName(result)}${result.detail === null ? '' : `: ${result.detail}`}`,
        ok: result.outcome === 'passed',
      })),
    checksSkipped: [
      ...(definition === null ? [{ name: 'definition of done', reason: 'the project has none' }] : []),
      ...results
        .filter((result) => result.outcome === 'skipped' || result.outcome === 'error')
        .map((result) => ({ name: checkName(result), reason: result.detail ?? result.outcome })),
      ...(mutation?.report.skipped == null
        ? []
        : [{ name: 'mutation testing', reason: mutation.report.skipped.reason }]),
    ],
    changedPaths: task.changedPaths,
    coveredPaths: testsPassed ? task.changedPaths : [],
    definitionVersion: definition?.version ?? null,
    results,
    mutation: mutation?.report ?? null,
    agrees: reasons.length === 0,
  };
}

export function createDoneVerifier(deps: DoneVerifierDeps, options: DoneVerifierOptions = {}): DoneVerifier {
  return {
    async verify(task, signal) {
      const definition = await deps.definition(task.projectId, signal);
      if (definition === null) {
        const reasons = options.requireDefinition === true ? ['the project has no definition of done'] : [];
        return { report: reportOf(null, task, [], null, reasons), reasons, red: [], unrun: reasons };
      }
      const results: DoneCheckResult[] = [];
      for (const check of definition.checks) {
        const { result, failures } = await runDoneCheckDetailed(check, task, deps, signal);
        results.push(
          result.outcome === 'failed' && definition.required.includes(check.id)
            ? await againstBefore(check, result, failures, task, deps, signal)
            : result,
        );
      }
      const red: string[] = [];
      const unrun: string[] = [];
      for (const id of definition.required) {
        const result = results.find((candidate) => candidate.checkId === id);
        if (result === undefined) unrun.push(`required check "${id}" is not in the definition`);
        else if (result.outcome !== 'passed') {
          const reason = `${checkName(result)} ${result.outcome}${result.detail === null ? '' : `: ${result.detail}`}`;
          (result.outcome === 'failed' ? red : unrun).push(reason);
        }
      }
      let mutation: MutationOutcome | null = null;
      if (definition.mutation.enabled) {
        try {
          mutation = await runMutation(task, definition.mutation, deps, signal);
        } catch (error) {
          const reason = `mutation testing failed: ${error instanceof Error ? error.message : 'unknown error'}`;
          mutation = {
            report: { planted: 0, caught: 0, surviving: [], provesNothing: [], skipped: { reason } },
            blocking: reason,
          };
        }
        if (mutation.blocking !== null) (MUTATION_RED.test(mutation.blocking) ? red : unrun).push(mutation.blocking);
      }
      const reasons = [...red, ...unrun];
      return { report: reportOf(definition, task, results, mutation, reasons), reasons, red, unrun };
    },
  };
}

/** The gate's answer for a task: closed, or returned to the agent with the report and why. */
export type CloseOutcome =
  | { readonly state: 'done'; readonly verdict: DoneVerdict }
  | { readonly state: 'returned'; readonly verdict: DoneVerdict; readonly message: string };

/** What the agent is told when its task comes back. */
export function returnMessage(verdict: DoneVerdict): string {
  const lines = verdict.reasons.map((reason) => `- ${reason}`);
  const version = verdict.report.definitionVersion;
  return [
    `Not done: the verifier does not agree${version === null ? '' : ` (definition of done v${String(version)})`}.`,
    ...lines,
    'Fix these and ask again; the task stays open until every required check passes.',
  ].join('\n');
}

/** A task is done only when the verifier agrees; otherwise it goes back with the report. */
export async function closeTask(verifier: DoneVerifier, task: DoneTask, signal: AbortSignal): Promise<CloseOutcome> {
  const verdict = await verifier.verify(task, signal);
  return verdict.report.agrees
    ? { state: 'done', verdict }
    : { state: 'returned', verdict, message: returnMessage(verdict) };
}

/** The verifier as the harness's verifier (A2.29): the known unknowns then list what the definition did not prove. */
export function harnessVerifier(
  verifier: DoneVerifier,
  taskOf: (request: VerifierRequest) => Promise<DoneTask | null>,
): (request: VerifierRequest) => Promise<VerifierReportWithDone | null> {
  return async (request) => {
    const task = await taskOf(request);
    return task === null ? null : (await verifier.verify(task, request.signal)).report;
  };
}

/**
 * The verifier at the `Stop` hook (A5.2's contract): when the agent wants to end a turn in which it changed
 * something, a task that does not pass is kept going with the report as its next input.
 */
export async function doneStopVerdict(
  verifier: DoneVerifier,
  input: Extract<HookInput, { event: 'Stop' }>,
  taskOf: (input: Extract<HookInput, { event: 'Stop' }>) => Promise<DoneTask | null>,
  signal: AbortSignal,
): Promise<HookVerdict> {
  const task = await taskOf(input);
  if (task === null) return { decision: 'continue', reason: null, context: null };
  const outcome = await closeTask(verifier, task, signal);
  return outcome.state === 'done'
    ? { decision: 'continue', reason: null, context: null }
    : { decision: 'block', reason: outcome.message, context: null };
}
