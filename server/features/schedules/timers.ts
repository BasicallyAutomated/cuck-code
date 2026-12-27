/**
 * A chat's timers (2026-12-11). The chat's agent sets one with `set_timer` (once, or
 * every N minutes, up to `times` or until cancelled), lists them and cancels them; the person sees and cancels them in
 * the chat's settings. When one goes off, the schedules tick (./tick.ts) queues a turn in that SAME chat through the
 * work queue (../work-queue/turns.ts), as its person: it starts once no reply runs there, so the person chats on in the
 * meantime. A repeating timer whose last turn has not run yet is not queued again (no pile-up); missed slots while the
 * app was off are skipped to the next one. A worker's timers are its parent's to set.
 */
import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { LedgerContext } from '@cuckcode/agent-runtime';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { workQueueOf } from '../work-queue/state.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type TimerTables = {
  chat_timers: {
    id: string;
    session_id: string;
    user_id: string;
    org_id: string | null;
    project_id: string;
    label: string;
    message: string;
    every_ms: number | string | null;
    times: number | null;
    fired: number;
    next_at: Date | string;
    last_fired_at: Date | string | null;
    created_at: Date | string;
    cancelled_at: Date | string | null;
    ended_at: Date | string | null;
  };
};

const timersDb = (db: Kysely<CoreTables>) => db.$extendTables<TimerTables>();

/** The most timers one chat may have running at once. */
export const MAX_TIMERS_PER_CHAT = 20;
const MINUTE = 60_000;
/** The longest wait or interval: a week. */
export const MAX_TIMER_MINUTES = 7 * 24 * 60;

export interface ChatTimer {
  readonly id: string;
  readonly label: string;
  readonly message: string;
  /** Null: it goes off once. */
  readonly everyMinutes: number | null;
  /** How many times it goes off in all; null: until cancelled. */
  readonly times: number | null;
  readonly fired: number;
  /** When it goes off next; null once it has ended or was cancelled. */
  readonly nextAt: string | null;
  readonly state: 'running' | 'ended' | 'cancelled';
  readonly createdAt: string;
}

const iso = (value: Date | string | null): string | null =>
  value === null ? null : (value instanceof Date ? value : new Date(value)).toISOString();

function timerOf(row: TimerTables['chat_timers']): ChatTimer {
  const state = row.cancelled_at !== null ? 'cancelled' : row.ended_at !== null ? 'ended' : 'running';
  return {
    id: row.id,
    label: row.label,
    message: row.message,
    everyMinutes: row.every_ms === null ? null : Number(row.every_ms) / MINUTE,
    times: row.times,
    fired: row.fired,
    nextAt: state === 'running' ? iso(row.next_at) : null,
    state,
    createdAt: iso(row.created_at) ?? '',
  };
}

export interface SetTimer {
  readonly sessionId: string;
  readonly userId: string;
  readonly orgId: string | null;
  readonly projectId: string;
  readonly message: string;
  readonly label?: string;
  readonly inMinutes: number;
  readonly everyMinutes?: number;
  readonly times?: number;
}

/** Sets a timer, or says why not (a refusal is a sentence for the agent). */
export async function setTimer(
  services: AppServices,
  request: SetTimer,
): Promise<{ readonly ok: true; readonly timer: ChatTimer } | { readonly ok: false; readonly reason: string }> {
  const { inMinutes, everyMinutes, times } = request;
  if (!(inMinutes > 0) || inMinutes > MAX_TIMER_MINUTES)
    return { ok: false, reason: `in_minutes is more than 0 and at most ${String(MAX_TIMER_MINUTES)} (a week)` };
  if (everyMinutes !== undefined && (everyMinutes < 1 || everyMinutes > MAX_TIMER_MINUTES))
    return { ok: false, reason: `every_minutes is at least 1 and at most ${String(MAX_TIMER_MINUTES)} (a week)` };
  if (times !== undefined && everyMinutes === undefined && times !== 1)
    return { ok: false, reason: 'times is for a repeating timer: give every_minutes too' };
  const running = await timersDb(services.db)
    .selectFrom('chat_timers')
    .select((eb) => eb.fn.countAll<number | string>().as('n'))
    .where('session_id', '=', request.sessionId)
    .where('cancelled_at', 'is', null)
    .where('ended_at', 'is', null)
    .executeTakeFirst();
  if (Number(running?.n ?? 0) >= MAX_TIMERS_PER_CHAT)
    return {
      ok: false,
      reason: `this chat already has ${String(MAX_TIMERS_PER_CHAT)} running timers: cancel one first`,
    };
  const now = services.now();
  const message = request.message.trim().slice(0, 2000);
  const named = request.label?.trim() ?? '';
  const label = (named === '' ? message : named).slice(0, 80);
  const row: TimerTables['chat_timers'] = {
    id: randomUUID(),
    session_id: request.sessionId,
    user_id: request.userId,
    org_id: request.orgId,
    project_id: request.projectId,
    label,
    message,
    every_ms: everyMinutes === undefined ? null : Math.round(everyMinutes * MINUTE),
    times: times ?? null,
    fired: 0,
    next_at: new Date(now.getTime() + Math.round(inMinutes * MINUTE)),
    last_fired_at: null,
    created_at: now,
    cancelled_at: null,
    ended_at: null,
  };
  await timersDb(services.db).insertInto('chat_timers').values(row).execute();
  return { ok: true, timer: timerOf(row) };
}

/** A chat's timers: the running ones first (soonest first), then the ten latest ended or cancelled. */
export async function listTimers(services: AppServices, sessionId: string): Promise<readonly ChatTimer[]> {
  const rows = await timersDb(services.db)
    .selectFrom('chat_timers')
    .selectAll()
    .where('session_id', '=', sessionId)
    .orderBy('created_at', 'desc')
    .limit(MAX_TIMERS_PER_CHAT + 10)
    .execute();
  const timers = rows.map(timerOf);
  const running = timers
    .filter((timer) => timer.state === 'running')
    .sort((a, b) => (a.nextAt ?? '').localeCompare(b.nextAt ?? ''));
  return [...running, ...timers.filter((timer) => timer.state !== 'running').slice(0, 10)];
}

/** Cancels one of the chat's running timers; false when it has none by that id running. */
export async function cancelTimer(services: AppServices, sessionId: string, timerId: string): Promise<boolean> {
  const result = await timersDb(services.db)
    .updateTable('chat_timers')
    .set({ cancelled_at: services.now() })
    .where('id', '=', timerId)
    .where('session_id', '=', sessionId)
    .where('cancelled_at', 'is', null)
    .where('ended_at', 'is', null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

/** The words of the turn a timer queues (the person and the model both read it). */
export function timerTurnInput(timer: ChatTimer, fire: number): string {
  const which =
    timer.everyMinutes === null
      ? 'it was set to go off once'
      : `it goes off every ${String(timer.everyMinutes)} min${timer.times === null ? ', until cancelled' : `, ${String(fire)} of ${String(timer.times)}`}`;
  return [
    `Timer “${timer.label}” went off (${which}).`,
    `What you set it to do: ${timer.message}`,
    `list_timers shows your timers; cancel_timer with id ${timer.id} stops this one.`,
  ].join('\n\n');
}

/**
 * Queues a turn for every timer that is due at `nowMs`, and moves each on (or ends it). A chat that is closed or gone
 * ends its timers. Answers how many turns were queued.
 */
export async function fireDueTimers(services: AppServices, nowMs: number): Promise<number> {
  if (!moduleRuns(services, 'work-queue')) return 0;
  const db = timersDb(services.db);
  const due = await db
    .selectFrom('chat_timers')
    .selectAll()
    .where('cancelled_at', 'is', null)
    .where('ended_at', 'is', null)
    .where('next_at', '<=', new Date(nowMs))
    .limit(100)
    .execute();
  const queue = workQueueOf(services).queue;
  let queued = 0;
  for (const row of due) {
    const now = new Date(nowMs);
    const session = await sql<{ status: string; ledger: unknown }>`
      select status, ledger from agent_sessions where id = ${row.session_id}`
      .execute(services.db)
      .then((result) => result.rows[0]);
    if (session === undefined || session.status === 'closed') {
      await db.updateTable('chat_timers').set({ ended_at: now }).where('id', '=', row.id).execute();
      continue;
    }
    const fire = row.fired + 1;
    // A repeating timer's earlier turn still waiting (the chat busy): this slot is skipped, never piled up.
    const waiting = await sql<{ n: number | string }>`
      select count(*) as n from work_runs
      where user_id = ${row.user_id} and dedupe_key like ${`timer:${row.id}:%`}
        and state in ('queued', 'running', 'parked', 'resumed')`
      .execute(services.db)
      .then((result) => Number(result.rows[0]?.n ?? 0));
    if (waiting === 0) {
      const ledger = (
        typeof session.ledger === 'string' ? JSON.parse(session.ledger) : session.ledger
      ) as LedgerContext;
      await queue.enqueue({
        owner: { userId: row.user_id, orgId: row.org_id },
        projectId: row.project_id,
        work: { kind: 'turn', sessionId: row.session_id, input: timerTurnInput(timerOf(row), fire) },
        ledger,
        budget: { maxCostUsd: null, maxWallMs: null },
        priority: 1,
        dedupeKey: `timer:${row.id}:${String(fire)}`,
      });
      queued += 1;
    }
    const every = row.every_ms === null ? null : Number(row.every_ms);
    const ends = every === null || (row.times !== null && fire >= row.times);
    let next = new Date(row.next_at).getTime();
    if (every !== null) while (next <= nowMs) next += every;
    await db
      .updateTable('chat_timers')
      .set({
        fired: waiting === 0 ? fire : row.fired,
        last_fired_at: waiting === 0 ? now : row.last_fired_at,
        ...(ends && waiting === 0 ? { ended_at: now } : { next_at: new Date(next) }),
      })
      .where('id', '=', row.id)
      .execute();
  }
  return queued;
}
