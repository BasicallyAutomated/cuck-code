/**
 * The supervisor (A2b.8; DESIGN § The supervisor: a goal checker for agents): is each running agent making progress
 * on its goal? Every minute (one pass per minute slot across servers) and on an event for one session
 * (`superviseSessionNow`), every watched session, subagent and queued run is checked mechanically, the cheap model
 * judges running sessions every 10–15 minutes, and the ladder takes at most one step per target: nudge → restart
 * from the checkpoint → a stronger model → pause → reassign or notify. Each step is written on the session
 * (`supervisor_events`) and filed in the attention inbox.
 *
 *   getCodeSupervisor              a project's watched agents, its latest steps and its thresholds
 *   updateCodeSupervisorThresholds the project's (`projects.manage`) or the organisation's (`org.manage`)
 *   job `supervisor.pass`          the minute's pass
 *
 * The queue's park check is wrapped at build time (./hold.ts), so a paused target's queued work parks at its claim.
 * Docs: docs/architecture/supervisor.md.
 */
import { enqueue } from '../../core/jobs/queue.ts';
import { orphanedProjectIds, removeProjectRows, removedAnswer, type ProjectTable } from '../code/project-rows.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { configureWorkQueue, workQueueOf } from '../work-queue/state.ts';
import { withSupervisorHold } from './hold.ts';
import { supervisorRoutes } from './routes.ts';
import { supervise, type PassReport } from './service.ts';

export const PASS_JOB = 'supervisor.pass';
const TICK_MS = 60_000;

/** Checks one session at once (what another module calls when something happens to it). */
export function superviseSessionNow(services: AppServices, sessionId: string): Promise<PassReport> {
  return supervise(services, { sessionId });
}

/** Its tables that name a project: let go of when the project is deleted, and swept at boot for orphans. */
const SUPERVISOR_PROJECT_TABLES: readonly ProjectTable[] = [
  ['supervisor_events', 'project_id'],
  ['supervisor_targets', 'project_id'],
  ['supervisor_thresholds', 'project_id'],
];

export const supervisorModule = defineModule({
  id: 'supervisor',
  migrations: new URL('./migrations/', import.meta.url),
  hooks: {
    releaseProject: async (projectId, services) =>
      removedAnswer('supervisor', await removeProjectRows(services.db, SUPERVISOR_PROJECT_TABLES, [projectId])),
  },
  afterMigrate: async (services) => {
    const orphans = await orphanedProjectIds(services.db, SUPERVISOR_PROJECT_TABLES);
    if (orphans.length === 0) return;
    const removed = await removeProjectRows(services.db, SUPERVISOR_PROJECT_TABLES, orphans);
    services.log.info({ module: 'supervisor', projects: orphans.length, removed }, 'removed rows of deleted projects');
  },
  routes: supervisorRoutes,
  jobs: (services) => ({
    [PASS_JOB]: async () => {
      const report = await supervise(services);
      if (report.steps.length > 0) services.log.info({ steps: report.steps.length }, 'supervisor: steps taken');
    },
  }),
  http(app, services) {
    configureWorkQueue(services, { parkCheck: withSupervisorHold(services, workQueueOf(services).parkCheck) });
    let tick: NodeJS.Timeout | undefined;
    app.addHook('onReady', () => {
      tick = setInterval(() => {
        const slot = Math.floor(services.now().getTime() / TICK_MS);
        enqueue(services.db, PASS_JOB, {}, { dedupeKey: `supervisor:${String(slot)}`, maxAttempts: 1 }).catch(
          (error: unknown) => {
            services.log.warn({ err: error }, 'supervisor: could not schedule the pass');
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
