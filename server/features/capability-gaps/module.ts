/**
 * Missing-tool reports (A5.14; DESIGN § Harness ideas 19). The rules: ./service.ts and ./rules.ts.
 *
 *   getCapabilityGaps          the admin read: the organisation's gaps and the latest weekly summary
 *   job `capability-gaps.weekly`   last week's summary; a tick every 15 minutes enqueues it once it is Monday 08:00
 *                              UTC or later and this week's summary is not made (the dedupe key is the week; the
 *                              summary row is the claim, so any number of processes may tick)
 *
 * Reports arrive from the agent tool (`createCapabilityGapsToolSet(capabilityGapSink(services, principal))`), not
 * from an endpoint: a person cannot file one, and nothing here can be written through HTTP. Both modes (L.7): in local
 * mode the one person reads their own reports and gets the weekly summary as an in-app notification.
 */
import { sql } from 'kysely';
import { capabilityGapsReportSchema } from '../../../src/api/worker/http/capability-gaps.ts';
import { signedIn } from '../../core/http/routes.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { gapsDb } from './repo.ts';
import { mondayOf } from './rules.ts';
import { listGaps, runWeekly } from './service.ts';

export const WEEKLY_JOB = 'capability-gaps.weekly';
/** The hour (UTC) on Monday after which the week's summary is made. */
export const SUMMARY_HOUR_UTC = 8;
const TICK_MS = 15 * 60_000;

/** Enqueues this week's summary when it is due and not made (what the tick does). */
export async function scheduleWeekly(services: AppServices): Promise<boolean> {
  const now = services.now();
  const monday = mondayOf(now);
  const sinceMonday = now.getTime() - new Date(`${monday}T00:00:00.000Z`).getTime();
  if (sinceMonday < SUMMARY_HOUR_UTC * 3_600_000) return false;
  const made = await gapsDb(services.db)
    .selectFrom('capability_gap_summaries')
    .select('id')
    .where('week_start', '=', monday)
    .executeTakeFirst();
  if (made !== undefined) return false;
  // A week with no gaps makes no summary row, so the week's finished job is the record that it ran: without it the
  // summary ran again on every tick, every 15 minutes, all week (overnight 2026-11-19). runWeekly is idempotent.
  const dedupeKey = `weekly:${monday}`;
  const ran = await sql<{ id: string }>`select id from jobs where type = ${WEEKLY_JOB} and dedupe_key = ${dedupeKey}
    and status = 'done' limit 1`.execute(services.db);
  if (ran.rows.length > 0) return false;
  await enqueue(services.db, WEEKLY_JOB, {}, { dedupeKey, maxAttempts: 3 });
  return true;
}

export const capabilityGapsModule = defineModule({
  id: 'capability-gaps',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes) {
    routes.add('getCapabilityGaps', { response: capabilityGapsReportSchema }, ({ ctx }) =>
      listGaps(ctx.db, signedIn(ctx)),
    );
  },
  jobs: (services) => ({
    [WEEKLY_JOB]: async () => {
      const outcome = await runWeekly(services);
      services.log.info({ ...outcome }, 'capability-gaps: the weekly summary ran');
    },
  }),
  http(app, services) {
    let tick: NodeJS.Timeout | undefined;
    app.addHook('onReady', () => {
      tick = setInterval(() => {
        scheduleWeekly(services).catch((error: unknown) => {
          services.log.warn({ err: error }, 'capability-gaps: could not schedule the weekly summary');
        });
      }, TICK_MS);
      tick.unref();
      return Promise.resolve();
    });
    app.addHook('preClose', () => {
      clearInterval(tick);
      return Promise.resolve();
    });
  },
});
