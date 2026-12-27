/**
 * The triggers' tick (A2b.5, A2b.6), when the server is ready and every `tickMs`: each enabled schedule fires for its
 * latest passed slot if it has not yet (./slots.ts), and each monitor that is due is checked (./monitors.ts). After
 * downtime the first tick fires a schedule once, for the latest slot only. System scope, on purpose: it settles every
 * person's triggers (each fires and runs AS its person).
 */
import type { AppServices } from '../../core/module.ts';
import { fireTrigger } from './fire.ts';
import { checkMonitor, monitorDue } from './monitors.ts';
import { sourceOf, triggersDb, type TriggerRow, type TriggersDb } from './repo.ts';
import { slotKey, slotToFire } from './slots.ts';
import { triggersOf } from './state.ts';

export interface TickResult {
  readonly fired: number;
  readonly checked: number;
}

async function moveSlot(trx: TriggersDb, row: TriggerRow, slot: number): Promise<boolean> {
  let query = trx.updateTable('automation_triggers').set({ last_slot: slot }).where('id', '=', row.id);
  query = row.last_slot === null ? query.where('last_slot', 'is', null) : query.where('last_slot', '=', row.last_slot);
  return (await query.executeTakeFirst()).numUpdatedRows > 0n;
}

/** Fires `row`'s latest passed slot if it is due; answers whether it fired. */
export async function fireSchedule(services: AppServices, row: TriggerRow, now: Date): Promise<boolean> {
  const source = sourceOf(row);
  if (source.kind !== 'schedule') return false;
  const last = row.last_slot === null ? null : Number(row.last_slot);
  const slot = (triggersOf(services).decide?.slot ?? slotToFire)(
    source.cadence,
    now.getTime(),
    last,
    row.created_at.getTime(),
  );
  if (slot === null) return false;
  const key = (triggersOf(services).decide?.slotKey ?? slotKey)(slot);
  const firing = await fireTrigger(services, row, key, { slot: new Date(slot).toISOString() }, (trx) =>
    moveSlot(trx, row, slot),
  );
  return firing !== null;
}

export async function tickTriggers(services: AppServices, signal: AbortSignal): Promise<TickResult> {
  const now = services.now();
  const rows = await triggersDb(services.db)
    .selectFrom('automation_triggers')
    .selectAll()
    .where('enabled', '=', true)
    .orderBy('created_at')
    .limit(2_000)
    .execute();
  let fired = 0;
  let checked = 0;
  for (const row of rows) {
    if (signal.aborted) break;
    const source = sourceOf(row);
    try {
      if (source.kind === 'schedule' && (await fireSchedule(services, row, now))) fired += 1;
      if (source.kind === 'monitor' && monitorDue(row, source.everySeconds, now)) {
        checked += 1;
        if (await checkMonitor(services, triggersOf(services).probes, row, source, signal)) fired += 1;
      }
    } catch (error) {
      services.log.warn({ err: error, triggerId: row.id }, 'triggers: a trigger could not be settled');
    }
  }
  return { fired, checked };
}
