/**
 * The morning brief (A2b.14; DESIGN § Harness ideas 18): a page and a notification each morning, per person, at their
 * local morning time: what finished overnight, what failed, what waits on them, what it cost.
 *
 *   getMorningBrief          the latest brief and the person's settings (own rows, row-level security)
 *   updateBriefPreferences   whether, the local hour and the time zone
 *   job `briefs.run`         makes every due brief; a tick every 5 minutes enqueues it (the dedupe key is the
 *                            slot; the brief row, unique per person and day, is the claim, so any number of
 *                            processes and any restart make exactly one)
 *
 * The page is src/features/attention/BriefPage.tsx; the notification opens it.
 */
import { briefPreferencesSchema, briefViewSchema } from '../../../src/api/worker/http/attention-inbox.ts';
import { signedIn } from '../../core/http/routes.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { getView, runDue, savePreferences } from './service.ts';

export const RUN_JOB = 'briefs.run';
const TICK_MS = 5 * 60_000;

/** Enqueues the run for this five-minute slot (what the tick does). */
export async function scheduleRun(services: AppServices): Promise<void> {
  const slot = Math.floor(services.now().getTime() / TICK_MS);
  await enqueue(services.db, RUN_JOB, {}, { dedupeKey: `briefs:${String(slot)}`, maxAttempts: 3 });
}

export const briefsModule = defineModule({
  id: 'briefs',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add('getMorningBrief', { response: briefViewSchema }, ({ ctx }) => getView(ctx.db));
    routes.add(
      'updateBriefPreferences',
      { body: briefPreferencesSchema, response: briefPreferencesSchema },
      ({ body, ctx }) => savePreferences(ctx.db, services, signedIn(ctx).userId, body),
    );
  },
  jobs: (services) => ({
    [RUN_JOB]: async () => {
      const outcome = await runDue(services);
      if (outcome.made > 0) services.log.info({ ...outcome }, 'briefs: morning briefs made');
    },
  }),
  http(app, services) {
    let tick: NodeJS.Timeout | undefined;
    app.addHook('onReady', () => {
      tick = setInterval(() => {
        scheduleRun(services).catch((error: unknown) => {
          services.log.warn({ err: error }, 'briefs: could not schedule the run');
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
