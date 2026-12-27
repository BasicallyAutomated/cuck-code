/**
 * The end of a task (A2.29): when a turn that changed something ends, the runtime itself emits the `known_unknowns`
 * part, so "done" never depends on the model remembering to call `finish_task` (when it did, its part stands and
 * this one is not repeated). The verifier's report is the host's (tests, checks) with the project's invariants run
 * over the files the task changed, as checks of their own; no verifier and no invariants is itself stated.
 */
import { fileViolations } from '../invariants/gate.ts';
import { openPlanFor, type Harness } from '../planning/harness.ts';
import { planToReport } from '../planning/record.ts';
import type { RuntimePorts } from '../ports.ts';
import type { AgentSession, Part, Step } from '../types.ts';
import { hostExtensionOf } from '../tools/agents/extension.ts';
import { TESTS } from '../tools/tests/index.ts';
import { emitKnownUnknowns, verificationOf, type KnownUnknownsPartShape, type VerifierReport } from './index.ts';
import { takeJudged } from './judged.ts';
import { testJobVerifier } from './tests-verifier.ts';

export const FINISH_TASK = 'finish_task';

/** A task is a turn in which a change ran (a successful non-read step outside the plan's own bookkeeping). */
export function changedSomething(steps: readonly Step[], readOnlyOf: (tool: string) => boolean): boolean {
  return steps.some(
    (step) =>
      step.kind === 'tool' && step.outcome.ok && !readOnlyOf(step.call.name) && !PLAN_BOOKKEEPING.has(step.call.name),
  );
}

const PLAN_BOOKKEEPING = new Set(['submit_plan', 'record_deviation', 'update_plan_step', 'close_plan', FINISH_TASK]);

/**
 * Tools that only report the task's state (a step done, a deviation, the task finished): they change no file and run
 * nothing, so no mode asks the person before them (overnight 2026-11-19: a hand-off session in Ask first stopped on a
 * permission card for `finish_task` before it could report done). Plan mode still refuses them.
 */
export const REPORTING_TOOLS: ReadonlySet<string> = new Set(['record_deviation', 'update_plan_step', FINISH_TASK]);

export function finishCalled(steps: readonly Step[]): boolean {
  return steps.some((step) => step.kind === 'tool' && step.call.name === FINISH_TASK && step.outcome.ok);
}

/** The host's report with the invariants over the changed files added as checks; null when neither ran. */
export async function verifierReport(input: {
  readonly ports: RuntimePorts;
  /** The turn's steps: which test jobs it started (the default verifier when the host attached `TESTS`). */
  readonly steps?: readonly Step[];
  readonly harness: Harness;
  readonly session: AgentSession;
  readonly changedPaths: readonly string[];
  readonly signal: AbortSignal;
}): Promise<VerifierReport | null> {
  const { harness } = input;
  const tests = hostExtensionOf(input.ports, TESTS);
  const host =
    harness.verifier !== null
      ? await harness.verifier(input).catch(() => null)
      : tests !== null && input.steps !== undefined
        ? await testJobVerifier(tests, {
            sessionId: input.session.id,
            steps: input.steps,
            changedPaths: input.changedPaths,
          }).catch(() => null)
        : null;
  const invariants = (await harness.invariants(input.session.projectId, input.signal)).filter(
    (invariant) => invariant.status === 'accepted',
  );
  if (invariants.length === 0 || input.changedPaths.length === 0) return host;
  const violations = await fileViolations(input.ports.toolHost, invariants, input.changedPaths, input.signal);
  const checks = invariants.map((invariant) => {
    const found = violations.filter((violation) => violation.invariantId === invariant.id);
    return {
      name: `invariant "${invariant.title}"${found.length === 0 ? '' : `: ${found[0]?.message ?? ''}`}`,
      ok: found.length === 0,
    };
  });
  return {
    checksRun: [...(host?.checksRun ?? []), ...checks],
    checksSkipped: host?.checksSkipped ?? [
      { name: 'tests', reason: 'no test verifier is configured for this project' },
    ],
    changedPaths: host?.changedPaths ?? input.changedPaths,
    coveredPaths: host?.coveredPaths ?? [],
  };
}

/** Builds and emits the part for a finished task. */
export async function endOfTask(input: {
  readonly ports: RuntimePorts;
  readonly steps?: readonly Step[];
  readonly harness: Harness;
  readonly session: AgentSession;
  readonly changedPaths: readonly string[];
  readonly emit: (part: Part) => void;
  readonly signal: AbortSignal;
}): Promise<KnownUnknownsPartShape> {
  const plan =
    (await openPlanFor(input.harness.planStore, input.ports, input.session)) ??
    planToReport(await input.harness.planStore.latest(input.session.id));
  // The done gate's report when it just passed this very change (./judged.ts): one verification per turn end.
  const verifier = takeJudged(input.steps, input.changedPaths) ?? (await verifierReport(input));
  // No `finish_task` named where the result runs, so only a passing test verifies a task that ends by itself.
  return emitKnownUnknowns(input.emit, {
    id: `known_unknowns:${input.ports.newId()}`,
    plan,
    verifier,
    verification: verificationOf({ verifier }),
  });
}
