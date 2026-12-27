/**
 * A paused target's queued work waits too (the pause rung): the queue's own park check (cc28's ./park.ts, asked when
 * a run is claimed) is wrapped, through `configureWorkQueue`, with one more question: is the run's session, or the
 * run itself, held by an open supervisor item? Then it parks `waiting_on_person` naming that item, which the resume
 * sweep leaves alone. Dismissing the item lifts the hold; the person then resumes the run (`resumeQueuedRun`).
 */
import type { ParkReason } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import { attentionDb } from '../attention/repo.ts';
import type { ParkCheck } from '../work-queue/park.ts';
import { json, type WorkRunRow } from '../work-queue/repo.ts';
import { supervisorDb } from './repo.ts';

/** The target keys a run belongs to: itself, and the session (or subagent) it works on. */
export function targetKeysOf(row: WorkRunRow): string[] {
  const work = json(row.work);
  const keys = [`run:${row.id}`];
  if (work.kind === 'turn') keys.push(`session:${work.sessionId}`);
  if (work.kind === 'subagent') keys.push(`subagent:${work.sessionId}`);
  return keys;
}

/**
 * The open item holding any of the run's targets, or null (system scope: the claim is across people). When more than
 * one is held (a restarted run is queue-stuck under its own key while its session is paused), the session's (or
 * subagent's) hold is named before the run's own, in `targetKeysOf` order reversed: the ids are random, so leaving the
 * choice to the database's row order named a different item from run to run.
 */
export async function heldBy(services: AppServices, row: WorkRunRow): Promise<string | null> {
  const keys = targetKeysOf(row);
  const held = await supervisorDb(services.db)
    .selectFrom('supervisor_targets')
    .select(['target_key', 'hold_attention_id'])
    .where('target_key', 'in', keys)
    .where('hold_attention_id', 'is not', null)
    .execute();
  const ids = held.map((target) => target.hold_attention_id).filter((id): id is string => id !== null);
  if (ids.length === 0) return null;
  const open = new Set(
    (
      await attentionDb(services.db)
        .selectFrom('attention_items')
        .select('id')
        .where('id', 'in', ids)
        .where('status', '=', 'open')
        .execute()
    ).map((item) => item.id),
  );
  for (const key of [...keys].reverse()) {
    const id = held.find((target) => target.target_key === key)?.hold_attention_id ?? null;
    if (id !== null && open.has(id)) return id;
  }
  return null;
}

/** `inner` first (budget, pools, accounts, anything composed before), then the supervisor's hold. */
export function withSupervisorHold(services: AppServices, inner: ParkCheck): ParkCheck {
  return async (row): Promise<ParkReason | null> => {
    const reason = await inner(row);
    if (reason !== null) return reason;
    const attentionId = await heldBy(services, row);
    return attentionId === null ? null : { kind: 'waiting_on_person', attentionId, personId: null };
  };
}
