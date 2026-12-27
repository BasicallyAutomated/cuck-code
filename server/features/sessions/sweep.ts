/**
 * Turns a dead hub process left `running` (A2.3): the hub path runs a server session's turn in its own process, so a
 * crash or a restart leaves its row `running` and its session `running` with nobody working on them. At start (and
 * every few minutes after) a turn that is not live in THIS process and has not saved a step for `STALE_MS` is ended as
 * `interrupted` with the reason, and its session goes back to `idle`, so the person can send again. Nothing is sent in
 * their name: the reply reads back stopped, with a note that a restart cut it off (./system-notes.ts).
 *
 * System scope, on purpose (like chat's `recoverStaleStreams`): orphaned turns of every person. `STALE_MS` is longer
 * than any one step saves in, so a turn alive in ANOTHER hub process is never ended under it. Local mode (one engine
 * per app folder) runs it at start with no wait, after its engine resumed what its journal holds (./local-resume.ts):
 * a running turn nobody resumed has nobody left to finish it.
 */
import type { AppServices } from '../../core/module.ts';
import { runStartsOf } from './run-starts.ts';
import { settleEndedCards } from './settle-cards.ts';
import { sessionsDb } from './store.ts';
import { RESTART_REASON } from './system-notes.ts';

export const SWEEP_JOB = 'sessions.recoverTurns';
/** A running turn that saved nothing for this long is taken as orphaned (a step saves at every boundary). */
export const STALE_MS = 10 * 60_000;
export const SWEEP_EVERY_MS = 2 * 60_000;
/** The reason it ends with: read back as stopped by a restart, a note under the reply (./system-notes.ts). */
export const ORPHANED_REASON = RESTART_REASON;

/**
 * The periodic sweep (D.7): nothing is swept while the sessions are HELD (`held`: an update of this app is between its
 * restart and its health gate). A drained turn is not live in this process until the gate opens, and a hold can
 * outlast `STALE_MS` (a gate failure, a rollback and a second gate), so sweeping then would end the very turns the
 * update is about to resume, the one that asked for it among them.
 */
export async function sweepOrphanedTurns(
  services: AppServices,
  isLive: (sessionId: string) => boolean,
  held: () => boolean,
  staleMs = STALE_MS,
): Promise<number> {
  if (held()) return 0;
  return recoverOrphanedTurns(services, isLive, staleMs);
}

/** Ends orphaned turns; `isLive` says whether this process runs a turn of the session (never ended). */
export async function recoverOrphanedTurns(
  services: AppServices,
  isLive: (sessionId: string) => boolean,
  staleMs = STALE_MS,
): Promise<number> {
  const ended = await endOrphanedTurns(services, isLive, staleMs);
  // After the ends above, so the cards of the turns just ended are settled in the same pass: theirs only (a scan of
  // every saved event froze the engine on each pass, ./settle-cards.ts).
  await settleEndedCards(services, isLive, ended.sessions).catch((error: unknown) => {
    services.log.warn({ err: error }, 'sessions: pending cards of ended turns were not settled');
  });
  return ended.count;
}

async function endOrphanedTurns(
  services: AppServices,
  isLive: (sessionId: string) => boolean,
  staleMs: number,
): Promise<{ readonly count: number; readonly sessions: readonly string[] }> {
  const db = sessionsDb(services.db);
  const before = new Date(services.now().getTime() - staleMs);
  const candidates = await db
    .selectFrom('agent_turns')
    .select(['id', 'session_id', 'user_id', 'turn'])
    .where('status', '=', 'running')
    .where('updated_at', '<', before)
    .execute();
  const orphaned = candidates.filter((row) => !isLive(row.session_id));
  if (orphaned.length === 0) return { count: 0, sessions: [] };
  const now = services.now();
  // The saved turn as JSON, changed here rather than in SQL, so both dialects run the same statement (L.4).
  for (const row of orphaned) {
    const saved = (typeof row.turn === 'string' ? JSON.parse(row.turn) : row.turn) as Record<string, unknown>;
    const turn = { ...saved, status: 'interrupted', error: ORPHANED_REASON, endedAt: now.getTime() };
    const updated = await db
      .updateTable('agent_turns')
      .set({ status: 'interrupted', turn: JSON.stringify(turn), updated_at: now })
      .where('id', '=', row.id)
      .where('status', '=', 'running')
      .executeTakeFirst();
    if (Number(updated.numUpdatedRows) > 0) await endReplyEvents(db, row, turn, now);
  }
  const sessions = [...new Set(orphaned.map((row) => row.session_id))];
  await db
    .updateTable('agent_sessions')
    .set({ status: 'idle', updated_at: now })
    .where('id', 'in', sessions)
    .where('status', '=', 'running')
    .execute();
  services.log.warn({ count: orphaned.length }, 'sessions: ended turns a stopped server left running');
  return { count: orphaned.length, sessions };
}

/**
 * The reply's own event log ends too (2026-11-26): a page re-attaching to a reply a restart cut off replays
 * `agent_turn_events`, and without a final `turn.ended` there the replay just stopped, with no end and no reason,
 * while the turn's row said `interrupted`. The event goes after the last one the reply saved (a drain's paused
 * `turn.ended` with status `running` is not an end); a reply that already ended, or never saved a start, is left.
 */
async function endReplyEvents(
  db: ReturnType<typeof sessionsDb>,
  row: { readonly id: string; readonly session_id: string; readonly user_id: string },
  turn: Readonly<Record<string, unknown>>,
  now: Date,
): Promise<void> {
  const starts = await runStartsOf(db, row.session_id);
  const runKey = starts.find((start) => start.turnId === row.id)?.runKey;
  if (runKey === undefined) return;
  const last = await db
    .selectFrom('agent_turn_events')
    .select(['seq', 'event'])
    .where('run_key', '=', runKey)
    .orderBy('seq', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (last === undefined || finalEnd(last.event)) return;
  await db
    .insertInto('agent_turn_events')
    .values({
      run_key: runKey,
      session_id: row.session_id,
      seq: last.seq + 1,
      user_id: row.user_id,
      event: JSON.stringify({ type: 'turn.ended', turn }),
      created_at: now,
    })
    .onConflict((conflict) => conflict.columns(['run_key', 'seq']).doNothing())
    .execute();
}

const parsed = (event: string): Readonly<Record<string, unknown>> | null => {
  try {
    const value: unknown = JSON.parse(event);
    return typeof value === 'object' && value !== null ? (value as Readonly<Record<string, unknown>>) : null;
  } catch {
    return null;
  }
};

/** A `turn.ended` that ends the reply (not a drain's pause, which saves the turn still `running`). */
const finalEnd = (event: string): boolean => {
  const value = parsed(event);
  if (value?.['type'] !== 'turn.ended') return false;
  const ended = value['turn'];
  return typeof ended === 'object' && ended !== null && (ended as { status?: unknown }).status !== 'running';
};
