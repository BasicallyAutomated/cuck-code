/**
 * Queued session turns (A2b.1): a `turn` run is one reply of a session, started through the sessions module's own
 * `reply` (server/features/sessions/service.ts) with the RUN's id as the reply id. That id is the whole bridge: the
 * sessions module never starts a second turn for a reply id it has seen (it re-attaches, or replays the saved
 * events), so a run that is claimed again after its worker died follows the turn it already started instead of
 * running the person's prompt twice. What happens INSIDE the turn after a crash (the journal's resume, A2.2) is the
 * engine's; the queue only guarantees the turn is started once and its answer is kept for the follow-up run.
 */
import type { StreamEvent } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { reply } from '../sessions/service.ts';
import { sessionsDb } from '../sessions/store.ts';
import { json, type WorkRunRow } from './repo.ts';
import { RunNotReady, type RunExecutor } from './runner.ts';
import { workQueueOf } from './state.ts';
import { waitsForSession } from './waits.ts';

export type ReplyFn = (
  services: AppServices,
  principal: Principal,
  sessionId: string,
  runKey: string,
  content: string,
  signal: AbortSignal,
) => AsyncGenerator<StreamEvent>;

/** The checkpoint a turn run records once its reply has been asked for (a resume then re-attaches). */
export const TURN_STARTED = 'turn:started';
export const TURN_ANSWERED = 'turn:answered';

/** When this process started: a run queued before it was queued by the process a restart stopped. */
const STARTED_AT = Date.now() - process.uptime() * 1000;

export const DROPPED_AT_RESTART =
  'dropped: the supervisor queued this turn before Cuck Code restarted, for a reply the restart stopped';

/**
 * A supervisor's turn (its status check, its restart's "continue") queued before this process started and never
 * begun: it was about a reply the restart stopped, so it never starts in the person's name now (2026-12-01: a
 * restart ends the reply, and he carries on himself). 2026-12-01: a nudge queued at 05:20 waited for its session, the
 * 05:31 restart ended that reply, and the nudge then started at 05:32 on a chat the person had left, the first of
 * three hours of checks. A turn already begun re-attaches as before; the person's own queued turns are untouched.
 */
export function queuedBeforeRestart(row: Pick<WorkRunRow, 'checkpoint' | 'dedupe_key' | 'enqueued_at'>): boolean {
  return (
    row.checkpoint === null &&
    row.dedupe_key?.startsWith('supervisor:') === true &&
    new Date(row.enqueued_at).getTime() < STARTED_AT
  );
}

export const DROPPED_STALE = 'dropped: the supervisor queued this nudge during a turn that has since ended';

/**
 * A supervisor nudge queued while a turn ran waits for its session to be idle, so it would start only after that
 * turn ended: a status check about trouble that is over, and a fragmenting extra turn (backlog nudge-spam). A turn
 * of the session that ended after the nudge was queued makes it stale. Restart "continue" turns are not nudges.
 */
async function nudgeIsStale(services: AppServices, row: WorkRunRow, sessionId: string): Promise<boolean> {
  if (row.checkpoint !== null || row.dedupe_key?.startsWith('supervisor:nudge:') !== true) return false;
  const ended = await sessionsDb(services.db)
    .selectFrom('agent_turns')
    .select('id')
    .where('session_id', '=', sessionId)
    .where('status', '!=', 'running')
    .where('updated_at', '>', new Date(row.enqueued_at))
    .limit(1)
    .executeTakeFirst();
  return ended !== undefined;
}

/** The text a reply ended with: its completed message's content, else the deltas it streamed. */
async function answerOf(events: AsyncGenerator<StreamEvent>): Promise<{ text: string; failed: string | null }> {
  let streamed = '';
  let completed: string | null = null;
  let failed: string | null = null;
  for await (const event of events) {
    if (event.type === 'message.delta') streamed += event.delta;
    else if (event.type === 'message.completed' || event.type === 'message.stopped') completed = event.message.content;
    else if (event.type === 'message.error') failed = event.error.message;
  }
  return { text: completed ?? streamed, failed };
}

export function turnExecutor(services: AppServices, replyFn: ReplyFn = reply): RunExecutor {
  return async ({ row, principal, signal, advance, setResult }) => {
    const work = json(row.work);
    if (work.kind !== 'turn') throw new Error(`a turn executor was handed ${work.kind} work`);
    if (row.checkpoint === TURN_ANSWERED) return;
    if (queuedBeforeRestart(row)) throw new Error(DROPPED_AT_RESTART);
    // The session began answering after the claim: back to the queue, to start once it is idle (never failed).
    if (waitsForSession(row, workQueueOf(services).answering())) throw new RunNotReady('its session is answering');
    if (await nudgeIsStale(services, row, work.sessionId)) throw new Error(DROPPED_STALE);
    if (row.checkpoint === null) await advance(TURN_STARTED);
    const { text, failed } = await answerOf(replyFn(services, principal, work.sessionId, row.id, work.input, signal));
    signal.throwIfAborted();
    if (failed !== null) throw new Error(`the turn failed: ${failed}`);
    await setResult(text);
    await advance(TURN_ANSWERED);
  };
}
