/**
 * The check budget reaches the checks through their existing ports (A2b.16), by decorating them; no check's own
 * code changes:
 *
 *  - `budgetedReviewer` wraps a `ReviewerPort`. When the plan skips the reviewer for a task, an action is NOT allowed
 *    without it: it escalates to the person, exactly as `ask` mode would. Skipping the reviewer can only ask a person
 *    more, never allow more. An action that is itself risky (a push, a deploy) is always reviewed.
 *  - `budgetedDefinition` wraps the verifier's `definition` loader: with `verifierDepth` skipped only the REQUIRED
 *    checks of the definition run; with `mutation` planned and the definition not asking for it, mutation testing is
 *    added. What the definition requires is never removed.
 *  - `budgetedCheck` is the general gate for a check that is one call (the supervisor's judgment, the plan critic, a
 *    ladder review, research): it runs the check or answers the skip value, and records the outcome either way.
 *
 * Every gate FAILS OPEN TO THE CHECK: a plan that cannot be read runs the check.
 */
import type { DoneDefinition } from '../contract/done.ts';
import type { ReviewerPort, ReviewRequest } from '../ports.ts';
import type { CheckKind } from './kinds.ts';
import type { CheckPlan } from './planner.ts';

/** Whether a check runs for this call; null when the host has no plan (the check runs). */
export type PlanLookup<Q> = (query: Q, signal: AbortSignal) => Promise<CheckPlan | null>;

/** Where outcomes go, for spend-per-run and the switch-off suggestions. */
export interface CheckOutcomeSink {
  record(outcome: {
    readonly kind: CheckKind;
    readonly projectId: string;
    readonly sessionId: string | null;
    readonly taskId: string | null;
    readonly caught: boolean;
    readonly required: boolean;
  }): Promise<void>;
}

function decide(plan: CheckPlan | null, kind: CheckKind): { run: boolean; required: boolean } {
  if (plan === null) return { run: true, required: false };
  const check = plan.checks.find((candidate) => candidate.kind === kind);
  return check === undefined ? { run: true, required: false } : { run: check.run, required: check.required };
}

async function lookup<Q>(find: PlanLookup<Q>, query: Q, signal: AbortSignal): Promise<CheckPlan | null> {
  try {
    return await find(query, signal);
  } catch {
    return null;
  }
}

const PUSH = /\bgit\s+push\b|^push\b/i;
const DEPLOY = /\bdeploy/i;

/** An action that is risky by its own shape, whatever the plan said about its task. */
export function riskyActionOf(request: ReviewRequest): 'push' | 'deploy' | null {
  const { tool, target, effect } = request.action;
  if ((effect === 'vcs' || effect === 'execute') && (PUSH.test(target) || /push/i.test(tool))) return 'push';
  if (DEPLOY.test(tool) || (effect === 'execute' && DEPLOY.test(target))) return 'deploy';
  return null;
}

export const REVIEWER_SKIPPED_REASON = 'the check budget skips the reviewer for this task, so a person decides';

export function budgetedReviewer(
  inner: ReviewerPort,
  plans: PlanLookup<ReviewRequest>,
  sink: CheckOutcomeSink | null = null,
): ReviewerPort {
  return {
    async review(request, signal) {
      const plan = await lookup(plans, request, signal);
      const planned = decide(plan, 'reviewer');
      const risky = riskyActionOf(request) !== null;
      const projectId = request.session.projectId;
      if (!planned.run && !risky) return { verdict: 'escalate', reason: REVIEWER_SKIPPED_REASON };
      const verdict = await inner.review(request, signal);
      await sink
        ?.record({
          kind: 'reviewer',
          projectId,
          sessionId: request.session.id,
          taskId: plan?.taskId ?? null,
          caught: verdict.verdict === 'escalate',
          required: planned.required || risky,
        })
        .catch(() => undefined);
      return verdict;
    },
  };
}

/** The verifier's definition with the plan applied: never fewer required checks, mutation added when planned. */
export function applyPlanToDefinition(definition: DoneDefinition, plan: CheckPlan | null): DoneDefinition {
  if (plan === null) return definition;
  const depth = decide(plan, 'verifierDepth');
  const mutation = decide(plan, 'mutation');
  const checks = depth.run
    ? definition.checks
    : definition.checks.filter((check) => definition.required.includes(check.id));
  return {
    ...definition,
    checks,
    mutation:
      definition.mutation.enabled || !mutation.run ? definition.mutation : { ...definition.mutation, enabled: true },
  };
}

export function budgetedDefinition(
  load: (projectId: string, signal: AbortSignal) => Promise<DoneDefinition | null>,
  plans: PlanLookup<string>,
): (projectId: string, signal: AbortSignal) => Promise<DoneDefinition | null> {
  return async (projectId, signal) => {
    const definition = await load(projectId, signal);
    if (definition === null) return null;
    return applyPlanToDefinition(definition, await lookup(plans, projectId, signal));
  };
}

export interface BudgetedCheckCall<T> {
  readonly kind: CheckKind;
  readonly projectId: string;
  readonly sessionId: string | null;
  readonly plan: CheckPlan | null;
  readonly run: () => Promise<T>;
  /** What the caller gets when the check is skipped (a judgment of "on track, not checked", no critique…). */
  readonly skipped: () => T;
  /** Whether the result caught something (it is recorded). */
  readonly caught: (result: T) => boolean;
}

export async function budgetedCheck<T>(
  call: BudgetedCheckCall<T>,
  sink: CheckOutcomeSink | null,
): Promise<{
  readonly ran: boolean;
  readonly result: T;
}> {
  const planned = decide(call.plan, call.kind);
  if (!planned.run) return { ran: false, result: call.skipped() };
  const result = await call.run();
  await sink
    ?.record({
      kind: call.kind,
      projectId: call.projectId,
      sessionId: call.sessionId,
      taskId: call.plan?.taskId ?? null,
      caught: call.caught(result),
      required: planned.required,
    })
    .catch(() => undefined);
  return { ran: true, result };
}
