/**
 * The dependency watch (A5.12; DESIGN.md › Harness ideas › Working unattended 13; both modes): one automation per
 * project on its own schedule (a `dependency_watch` schedule, ../schedules, whose runs this module carries out:
 * `setScheduleAction`), the upgrade branch as a lane (./branches.ts), the definition of done on it as background test
 * jobs (./verifier.ts), and the offer (./run.ts). Docs: docs/architecture/dependency-watch.md. Proof:
 * ./verify-dependency-watch.test.ts (the registered module on SQLite, a real branch and a real test job).
 */
import { defineModule } from '../../core/module.ts';
import { setScheduleAction } from '../schedules/state.ts';
import { dependencyWatchRoutes } from './routes.ts';
import { runWatchFor } from './run.ts';

export const dependencyWatchModule = defineModule({
  id: 'dependency-watch',
  migrations: new URL('./migrations/', import.meta.url),
  routes: dependencyWatchRoutes,
  http(_app, services) {
    setScheduleAction(services, 'dependency_watch', async (context, schedule) => {
      await runWatchFor(services, context.principal, schedule.project_id, context.signal);
    });
  },
});
