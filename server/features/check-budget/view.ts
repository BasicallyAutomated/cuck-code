/**
 * The check budget's page (A2b.16): the resolved switches, each level, spend per check kind (from the ledger's own
 * rows, the project's only) and the switch-off suggestions. Reading it never changes a switch: a suggestion waits for
 * a person's accept (`decideSuggestion`), which is the only path that switches a check off on a suggestion's word.
 *
 * The pure pieces are injectable (`ViewDeps`) so verify-check-budget can plant a mutant in each.
 */
import {
  CHECK_FEATURE_KEYS,
  CHECK_KINDS,
  acceptSuggestion,
  resolveCheckBudget,
  spendByKind,
  suggestOff,
  type CheckKind,
  type CheckRunOutcome,
  type SpendRow,
} from '@cuckcode/agent-runtime/checks';
import type { Kysely } from 'kysely';
import type { CheckBudgetView } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound } from '../../core/errors.ts';
import { levelView, loadLevels, switchViews, writeLevel, type LevelKeys } from './levels.ts';
import { checkBudgetDb } from './repo.ts';

export const WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

export interface ViewDeps {
  readonly spend: typeof spendByKind;
  readonly suggest: typeof suggestOff;
  /** Runs before a suggestion is offered. */
  readonly minRuns: number;
}

export const VIEW_DEPS: ViewDeps = { spend: spendByKind, suggest: suggestOff, minRuns: 20 };

/** The organisation's check calls in the window: the planner's pure `spendByKind` keeps only the project's. */
async function checkRows(db: Kysely<CoreTables>, orgId: string, since: Date): Promise<SpendRow[]> {
  const features = Object.values(CHECK_FEATURE_KEYS);
  const rows = await checkBudgetDb(db)
    .selectFrom('ai_ledger')
    .select(['project_id', 'feature', 'context_kind', 'role', 'cost_usd', 'cost_gap', 'outcome'])
    .where('org_id', '=', orgId)
    .where('created_at', '>=', since)
    .where((eb) =>
      eb.or([eb('feature', 'in', features), eb('context_kind', '=', 'reviewerCheck'), eb('role', '=', 'reviewer')]),
    )
    .execute();
  return rows.map((row) => ({
    projectId: row.project_id,
    feature: row.feature,
    contextKind: row.context_kind,
    role: row.role,
    costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
    costGap: row.cost_gap,
    outcome: row.outcome,
  }));
}

async function runOutcomes(
  db: Kysely<CoreTables>,
  orgId: string,
  projectId: string,
  since: Date,
): Promise<CheckRunOutcome[]> {
  const rows = await checkBudgetDb(db)
    .selectFrom('check_budget_runs')
    .select(['project_id', 'kind', 'caught', 'required'])
    .where('org_id', '=', orgId)
    .where('project_id', '=', projectId)
    .where('at', '>=', since)
    .execute();
  return rows.map((row) => ({ kind: row.kind, projectId: row.project_id, caught: row.caught, required: row.required }));
}

async function dismissedKinds(db: Kysely<CoreTables>, orgId: string, projectId: string): Promise<CheckKind[]> {
  const rows = await checkBudgetDb(db)
    .selectFrom('check_budget_decisions')
    .select('kind')
    .where('org_id', '=', orgId)
    .where('project_id', '=', projectId)
    .where('decision', '=', 'dismissed')
    .execute();
  return rows.map((row) => row.kind);
}

/** The suggestions as of now: counted over the project level's switches (a session's own choice is its own). */
async function suggestionsFor(db: Kysely<CoreTables>, keys: LevelKeys, now: Date, deps: ViewDeps) {
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
  const project = await loadLevels(db, { ...keys, sessionId: null, workflowId: null });
  const switches = resolveCheckBudget(project.levels).switches;
  const outcomes = await runOutcomes(db, keys.orgId, keys.projectId, since);
  const dismissed = await dismissedKinds(db, keys.orgId, keys.projectId);
  return { outcomes, suggestions: deps.suggest(outcomes, keys.projectId, switches, dismissed, deps.minRuns), project };
}

export async function budgetView(
  db: Kysely<CoreTables>,
  keys: LevelKeys,
  canChange: boolean,
  now: Date,
  deps: ViewDeps = VIEW_DEPS,
): Promise<CheckBudgetView> {
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
  const loaded = await loadLevels(db, keys);
  const budget = resolveCheckBudget(loaded.levels);
  const spend = deps.spend(await checkRows(db, keys.orgId, since), keys.projectId);
  const { outcomes, suggestions } = await suggestionsFor(db, keys, now, deps);
  return {
    projectId: keys.projectId,
    preset: budget.preset,
    presetFrom: budget.presetFrom,
    switches: switchViews(budget),
    levels: {
      project: levelView(loaded.rows.project),
      session: levelView(loaded.rows.session),
      workflow: levelView(loaded.rows.workflow),
    },
    spend: CHECK_KINDS.map((kind) => {
      const entry = spend.find((candidate) => candidate.kind === kind);
      const runs = outcomes.filter((outcome) => outcome.kind === kind);
      return {
        kind,
        calls: entry?.calls ?? 0,
        costUsd: entry?.costUsd ?? null,
        unpricedCalls: entry?.unpricedCalls ?? 0,
        unpriced: entry?.unpriced ?? [],
        costPerCallUsd: entry?.costPerCallUsd ?? null,
        measured: entry?.measured ?? false,
        runs: runs.length,
        caught: runs.filter((outcome) => outcome.caught).length,
      };
    }),
    suggestions: suggestions.map((entry) => ({ kind: entry.kind, runs: entry.runs })),
    windowDays: WINDOW_DAYS,
    canChange,
    generatedAt: now.toISOString(),
  };
}

/** A person's answer to a suggestion: accept switches that one check off for the project; dismiss stops suggesting. */
export async function decideSuggestion(
  db: Kysely<CoreTables>,
  keys: LevelKeys,
  kind: CheckKind,
  decision: 'accept' | 'dismiss',
  userId: string,
  now: Date,
  deps: ViewDeps = VIEW_DEPS,
): Promise<void> {
  const { suggestions, project } = await suggestionsFor(db, keys, now, deps);
  const open = suggestions.find((entry) => entry.kind === kind);
  if (open === undefined) throw notFound('That suggestion');
  if (decision === 'accept') {
    const next = acceptSuggestion(project.levels.project, kind);
    await writeLevel(
      db,
      { orgId: keys.orgId, projectId: keys.projectId, scope: 'project', scopeId: keys.projectId },
      next,
      userId,
      now,
    );
  }
  const row = {
    decision: decision === 'accept' ? ('accepted' as const) : ('dismissed' as const),
    runs: open.runs,
    decided_by: userId,
    decided_at: now,
  };
  await checkBudgetDb(db)
    .insertInto('check_budget_decisions')
    .values({ org_id: keys.orgId, project_id: keys.projectId, kind, ...row })
    .onConflict((conflict) => conflict.columns(['org_id', 'project_id', 'kind']).doUpdateSet(row))
    .execute();
}
