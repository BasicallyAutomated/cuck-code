/**
 * The relaunch sweep (P.8 and P.15, the app halves): the producers write in the moment (the ledger write's own
 * transaction, the turn-end edge), and this catches what a moment missed: a turn whose end was never recorded because
 * the app stopped first, or a hook that failed. At each launch of a LINKED app it goes over what happened since the
 * link was made (at most SWEEP_DAYS back) and keeps every event again; each event's dedupe key makes that a no-op for
 * the ones already kept, so the hub still gets each priced ledger row and each event exactly once.
 *
 * It never shows a desktop note: the person was told (or the moment has passed).
 */
import type { AgentSession, Turn } from '@cuckcode/agent-runtime';
import { sql, type Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { enqueueLocalSpend, vendorOf, type LedgerSpend } from '../ledger/hub-spend.ts';
import { forwardTurnEnd, turnAttention } from './attention.ts';
import { linkedSince } from './outbox.ts';
import { recordTurnInsights } from './turn.ts';

export const SWEEP_DAYS = 7;
const SWEEP_ROWS = 5_000;

interface LedgerRow {
  readonly id: string;
  readonly org_id: string;
  readonly user_id: string;
  readonly project_id: string | null;
  readonly model_id: string | null;
  readonly feature: string | null;
  readonly outcome: 'ok' | 'failed' | 'parked';
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cost_usd: string | number | null;
  readonly created_at: Date | string;
  readonly session_id: string | null;
  readonly task_id: string | null;
  readonly reported_by?: string | null;
  readonly billed?: number | boolean | null;
}

const asDate = (value: Date | string): Date => (value instanceof Date ? value : new Date(value));

async function hasTable(db: Kysely<CoreTables>, name: string): Promise<boolean> {
  const { rows } = await sql<{ n: number }>`
    select count(*) as n from sqlite_master where type = 'table' and name = ${name}`.execute(db);
  return (rows[0]?.n ?? 0) > 0;
}

/** A ledger row as the spend producer reads it (the engines' rows say who reported the cost). */
export function ledgerSpendOf(row: LedgerRow): LedgerSpend {
  const engine = row.reported_by ?? null;
  return {
    ledgerRowId: row.id,
    orgId: row.org_id,
    userId: row.user_id,
    outcome: row.outcome,
    vendor: vendorOf(row.model_id) ?? (engine === 'claude-code' ? 'anthropic' : null),
    modelId: row.model_id,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
    basis: engine === null ? 'price-table' : 'engine-reported',
    ...(engine === null || row.billed === undefined || row.billed === null ? {} : { billed: Boolean(row.billed) }),
    feature: row.feature,
    projectId: row.project_id,
    sessionId: row.session_id,
    taskId: row.task_id,
    at: asDate(row.created_at),
  };
}

async function sweepSpend(db: Kysely<CoreTables>, since: Date): Promise<number> {
  if (!(await hasTable(db, 'ai_ledger'))) return 0;
  const { rows } = await sql<LedgerRow>`
    select * from ai_ledger
    where created_at >= ${since} and outcome = 'ok' and cost_usd is not null
    order by created_at desc limit ${SWEEP_ROWS}`.execute(db);
  if (rows.length === 0) return 0;
  return db.transaction().execute(async (trx) => {
    let added = 0;
    for (const row of rows) if (await enqueueLocalSpend(trx, ledgerSpendOf(row))) added += 1;
    return added;
  });
}

interface TurnRow {
  readonly turn: unknown;
  readonly session_id: string;
  readonly project_id: string;
  readonly title: string;
  readonly parent_id: string | null;
  readonly updated_at: Date | string;
}

async function sweepTurns(db: Kysely<CoreTables>, since: Date): Promise<number> {
  if (!(await hasTable(db, 'agent_turns'))) return 0;
  const { rows } = await sql<TurnRow>`
    select t.turn, t.session_id, t.updated_at, s.project_id, s.title, s.parent_id
    from agent_turns t join agent_sessions s on s.id = t.session_id
    where t.updated_at >= ${since} and t.status in ('done', 'failed', 'stopped') and s.parent_id is null
    order by t.updated_at desc limit ${SWEEP_ROWS}`.execute(db);
  let added = 0;
  for (const row of rows) {
    const turn = (typeof row.turn === 'string' ? JSON.parse(row.turn) : row.turn) as Turn;
    const session: Pick<AgentSession, 'id' | 'projectId' | 'title'> = {
      id: row.session_id,
      projectId: row.project_id,
      title: row.title,
    };
    added += await recordTurnInsights(db, session, turn);
    const item = turnAttention(session, turn, new Date(turn.endedAt ?? asDate(row.updated_at).getTime()));
    if (item !== null && (await forwardTurnEnd(db, turn, item))) added += 1;
  }
  return added;
}

/** Keeps again everything since the link was made; answers how many rows were new (0 when all were kept). */
export async function sweepActivity(services: AppServices): Promise<number> {
  const db = services.db;
  const paired = await linkedSince(db);
  if (paired === null) return 0;
  const floor = new Date(services.now().getTime() - SWEEP_DAYS * 86_400_000);
  const since = paired > floor ? paired : floor;
  return (await sweepSpend(db, since)) + (await sweepTurns(db, since));
}
