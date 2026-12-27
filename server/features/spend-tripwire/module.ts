/**
 * The spend tripwire (A2b.13; DESIGN § Harness ideas 16): an organisation's AI spend jumping well above its normal
 * rate pauses every agent in it and tells its admins.
 *
 *   getSpendTripwire     armed, tripped or off; the rate now and the normal rate; the settings
 *   updateSpendTripwire  the settings (`org.manage`)
 *   resumeSpendTripwire  an admin lets the agents go on (`org.manage`)
 *   job `spendTripwire.check`  every minute (one job per minute slot across servers): every organisation that spent
 *                        in the last day is checked (./service.ts)
 *
 * The queue's park check is wrapped at build time (./park.ts), so a tripped organisation's queued work parks at its
 * claim. Docs: docs/architecture/supervisor.md.
 */
import { enqueue } from '../../core/jobs/queue.ts';
import { defineModule } from '../../core/module.ts';
import { configureWorkQueue, workQueueOf } from '../work-queue/state.ts';
import { withTripwireHold } from './park.ts';
import { tripwireRoutes } from './routes.ts';
import { checkAll } from './service.ts';

export const CHECK_JOB = 'spendTripwire.check';
const TICK_MS = 60_000;

export const spendTripwireModule = defineModule({
  id: 'spend-tripwire',
  migrations: new URL('./migrations/', import.meta.url),
  routes: tripwireRoutes,
  jobs: (services) => ({
    [CHECK_JOB]: async () => {
      const tripped = (await checkAll(services)).filter((result) => result.tripped);
      if (tripped.length > 0) services.log.warn({ tripped: tripped.length }, 'spend-tripwire: organisations paused');
    },
  }),
  http(app, services) {
    configureWorkQueue(services, { parkCheck: withTripwireHold(services, workQueueOf(services).parkCheck) });
    let tick: NodeJS.Timeout | undefined;
    app.addHook('onReady', () => {
      tick = setInterval(() => {
        const slot = Math.floor(services.now().getTime() / TICK_MS);
        enqueue(services.db, CHECK_JOB, {}, { dedupeKey: `spend-tripwire:${String(slot)}`, maxAttempts: 1 }).catch(
          (error: unknown) => {
            services.log.warn({ err: error }, 'spend-tripwire: could not schedule the check');
          },
        );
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
