/**
 * Firing a trigger (A2b.5, A2b.6): ONE row per event (`automation_firings`, unique on the trigger and the event's key:
 * a slot, a webhook id, a monitor's failing episode) and, in the same transaction, the queued run that carries it
 * out (./executor.ts). A second firing for the same event inserts nothing and queues nothing: that is how a slot
 * fires once across a restart and a replayed webhook id is refused. System scope: triggers fire without a request.
 */
import { randomUUID } from 'node:crypto';
import type { AppServices } from '../../core/module.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { triggersDb, type FiringRow, type TriggerRow, type TriggersDb } from './repo.ts';

export const START_STEP = 'start';
export const OUTPUTS_STEP = 'outputs';

export const runKeys = (firingId: string) => ({
  start: `firing:${firingId}:start`,
  turn: `firing:${firingId}:turn`,
  outputs: `firing:${firingId}:outputs`,
});

/** Fires `trigger` for `eventKey`; null when that event already fired (nothing is queued again). */
export async function fireTrigger(
  services: AppServices,
  trigger: TriggerRow,
  eventKey: string,
  detail: Readonly<Record<string, unknown>>,
  within?: (trx: TriggersDb) => Promise<boolean>,
): Promise<FiringRow | null> {
  const queue = workQueueOf(services).queue;
  return services.db
    .transaction()
    .execute(async (core) => {
      const trx = triggersDb(core);
      const now = services.now();
      const firing = await trx
        .insertInto('automation_firings')
        .values({
          id: randomUUID(),
          trigger_id: trigger.id,
          user_id: trigger.user_id,
          event_key: eventKey,
          detail: JSON.stringify(detail),
          session_id: null,
          fired_at: now,
        })
        .onConflict((conflict) => conflict.columns(['trigger_id', 'event_key']).doNothing())
        .returningAll()
        .executeTakeFirst();
      if (firing === undefined) return null;
      // The caller's own bookkeeping (a schedule's last slot, a monitor's state), or nothing fires.
      if (within !== undefined && !(await within(trx))) throw new FiringWithdrawn();
      await trx
        .updateTable('automation_triggers')
        .set({ last_fired_at: now, updated_at: now })
        .where('id', '=', trigger.id)
        .execute();
      await queue.enqueue(
        {
          owner: { userId: trigger.user_id, orgId: trigger.org_id },
          projectId: trigger.project_id,
          work: { kind: 'automation_step', automationRunId: firing.id, stepId: START_STEP },
          ledger: { kind: 'automationRun', projectId: trigger.project_id, runId: firing.id },
          budget: { maxCostUsd: null, maxWallMs: null },
          dedupeKey: runKeys(firing.id).start,
        },
        core,
      );
      return firing;
    })
    .catch((error: unknown) => {
      if (error instanceof FiringWithdrawn) return null;
      throw error;
    })
    .finally(() => {
      void workQueueOf(services).runner?.tick();
    });
}

/** Another server moved the trigger's bookkeeping first: this firing rolls back. */
class FiringWithdrawn extends Error {}
