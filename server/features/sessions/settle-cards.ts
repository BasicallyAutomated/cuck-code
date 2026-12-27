/**
 * A card nobody can answer any more (the stale-card repair): a permission card is pending only while its turn runs.
 * Live, `LiveTurns.settle` (./live.ts) expires the cards of a turn as it ends. This is the repair for turns that
 * already ended without it (a crash, an older build): a run whose saved events still end on a pending permission
 * card, whose turn is not running here or in the table, gets one `expired` event per card appended to its saved
 * events, so the transcript reads them back expired. Idempotent: a settled card is no longer pending.
 *
 * Scoped to the sessions whose turns were just ended (`sessionIds`, ./sweep.ts): the unscoped form reads every saved
 * event's text (a `like '%…%'` over the whole table) and the driver is synchronous, so on the live database (4.9M
 * events, 2026-12-01) it froze the engine for 8 s and more on every two-minute sweep, long enough for the hub to drop
 * the app's link. The unscoped form is a one-off repair only, never on a schedule.
 */
import type { Part, RuntimeEvent } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import { endedReason, expiredCard } from './live.ts';
import { sessionsDb } from './store.ts';

const PENDING_PERMISSION = '%"type":"permission_request"%"status":"pending"%';

/** Settles pending permission cards of ended turns; `isLive` says whether this process runs a turn of the session. */
export async function settleEndedCards(
  services: AppServices,
  isLive: (sessionId: string) => boolean,
  sessionIds?: readonly string[],
): Promise<number> {
  if (sessionIds?.length === 0) return 0;
  const db = sessionsDb(services.db);
  let query = db
    .selectFrom('agent_turn_events')
    .select(['run_key', 'session_id', 'user_id'])
    .where('event', 'like', PENDING_PERMISSION);
  // On the session index (agent_turn_events_session): only those sessions' events are read.
  if (sessionIds !== undefined) query = query.where('session_id', 'in', [...sessionIds]);
  const candidates = await query.groupBy(['run_key', 'session_id', 'user_id']).execute();
  let settled = 0;
  for (const { run_key: runKey, session_id: sessionId, user_id: userId } of candidates) {
    if (isLive(sessionId)) continue;
    const rows = await db
      .selectFrom('agent_turn_events')
      .select(['seq', 'event'])
      .where('run_key', '=', runKey)
      .where('event', 'like', '{"type":"%')
      .orderBy('seq')
      .execute();
    let turnId: string | null = null;
    const last = new Map<string, Part>();
    for (const row of rows) {
      const event = JSON.parse(row.event) as RuntimeEvent;
      if (event.type === 'turn.started') turnId = event.turnId;
      else if (event.type === 'part') {
        const id = (event.part as { readonly id?: unknown }).id;
        if (typeof id === 'string') last.set(id, event.part);
      }
    }
    const pending = [...last.values()].filter(
      (part) => part.type === 'permission_request' && (part as { status?: unknown }).status === 'pending',
    );
    if (pending.length === 0) continue;
    if (turnId !== null) {
      const turn = await db.selectFrom('agent_turns').select('status').where('id', '=', turnId).executeTakeFirst();
      if (turn?.status === 'running') continue;
    }
    let seq = rows.at(-1)?.seq ?? 0;
    const reason = endedReason('ended', null);
    for (const part of pending) {
      seq += 1;
      const event: RuntimeEvent = { type: 'part', turnId: runKey, part: expiredCard(part, reason) as Part };
      await db
        .insertInto('agent_turn_events')
        .values({
          run_key: runKey,
          session_id: sessionId,
          seq,
          user_id: userId,
          event: JSON.stringify(event),
          created_at: services.now(),
        })
        .onConflict((conflict) => conflict.columns(['run_key', 'seq']).doNothing())
        .execute();
      settled += 1;
    }
  }
  if (settled > 0) services.log.warn({ count: settled }, 'sessions: expired permission cards of ended turns');
  return settled;
}
