/**
 * The schedules' database store (A5.5, both dialects) and the sink over the durable queue (A2b.1). The tick runs in
 * system scope (it settles every person's schedules; each run is queued AS its person). Each schedule's claim, its
 * `code_schedule_runs` row and its queued run commit in ONE transaction (`within`): a slot is never claimed without
 * its run, nor queued without its claim. The queued run is an `automation_step` (./executor.ts) keyed by the slot, so
 * enqueueing the same slot again answers the run already there.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { workQueueOf } from '../work-queue/state.ts';
import { defOf, schedulesDb, type SchedulesDb } from './repo.ts';
import type { ScheduleDeps, ScheduleRunSink, ScheduleScope, ScheduleStore } from './service.ts';

/** The step a schedule's queued run carries (./executor.ts tells its runs from the triggers' by it). */
export const SCHEDULE_STEP = 'schedule-start';
export const scheduleTurnKey = (runId: string): string => `schedule-run:${runId}:turn`;
const TICK_LIMIT = 2_000;

/** The rows a tick reads and claims, through `db` (a transaction or the app's handle). */
export function dbScheduleStore(db: SchedulesDb, now: () => Date): ScheduleStore {
  return {
    async all() {
      const rows = await db
        .selectFrom('code_schedules')
        .selectAll()
        .where('enabled', '=', true)
        .orderBy('created_at')
        .limit(TICK_LIMIT)
        .execute();
      return rows.map(defOf);
    },
    insert: () => Promise.reject(new Error('schedules are made through the routes (./routes.ts)')),
    async remove(id, ownerId) {
      const gone = await db.deleteFrom('code_schedules').where('id', '=', id).where('user_id', '=', ownerId).execute();
      return gone.some((result) => result.numDeletedRows > 0n);
    },
    async claim(id, expected, slot) {
      let query = db
        .updateTable('code_schedules')
        .set((eb) => ({ last_slot: slot, runs: eb('runs', '+', 1), updated_at: now() }))
        .where('id', '=', id);
      query = expected === null ? query.where('last_slot', 'is', null) : query.where('last_slot', '=', expected);
      return (await query.executeTakeFirst()).numUpdatedRows > 0n;
    },
    async disable(id) {
      await db.updateTable('code_schedules').set({ enabled: false, updated_at: now() }).where('id', '=', id).execute();
    },
  };
}

/** The sink inside `trx`: the run's row, then its queued run (the same transaction as the claim). */
export function queueScheduleSink(services: AppServices, trx: Kysely<CoreTables>): ScheduleRunSink {
  return {
    async enqueue(run) {
      const db = schedulesDb(trx);
      const schedule = await db
        .selectFrom('code_schedules')
        .select(['org_id'])
        .where('id', '=', run.scheduleId)
        .executeTakeFirstOrThrow();
      const id = randomUUID();
      await db
        .insertInto('code_schedule_runs')
        .values({
          id,
          schedule_id: run.scheduleId,
          user_id: run.ownerId,
          project_id: run.projectId,
          slot: run.slot,
          session_id: null,
          fired_at: services.now(),
        })
        .execute();
      await workQueueOf(services).queue.enqueue(
        {
          owner: { userId: run.ownerId, orgId: schedule.org_id },
          projectId: run.projectId,
          work: { kind: 'automation_step', automationRunId: id, stepId: SCHEDULE_STEP },
          ledger: { kind: 'automationRun', projectId: run.projectId, runId: id },
          budget: { maxCostUsd: null, maxWallMs: null },
          dedupeKey: run.key,
        },
        trx,
      );
    },
  };
}

/** The tick's dependencies over the app's database: one transaction per schedule. */
export function scheduleDeps(services: AppServices, decide?: ScheduleDeps['decide']): ScheduleDeps {
  const now = (): Date => services.now();
  return {
    store: dbScheduleStore(schedulesDb(services.db), now),
    sink: queueScheduleSink(services, services.db),
    within: <T>(work: (scope: ScheduleScope) => Promise<T>): Promise<T> =>
      services.db
        .transaction()
        .execute((trx) =>
          work({ store: dbScheduleStore(schedulesDb(trx), now), sink: queueScheduleSink(services, trx) }),
        ),
    ...(decide === undefined ? {} : { decide }),
  };
}
