/**
 * A queued turn waits for its session (2026-11-29: the supervisor's nudge, and its restart's "continue", were claimed
 * while the session still answered, and failed 6 to 8 ms later with "This session is already answering."). A turn
 * that has not started, for a session answering another reply now, is not claimed until the session is idle: the
 * claim (./store.ts), the turn executor (./turns.ts) and the supervisor's queue-stuck check read this one rule.
 */
import { json, type WorkRunRow } from './repo.ts';

/**
 * Whether `row` is a turn that has not started for a session in `answering` (the sessions answering a reply now). A
 * turn that HAS started (its checkpoint says so) is its session's own reply, and is claimed to re-attach to it.
 */
export function waitsForSession(row: Pick<WorkRunRow, 'work' | 'checkpoint'>, answering: ReadonlySet<string>): boolean {
  const work = json(row.work);
  return work.kind === 'turn' && row.checkpoint === null && answering.has(work.sessionId);
}
