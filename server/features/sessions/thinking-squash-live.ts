/**
 * Each reply's reasoning deltas squashed once its turn is over (./thinking-squash.ts): when the reply is released
 * (./live.ts › onTurnReleased) and every event it emitted is saved, its run's saved events are read, and when they say
 * the turn ended (and its row agrees) each stretch of deltas becomes one row. A run still here, or one its events or its
 * row say is running (a drain's pause, a resumed turn), is left alone.
 *
 * Each stretch is its own short transaction, guarded: its first row must still read as planned and every row it
 * leaves out must still be a delta, else it is rolled back and skipped (the backfill, ./thinking-squash-backfill.ts,
 * may have got there first). The event loop gets a turn between stretches.
 */
import type { AppServices } from '../../core/module.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { yieldToEventLoop } from '../../core/jobs/yield.ts';
import { liveTurnsOf, onTurnReleased } from './live.ts';
import { sessionsDb, type SessionsDb } from './store.ts';
import { runFinished, squashPlan, type SquashChunk } from './thinking-squash.ts';

/**
 * The verifier's seams: `onRelease` off, a released turn keeps its deltas (what a test reads before it squashes by
 * hand); `squashed`, told each released run's outcome (what a test waits on instead of a sleep).
 */
export const thinkingSquashSeams: {
  onRelease: boolean;
  squashed: ((runKey: string, result: SquashResult) => void) | null;
} = { onRelease: true, squashed: null };

export interface SquashResult {
  /** Rows left out. */
  readonly rows: number;
  /** Bytes of event text no longer held. */
  readonly bytes: number;
}

const NOTHING: SquashResult = { rows: 0, bytes: 0 };

class StaleChunk extends Error {}

/** One stretch, applied in `db`'s transaction; false when the rows are no longer as planned (nothing written). */
async function applyChunk(db: SessionsDb, runKey: string, chunk: SquashChunk): Promise<boolean> {
  try {
    await transaction(db, async (trx) => {
      const updated = await trx
        .updateTable('agent_turn_events')
        .set({ event: chunk.after })
        .where('run_key', '=', runKey)
        .where('seq', '=', chunk.seq)
        .where('event', '=', chunk.before)
        .executeTakeFirst();
      if (Number(updated.numUpdatedRows) !== 1) throw new StaleChunk();
      const deleted = await trx
        .deleteFrom('agent_turn_events')
        .where('run_key', '=', runKey)
        .where('seq', 'in', [...chunk.removed])
        .where('event', 'like', '{"type":"thinking.delta"%')
        .executeTakeFirst();
      if (Number(deleted.numDeletedRows) !== chunk.removed.length) throw new StaleChunk();
    });
    return true;
  } catch (error) {
    if (error instanceof StaleChunk) return false;
    throw error;
  }
}

/**
 * Squashes the reasoning of `runKey` when its turn is over (else does nothing): what was left out. `sessionId`: its
 * session, to see whether it still runs here.
 */
export async function squashFinishedRun(
  services: AppServices,
  sessionId: string,
  runKey: string,
): Promise<SquashResult> {
  const live = liveTurnsOf(services);
  await live.settled(runKey);
  if (live.running(sessionId) === runKey) return NOTHING;
  const db = sessionsDb(services.db);
  const rows = await db
    .selectFrom('agent_turn_events')
    .select(['seq', 'event'])
    .where('run_key', '=', runKey)
    .orderBy('seq')
    .execute();
  const { finished, turnId } = runFinished(rows);
  if (!finished) return NOTHING;
  if (turnId !== null) {
    const turn = await db.selectFrom('agent_turns').select('status').where('id', '=', turnId).executeTakeFirst();
    if (turn?.status === 'running') return NOTHING;
  }
  let removed = 0;
  let bytes = 0;
  for (const chunk of squashPlan(rows)) {
    if (await applyChunk(db, runKey, chunk)) {
      removed += chunk.removed.length;
      bytes += chunk.bytes;
    }
    await yieldToEventLoop();
  }
  return { rows: removed, bytes };
}

const installed = new WeakSet<AppServices>();

/** Squashes each reply's reasoning once it is released (once per app). */
export function installThinkingSquash(services: AppServices): void {
  if (installed.has(services)) return;
  installed.add(services);
  onTurnReleased(services, (runKey, sessionId) => {
    if (!thinkingSquashSeams.onRelease) return;
    void squashFinishedRun(services, sessionId, runKey)
      .then((result) => thinkingSquashSeams.squashed?.(runKey, result))
      .catch((error: unknown) => {
        services.log.warn({ err: error, runKey }, 'sessions: a finished reply’s reasoning was not squashed');
      });
  });
}
