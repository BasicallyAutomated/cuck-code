/**
 * A session's line, for the person's test-change cards (./test-changes.ts; backlog approval-card-pending-stall): the
 * session itself, the sessions above it (its lead, up to the top of its tree) and every worker under it, at any depth.
 * Not its siblings, and never another tree. Read from `agent_sessions.parent_id` in the caller's tenant transaction,
 * so only the person's own sessions are found. Bounded: a deep or wide crew is cut, never looped.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { sessionsDb } from '../sessions/store.ts';

/** How far up and down the line is walked. */
const MAX_DEPTH = 16;
/** At most this many sessions in a line. */
const MAX_LINE = 64;

export async function sessionLineOf(db: Kysely<CoreTables>, sessionId: string): Promise<readonly string[]> {
  const sessions = sessionsDb(db);
  const line = [sessionId];
  // Up: the lead, its lead, … (the top session has no parent).
  let id = sessionId;
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    const row = await sessions.selectFrom('agent_sessions').select('parent_id').where('id', '=', id).executeTakeFirst();
    const parent = row?.parent_id ?? null;
    if (parent === null || line.includes(parent)) break;
    line.push(parent);
    id = parent;
  }
  // Down: the workers, their workers, … (breadth first).
  let frontier = [sessionId];
  for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0 && line.length < MAX_LINE; depth += 1) {
    const rows = await sessions.selectFrom('agent_sessions').select('id').where('parent_id', 'in', frontier).execute();
    frontier = rows.map((row) => row.id).filter((child) => !line.includes(child));
    line.push(...frontier.slice(0, MAX_LINE - line.length));
  }
  return line;
}
