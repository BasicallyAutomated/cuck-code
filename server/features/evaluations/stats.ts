/**
 * Learned routing's read (A4b.10): the organisation's task outcomes (routing_outcomes) joined with the ledger's cost
 * of the same tasks (ai_ledger rows whose context names the task: a subagent's id, or a task context's), folded by
 * `@cuckcode/model-routing`'s `learnRates` into a success rate per ladder entry and task kind, and the entry each kind
 * starts from (`learnedStart` over the ladder without held models). Cost is only for those who manage the
 * organisation. Writers record outcomes through `recordRoutingOutcome`; nothing here ever edits one.
 */
import { randomUUID } from 'node:crypto';
import {
  catalogueOf,
  LEARNED_START,
  learnedStart,
  learnRates,
  type LearnedRoutes,
  type RoutingObservation,
  type RoutingOutcome,
} from '@cuckcode/model-routing';
import { sql, type Kysely } from 'kysely';
import type { RoutingStats, RoutingStatsQuery } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { ledgerDb } from '../ledger/repo.ts';
import { canManage, orgOf, routingLadder } from './service.ts';
import { evaluationsDb } from './repo.ts';

/** The pure steps the read takes (the verifier swaps one for a mutant). */
export interface StatsDecisions {
  readonly learnRates: typeof learnRates;
  readonly learnedStart: typeof learnedStart;
}

export const STATS_DECISIONS: StatsDecisions = { learnRates, learnedStart };

export interface NewRoutingOutcome {
  readonly orgId: string;
  readonly taskId: string;
  readonly sessionId: string | null;
  readonly modelId: string;
  readonly entryId: string | null;
  readonly taskKind: string;
  readonly outcome: RoutingOutcome;
  readonly at: Date;
}

/** Records what became of a task's work (in the caller's transaction; the table only grows). */
export async function recordRoutingOutcome(db: Kysely<CoreTables>, row: NewRoutingOutcome): Promise<void> {
  await evaluationsDb(db)
    .insertInto('routing_outcomes')
    .values({
      id: randomUUID(),
      org_id: row.orgId,
      task_id: row.taskId,
      session_id: row.sessionId,
      model_id: row.modelId,
      entry_id: row.entryId,
      task_kind: row.taskKind,
      outcome: row.outcome,
      created_at: row.at,
    })
    .execute();
}

/**
 * A person undid subagent work (a rewind of `sessionId` to a turn that began at `since`): every task of that session
 * judged since then is recorded `undone` once more (same model, entry and kind), unless its latest outcome already is.
 * Returns how many tasks it recorded. `undone` beats a pass in the learned rate (./decide, learnRates).
 */
export async function recordUndoneSince(
  db: Kysely<CoreTables>,
  input: { readonly orgId: string; readonly sessionId: string; readonly since: Date; readonly at: Date },
): Promise<number> {
  const rows = await evaluationsDb(db)
    .selectFrom('routing_outcomes')
    .selectAll()
    .where('session_id', '=', input.sessionId)
    .where('created_at', '>=', input.since)
    .orderBy('created_at')
    .execute();
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) latest.set(row.task_id, row);
  let written = 0;
  for (const row of latest.values()) {
    if (row.outcome === 'undone') continue;
    await recordRoutingOutcome(db, {
      orgId: input.orgId,
      taskId: row.task_id,
      sessionId: input.sessionId,
      modelId: row.model_id,
      entryId: row.entry_id,
      taskKind: row.task_kind,
      outcome: 'undone',
      at: input.at,
    });
    written += 1;
  }
  return written;
}

/** Each task's priced spend from the ledger; null when one of its calls had no known price. */
async function taskCosts(db: Kysely<CoreTables>, taskIds: readonly string[]): Promise<Map<string, number | null>> {
  const costs = new Map<string, number | null>();
  if (taskIds.length === 0) return costs;
  const subagent = sql<string | null>`context->>'subagentId'`;
  const rows = await ledgerDb(db)
    .selectFrom('ai_ledger')
    .select(['task_id', 'cost_usd', 'cost_gap', subagent.as('subagent_id')])
    .where((eb) => eb.or([eb('task_id', 'in', taskIds), eb(subagent, 'in', taskIds)]))
    .execute();
  for (const row of rows) {
    const key = row.subagent_id ?? row.task_id;
    if (key === null) continue;
    const before = costs.has(key) ? (costs.get(key) ?? null) : 0;
    if (row.cost_usd === null) {
      if (row.cost_gap !== null) costs.set(key, null);
      else costs.set(key, before);
      continue;
    }
    costs.set(key, before === null ? null : before + Number(row.cost_usd));
  }
  return costs;
}

/** Every outcome of this organisation as observations (row-level security picks the organisation). */
export async function observationsOf(db: Kysely<CoreTables>): Promise<RoutingObservation[]> {
  const rows = await evaluationsDb(db).selectFrom('routing_outcomes').selectAll().orderBy('created_at').execute();
  const costs = await taskCosts(db, [...new Set(rows.map((row) => row.task_id))]);
  return rows.map((row) => ({
    taskId: row.task_id,
    modelId: row.model_id,
    entryId: row.entry_id,
    taskKind: row.task_kind,
    outcome: row.outcome,
    costUsd: costs.has(row.task_id) ? (costs.get(row.task_id) ?? null) : null,
  }));
}

/** The learned rates and the routing ladder without held models: what a session's router starts from. */
export async function learnedRouting(db: Kysely<CoreTables>, decide: StatsDecisions = STATS_DECISIONS) {
  const learned: LearnedRoutes = decide.learnRates(await observationsOf(db));
  const { ladder, held } = await routingLadder(db);
  return { learned, ladder, held };
}

export async function routingStats(
  db: Kysely<CoreTables>,
  principal: Principal,
  query: RoutingStatsQuery,
  decide: StatsDecisions = STATS_DECISIONS,
): Promise<RoutingStats> {
  orgOf(principal);
  const costShown = canManage(principal);
  const { learned, ladder, held } = await learnedRouting(db, decide);
  const kinds = [...new Set(learned.cells.map((cell) => cell.taskKind))].sort();
  const wanted = query.taskKind === undefined ? kinds : [query.taskKind];
  const catalogue = catalogueOf();
  return {
    cells: learned.cells
      .filter((cell) => query.taskKind === undefined || cell.taskKind === query.taskKind)
      .map((cell) => ({ ...cell, costUsd: costShown ? cell.costUsd : null })),
    starts: wanted.map((taskKind) => {
      const start = decide.learnedStart(ladder, catalogue, learned, taskKind);
      return start === null
        ? {
            taskKind,
            entryId: null,
            reason: `no ladder entry has passed enough ${taskKind} tasks yet: the router decides`,
          }
        : { taskKind, entryId: start.entryId, reason: start.reason };
    }),
    held: [...held].sort(),
    minTasks: LEARNED_START.minTasks,
    threshold: LEARNED_START.threshold,
    costShown,
  };
}
