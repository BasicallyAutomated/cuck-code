/**
 * What a session host wires to put its checks on the budget (A2b.16). Each piece runs in the session owner's tenant
 * transaction:
 *
 *   plan(input)            plans a task (before its work, again when its files are known); the crew card reads it
 *   reviewer(inner)        the session's `ReviewerPort`, decorated: a skipped reviewer asks the person, never allows
 *   definition(load)       the verifier's definition loader, decorated: required checks kept, mutation added if planned
 *   check(call)            any one-call check (the supervisor's judgment, the plan critic, research, a ladder review)
 *   sink                   where the decorated ports record what each check caught
 *
 * The supervisor (server/features/supervisor), the sessions host and the workflows runner are other lanes' code: they
 * reach this through these functions, and the lines that call it are theirs (docs/architecture/check-budget.md).
 */
import {
  budgetedCheck,
  budgetedDefinition,
  budgetedReviewer,
  type BudgetedCheckCall,
  type CheckOutcomeSink,
  type CheckPlan,
  type planChecks,
} from '@cuckcode/agent-runtime/checks';
import type { DoneDefinition, ReviewerPort } from '@cuckcode/agent-runtime';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { planOf, planTask, recordRun, type PlanTaskInput } from './plans.ts';
import { SpendLimitDowngradeError } from '../accounts/billing.ts';

export interface CheckBudgetOwner {
  readonly userId: string;
  readonly orgId: string;
}

export interface CheckBudgetHost {
  plan(input: Omit<PlanTaskInput, 'orgId'>): Promise<CheckPlan>;
  planFor(sessionId: string, taskId: string | null): Promise<CheckPlan | null>;
  readonly sink: CheckOutcomeSink;
  reviewer(inner: ReviewerPort): ReviewerPort;
  definition(
    load: (projectId: string, signal: AbortSignal) => Promise<DoneDefinition | null>,
    sessionId: string,
    taskId: string | null,
  ): (projectId: string, signal: AbortSignal) => Promise<DoneDefinition | null>;
  check<T>(call: Omit<BudgetedCheckCall<T>, 'plan'> & { readonly taskId: string | null }): Promise<{
    readonly ran: boolean;
    readonly result: T;
  }>;
}

export interface CheckBudgetHostOptions {
  /** The planner; verify-check-budget plants its mutants here. */
  readonly planner?: typeof planChecks;
}

export function checkBudgetHost(
  services: AppServices,
  owner: CheckBudgetOwner,
  options: CheckBudgetHostOptions = {},
): CheckBudgetHost {
  const scope = { userId: owner.userId, orgId: owner.orgId };
  const planFor = (sessionId: string, taskId: string | null): Promise<CheckPlan | null> =>
    withTenant(services.db, scope, (db) => planOf(db, owner.orgId, sessionId, taskId));
  const sink: CheckOutcomeSink = {
    record: (outcome) =>
      withTenant(services.db, scope, (db) => recordRun(db, { ...outcome, orgId: owner.orgId }, services.now())),
  };
  return {
    plan: (input) =>
      withTenant(services.db, scope, (db) =>
        planTask(db, { ...input, orgId: owner.orgId }, services.now(), options.planner),
      ),
    planFor,
    sink,
    reviewer: (inner) => budgetedReviewer(inner, (request) => planFor(request.session.id, null), sink),
    definition: (load, sessionId, taskId) => budgetedDefinition(load, () => planFor(sessionId, taskId)),
    check: async (call) => {
      const plan = call.sessionId === null ? null : await planFor(call.sessionId, call.taskId);
      try {
        return await budgetedCheck({ ...call, plan }, sink);
      } catch (error) {
        // A spend limit on the check's system that downgrades (server/features/spend-limits): nothing was sent, and
        // the check answers its skip value, as when its switch is off (never "passed").
        if (error instanceof SpendLimitDowngradeError) return { ran: false, result: call.skipped() };
        throw error;
      }
    },
  };
}
