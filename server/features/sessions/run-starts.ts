/**
 * Which turn each saved reply of a session belongs to: its run key and the turn its `turn.started` names.
 *
 * `agent_turn_events` holds every event of every reply (the longest session: over 630,000 rows, hundreds of MB), and
 * the event is the row's text, so a filter on it reads the whole session. That filter ran for every page of history
 * and held the one event loop for as long as the disk took: 5 s warm, 95 s cold, with every other page waiting
 * (2026-12-25). Here the session's run keys are walked by the (session_id, run_key) index, one seek each, and each
 * run's start is read by the primary key in `seq` order, stopping at the first: it is a run's first event or close to
 * it, so a session costs a few rows per reply however long its replies are.
 */
import { sql, type QueryExecutorProvider } from 'kysely';

export interface RunStart {
  readonly runKey: string;
  readonly turnId: string;
  /** When its start was saved. */
  readonly at: string;
}

/** A session's replies that saved a start, by run key. One whose start is malformed, or was never saved, is left out. */
export async function runStartsOf(db: QueryExecutorProvider, sessionId: string): Promise<readonly RunStart[]> {
  const keys = await runKeysOf(db, sessionId);
  if (keys.length === 0) return [];
  const { rows } = await sql<{ run_key: string; event: string; at: string }>`
    select e.run_key as run_key, e.event as event, e.created_at || '' as at
    from json_each(${JSON.stringify(keys)}) as k
    join agent_turn_events as e on e.run_key = k.value and e.seq = (
      select s.seq from agent_turn_events as s
      where s.run_key = k.value and s.event like '{"type":"turn.started"%'
      order by s.seq limit 1
    )`.execute(db);
  return rows.flatMap((row) => {
    try {
      const { turnId } = JSON.parse(row.event) as { readonly turnId?: unknown };
      return typeof turnId === 'string' ? [{ runKey: row.run_key, turnId, at: row.at }] : [];
    } catch {
      return [];
    }
  });
}

/** A session's run keys in order, by the index alone (a seek per run, never a row). */
export async function runKeysOf(db: QueryExecutorProvider, sessionId: string): Promise<readonly string[]> {
  // The leading `select` keeps it on a reader (../../core/db/sqlite.ts › isReadQuery).
  const { rows } = await sql<{ run_key: string }>`
    select run_key from (
      with recursive runs (run_key) as (
        select min(run_key) from agent_turn_events where session_id = ${sessionId}
        union all
        select (select min(e.run_key) from agent_turn_events as e
                where e.session_id = ${sessionId} and e.run_key > runs.run_key)
        from runs where runs.run_key is not null
      )
      select run_key from runs where run_key is not null
    )`.execute(db);
  return rows.map((row) => row.run_key);
}
