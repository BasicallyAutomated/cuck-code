/**
 * The triggers module (A2b.5, A2b.6): the server's own triggers (schedules, signed webhooks in, monitors) and their
 * outputs (a report, a notification, a task, a branch ready for review, a signed webhook out). A firing is a row and
 * a queued run (./fire.ts) that the work queue carries out AS the trigger's person (./executor.ts). The tick
 * (./tick.ts) runs when the server is ready and every `tickMs`; webhooks come in at ./inbound.ts; outgoing ones are
 * the `triggers.deliver` job (./outbound.ts). Docs: docs/architecture/automations.md.
 */
import * as z from 'zod';
import { defineModule } from '../../core/module.ts';
import { setRunExecutor } from '../work-queue/state.ts';
import { automationExecutor } from './executor.ts';
import { registerInboundHooks } from './inbound.ts';
import { DELIVER_JOB, deliverOnce } from './outbound.ts';
import { triggersRoutes } from './routes.ts';
import { triggersOf } from './state.ts';
import { tickTriggers } from './tick.ts';
import { projectRowsCleanup } from '../code/project-rows.ts';

const deliverPayload = z.object({ deliveryId: z.uuid() });

/** Its rows of a project, let go of when the project is deleted and swept at boot for orphans (../code/project-rows.ts). */
const PROJECT_ROWS = projectRowsCleanup('triggers', [['automation_outputs', 'project_id']]);

export const triggersModule = defineModule({
  id: 'triggers',
  hooks: { releaseProject: PROJECT_ROWS.release },
  afterMigrate: PROJECT_ROWS.sweep,
  migrations: new URL('./migrations/', import.meta.url),
  routes: triggersRoutes,
  jobs: (services) => ({
    [DELIVER_JOB]: async (payload) => {
      await deliverOnce(services, deliverPayload.parse(payload).deliveryId);
    },
  }),
  http(app, services) {
    setRunExecutor(services, 'automation_step', automationExecutor(services));
    registerInboundHooks(app, services);
    const stop = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    let running: Promise<unknown> | null = null;
    const tick = (): void => {
      running ??= tickTriggers(services, stop.signal)
        .catch((error: unknown) => {
          services.log.warn({ err: error }, 'triggers: the tick failed');
        })
        .finally(() => {
          running = null;
        });
    };
    app.addHook('onReady', () => {
      tick();
      timer = setInterval(tick, triggersOf(services).tickMs);
      timer.unref();
      return Promise.resolve();
    });
    app.addHook('preClose', async () => {
      clearInterval(timer);
      stop.abort();
      await running;
    });
  },
});
