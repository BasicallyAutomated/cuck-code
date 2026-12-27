/**
 * Scheduled and looping tasks (A5.5; DESIGN.md › Loops, custom harnesses and agent-designed workflows; both modes):
 *
 *   getCodeSchedules / createCodeSchedule / deleteCodeSchedule   a project's schedules (./rows.ts)
 *   getCodeSessionLoop / startCodeSessionLoop / stopCodeSessionLoop   `/loop` in a session (./loops.ts)
 *
 * The tick (./tick.ts) runs when the server is ready and every `tickMs`; a fired slot is a queued `automation_step`
 * (./store.ts) the work queue carries out AS the schedule's person (./executor.ts, which hands the triggers' own steps
 * to their executor: this module comes after the triggers). The schedule tools reach the runtime through its
 * `schedules` port (../sessions/service.ts, ./tool-port.ts). Docs: docs/architecture/schedules.md. Proof:
 * ./verify-schedules.test.ts (the registered module on SQLite).
 */
import { defineModule } from '../../core/module.ts';
import { setRunExecutor, workQueueOf } from '../work-queue/state.ts';
import { scheduleStepExecutor } from './executor.ts';
import { stopAllLoops } from './loops.ts';
import { schedulesRoutes } from './routes.ts';
import { schedulesOf } from './state.ts';
import { tickSchedulesNow } from './tick.ts';
import { projectRowsCleanup } from '../code/project-rows.ts';

/** Its rows of a project, let go of when the project is deleted and swept at boot for orphans (../code/project-rows.ts). */
const PROJECT_ROWS = projectRowsCleanup('schedules', [['code_schedule_runs', 'project_id']]);

export const schedulesModule = defineModule({
  id: 'schedules',
  hooks: { releaseProject: PROJECT_ROWS.release },
  afterMigrate: PROJECT_ROWS.sweep,
  migrations: new URL('./migrations/', import.meta.url),
  routes: schedulesRoutes,
  http(app, services) {
    const previous = workQueueOf(services).executors.get('automation_step');
    setRunExecutor(services, 'automation_step', scheduleStepExecutor(services, previous));
    const stop = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    let running: Promise<unknown> | null = null;
    const tick = (): void => {
      if (stop.signal.aborted) return;
      running ??= tickSchedulesNow(services)
        .catch((error: unknown) => {
          services.log.warn({ err: error }, 'schedules: the tick failed');
        })
        .finally(() => {
          running = null;
        });
    };
    app.addHook('onReady', () => {
      tick();
      timer = setInterval(tick, schedulesOf(services).tickMs);
      timer.unref();
      return Promise.resolve();
    });
    app.addHook('preClose', async () => {
      clearInterval(timer);
      stop.abort();
      await running;
      await stopAllLoops(services);
    });
  },
});
