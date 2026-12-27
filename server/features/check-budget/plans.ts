/**
 * Plans and runs (A2b.16): the planner's plan for a task is recorded (the crew card reads it back with its reasons),
 * and every check that ran records whether it caught something (the switch-off suggestions count those).
 *
 *   planTask      resolve the task's levels, plan its checks (packages/agent-runtime/src/checks › planChecks), keep it
 *   planOf        the plan a check port asks for: the task's, else the session's latest; null when there is none
 *   recordRun     one check run (the `CheckOutcomeSink` the decorated ports write to)
 *   listPlans     a session's plans, newest first, for the crew card
 */
import {
  planChecks,
  planSummary,
  type CheckKind,
  type CheckPlan,
  type RiskReason,
  type TaskSignals,
} from '@cuckcode/agent-runtime/checks';
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { CheckPlanView } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { resolvedFor } from './levels.ts';
import { checkBudgetDb, type PlanRow } from './repo.ts';

export interface PlanTaskInput {
  readonly orgId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly subagentId: string | null;
  readonly taskId: string;
  /** The workflow the task runs in, whose level (if any) is the most specific. */
  readonly workflowId: string | null;
  readonly signals: TaskSignals;
  /** A Fast classifier's rating, which can only raise the risk. */
  readonly classified: RiskReason | null;
}

/** `planner` is injectable so verify-check-budget can plant a mutant in it. */
export async function planTask(
  db: Kysely<CoreTables>,
  input: PlanTaskInput,
  now: Date,
  planner: typeof planChecks = planChecks,
): Promise<CheckPlan> {
  const budget = await resolvedFor(db, {
    orgId: input.orgId,
    projectId: input.projectId,
    sessionId: input.sessionId,
    workflowId: input.workflowId,
  });
  const plan = planner(input.taskId, budget, input.signals, input.classified);
  const values = {
    project_id: input.projectId,
    subagent_id: input.subagentId,
    plan: JSON.stringify(plan),
    summary: planSummary(plan),
    created_at: now,
  };
  await checkBudgetDb(db)
    .insertInto('check_budget_plans')
    .values({ org_id: input.orgId, session_id: input.sessionId, task_id: input.taskId, ...values })
    .onConflict((conflict) => conflict.columns(['org_id', 'session_id', 'task_id']).doUpdateSet(values))
    .execute();
  return plan;
}

const planFrom = (row: PlanRow): CheckPlan => row.plan as CheckPlan;

export async function planOf(
  db: Kysely<CoreTables>,
  orgId: string,
  sessionId: string,
  taskId: string | null,
): Promise<CheckPlan | null> {
  let query = checkBudgetDb(db)
    .selectFrom('check_budget_plans')
    .selectAll()
    .where('org_id', '=', orgId)
    .where('session_id', '=', sessionId);
  if (taskId !== null) query = query.where('task_id', '=', taskId);
  const row = await query.orderBy('created_at', 'desc').limit(1).executeTakeFirst();
  return row === undefined ? null : planFrom(row);
}

export interface RunRecord {
  readonly orgId: string;
  readonly projectId: string;
  readonly kind: CheckKind;
  readonly sessionId: string | null;
  readonly taskId: string | null;
  readonly caught: boolean;
  readonly required: boolean;
}

export async function recordRun(db: Kysely<CoreTables>, run: RunRecord, now: Date): Promise<void> {
  await checkBudgetDb(db)
    .insertInto('check_budget_runs')
    .values({
      id: randomUUID(),
      org_id: run.orgId,
      project_id: run.projectId,
      kind: run.kind,
      session_id: run.sessionId,
      task_id: run.taskId,
      caught: run.caught,
      required: run.required,
      at: now,
    })
    .execute();
}

export function planView(row: PlanRow): CheckPlanView {
  const plan = planFrom(row);
  return {
    sessionId: row.session_id,
    subagentId: row.subagent_id,
    taskId: row.task_id,
    preset: plan.preset,
    risk: plan.risk.level,
    reasons: plan.risk.reasons.map((reason) => ({ code: reason.code, detail: reason.detail, level: reason.level })),
    checks: plan.checks.map((check) => ({
      kind: check.kind,
      run: check.run,
      required: check.required,
      cause: check.cause,
      requiredBy: check.requiredBy,
    })),
    summary: row.summary,
    createdAt: row.created_at.toISOString(),
  };
}

export async function listPlans(
  db: Kysely<CoreTables>,
  orgId: string,
  projectId: string,
  sessionId: string,
): Promise<CheckPlanView[]> {
  const rows = await checkBudgetDb(db)
    .selectFrom('check_budget_plans')
    .selectAll()
    .where('org_id', '=', orgId)
    .where('project_id', '=', projectId)
    .where('session_id', '=', sessionId)
    .orderBy('created_at', 'desc')
    .limit(100)
    .execute();
  return rows.map(planView);
}
