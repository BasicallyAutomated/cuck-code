/**
 * Agent spend rolled up from the ledger (A2.35, § AI spend › Cost per feature): person → session → task (the
 * feature) → project. A subagent's calls and a reviewer's checks carry their session's id, so a session's spend is
 * its own calls plus its subagents' plus its reviews, and a task's is every session that worked on it.
 */
import { sql, type Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';

export interface SessionSpend {
  readonly sessionId: string;
  readonly calls: number;
  /** Null when any of its calls has no price (a named gap on the row), never a silent zero. */
  readonly costUsd: number | null;
  readonly byKind: Readonly<Record<string, number>>;
}

export interface TaskSpend {
  readonly taskId: string;
  readonly sessions: readonly SessionSpend[];
  readonly calls: number;
  readonly costUsd: number | null;
}

interface Row {
  readonly session_id: string;
  readonly context_kind: string;
  readonly calls: string;
  readonly cost: string | null;
  readonly priced: string;
}

/** Per session, the sessions given; RLS scopes the read to the caller's organisation. */
export async function sessionSpend(db: Kysely<CoreTables>, sessionIds: readonly string[]): Promise<SessionSpend[]> {
  if (sessionIds.length === 0) return [];
  const rows = await sql<Row>`
    select session_id, context_kind, count(*)::text as calls, sum(cost_usd)::text as cost,
           count(cost_usd)::text as priced
      from ai_ledger
     where session_id = any(${[...sessionIds]}::text[]) and outcome = 'ok'
     group by session_id, context_kind`.execute(db);
  const out = new Map<string, { calls: number; cost: number; gap: boolean; byKind: Record<string, number> }>();
  for (const row of rows.rows) {
    const entry = out.get(row.session_id) ?? { calls: 0, cost: 0, gap: false, byKind: {} };
    const calls = Number(row.calls);
    entry.calls += calls;
    entry.cost += Number(row.cost ?? 0);
    entry.gap ||= Number(row.priced) < calls;
    entry.byKind[row.context_kind] = (entry.byKind[row.context_kind] ?? 0) + calls;
    out.set(row.session_id, entry);
  }
  return sessionIds.map((sessionId) => {
    const entry = out.get(sessionId);
    return entry === undefined
      ? { sessionId, calls: 0, costUsd: 0, byKind: {} }
      : { sessionId, calls: entry.calls, costUsd: entry.gap ? null : round(entry.cost), byKind: entry.byKind };
  });
}

/** A task's spend: every session that billed a call under it, each with its subagents and reviews. */
export async function taskSpend(db: Kysely<CoreTables>, taskId: string): Promise<TaskSpend> {
  const found = await sql<{ session_id: string }>`
    select distinct session_id from ai_ledger where task_id = ${taskId} and session_id is not null`.execute(db);
  const sessions = await sessionSpend(
    db,
    found.rows.map((row) => row.session_id),
  );
  const gap = sessions.some((session) => session.costUsd === null);
  return {
    taskId,
    sessions,
    calls: sessions.reduce((sum, session) => sum + session.calls, 0),
    costUsd: gap ? null : round(sessions.reduce((sum, session) => sum + (session.costUsd ?? 0), 0)),
  };
}

const round = (usd: number): number => Math.round(usd * 1e8) / 1e8;
