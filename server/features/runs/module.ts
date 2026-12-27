/**
 * The runs module (ledger A4.1; src/api/contract/runs.ts): multi-machine runs over the server host's sandboxes and
 * the paired workers. Who may do what is the project's own rule (../code/workspace.ts › openForCode): anyone who can
 * see the project reads its runs, someone who may work in it starts and stops them; a run's worker roles are leases
 * as that person, so the machine rules decide where they may run (./worker-host.ts). A run of a project you cannot
 * see is `not_found`.
 *
 * Other modules reach the service through `runsOf(services)` (the agent's tools: ./tool-access.ts).
 *
 * Removing it: delete this folder, its line in server/features/index.ts and src/api/contract/runs.ts.
 */
import { randomUUID } from 'node:crypto';
import {
  runArtifactContentSchema,
  runSchema,
  runsListSchema,
  startRunRequestSchema,
} from '../../../src/api/worker/http/runs.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { FleetPlacement } from '../fleet/placement.ts';
import { fleetOf } from '../fleet/module.ts';
import { HUB_MACHINE_ID } from '../fleet/service.ts';
import { machinesOf } from '../machines/module.ts';
import { sandboxesOf } from '../sandboxes/module.ts';
import { projectsRoot } from '../storage/module.ts';
import { HubRoleHosts } from './hub-host.ts';
import { RoutedRoleHosts } from './hosts.ts';
import { RunOrchestrator } from './orchestrator.ts';
import { fleetRunPlacement } from './placement.ts';
import { localRunProblem, noteListening } from './own-guard.ts';
import { RunsService } from './service.ts';
import { DEFAULT_ROLE_RESOURCES } from './types.ts';
import { runSendTrail } from './trail.ts';
import { WorkerRoleHosts } from './worker-host.ts';
import { addMatrixRoutes, closeMatrices } from '../test-matrices/module.ts';

const instances = new WeakMap<AppServices, { service: RunsService | null; closed: boolean }>();

/** Builds the service on first use: the sandboxes, fleet and machines it runs over are ready by then. */
export async function runsOf(app: AppServices): Promise<RunsService> {
  const entry = instances.get(app);
  if (entry === undefined || entry.closed) throw new HttpError('unavailable', 'Runs are not ready yet.');
  entry.service ??= await buildRunsService(app);
  return entry.service;
}

/**
 * The runs service over this server's sandboxes, fleet and machines. `Orchestrator` and `Hub` are seams for
 * verify-runs' mutants (server/features/runs/verify/mutants.ts), installed with `installRunsService`; the server uses
 * the real ones.
 */
export async function buildRunsService(
  app: AppServices,
  Orchestrator: typeof RunOrchestrator = RunOrchestrator,
  Hub: typeof HubRoleHosts = HubRoleHosts,
): Promise<RunsService> {
  const sandboxes = sandboxesOf(app);
  const fleet = fleetOf(app);
  const machines = machinesOf(app);
  const runnerId = app.config.CODE_RUNNER_ID ?? app.config.FLEET_HUB_RUNNER_ID;
  const hub =
    sandboxes === undefined || runnerId === undefined
      ? null
      : new Hub({
          sandboxes,
          runnerId,
          profile: app.config.CODE_SANDBOX_PROFILE,
          projectsRoot: await projectsRoot(app),
          machineName: 'server host',
        });
  const workers =
    machines === undefined
      ? null
      : new WorkerRoleHosts({
          machines,
          limits: { memoryBytes: DEFAULT_ROLE_RESOURCES.memoryBytes, cores: DEFAULT_ROLE_RESOURCES.cpus },
          trail: runSendTrail(app),
        });
  const now = () => app.now().getTime();
  const placement =
    fleet === undefined
      ? null
      : fleetRunPlacement({
          // The run holds its roles' requests itself; the caller's view of the board is not what decides here.
          placement: new FleetPlacement(fleet, { userId: 'runs', fleetAdmin: true }, randomUUID),
          // A machine the board can place on: the server host, or one with an engine reporting its numbers. A local
          // mode worker is on the board for its card only (no numbers outside a lease: ../machines/module.ts), so its
          // roles are counted by their leases, as a server-mode worker's are.
          knows: (machineId) =>
            fleet.machines().some((machine) => machine.id === machineId && (machine.isHub || machine.engine !== null)),
          hubMachineId: HUB_MACHINE_ID,
          now,
        });
  return new RunsService({
    orchestrator: new Orchestrator({ hosts: new RoutedRoleHosts(hub, workers), placement, now, pollMs: 500 }),
    now,
  });
}

/** Replaces this server's runs service (verify-runs' mutant passes; never the server itself). */
export function installRunsService(app: AppServices, service: RunsService): void {
  const entry = instances.get(app);
  if (entry === undefined) throw new Error('the runs module is not ready');
  entry.service = service;
}

/** The run `runId` for `principal`, after the project's own check; one of another's project is `not_found`. */
export async function runFor(
  db: Kysely<CoreTables>,
  app: AppServices,
  principal: Principal,
  runId: string,
  need: 'read' | 'work',
): Promise<{ readonly service: RunsService; readonly runId: string }> {
  const service = await runsOf(app);
  const record = service.record(runId);
  if (record === undefined) throw new HttpError('not_found', 'No such run.');
  await openForCode(db, app, principal, record.projectId, need);
  return { service, runId };
}

/** Whether the run's person is one of this app's admins (accounts phase 5: every machine theirs; else only their assigned ones). */
export const serverAdminOf = (principal: Principal): boolean => isServerAdmin(principal);

/**
 * A run's project is read and its leases ended on the system handle (L.8): on SQLite the request's transaction holds
 * the one writer, and Stop waits for a teardown that writes (the lease ends), so a request transaction would wait on
 * itself. `openForCode` still decides.
 */
const dbOf = (_app: AppServices): 'system' | 'tenant' => 'system';

export const runsModule = defineModule({
  id: 'runs',
  routes(routes, app) {
    const db = dbOf(app);
    routes.add('listRuns', { db, response: runsListSchema }, async ({ path, ctx }) => {
      await openForCode(ctx.db, app, signedIn(ctx), path.projectId, 'read');
      return { runs: (await runsOf(app)).list(path.projectId) };
    });
    routes.add(
      'startRun',
      {
        db,
        body: startRunRequestSchema,
        response: runSchema,
        rateLimit: { bucket: 'runs.start', limit: 30, windowSeconds: 3600 },
      },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, app, principal, path.projectId, 'work');
        // This app's own ports and storage are never a run's (./own-guard.ts; local mode).
        const own = await localRunProblem(app, body);
        if (own !== null) throw new HttpError('validation', own);
        return (await runsOf(app)).start({
          projectId: project.id,
          userId: principal.userId,
          serverAdmin: serverAdminOf(principal),
          sourceDir: project.dir,
          request: {
            name: body.name,
            roles: body.roles,
            timeoutSeconds: body.timeoutSeconds,
            ...(body.readinessSeconds === undefined ? {} : { readinessSeconds: body.readinessSeconds }),
            ...(body.network === undefined ? {} : { network: body.network }),
            sessionId: null,
          },
        });
      },
    );
    routes.add('getRun', { db, response: runSchema }, async ({ path, ctx }) => {
      const { service, runId } = await runFor(ctx.db, app, signedIn(ctx), path.runId, 'read');
      return service.view(runId);
    });
    routes.add('stopRun', { db, response: runSchema }, async ({ path, ctx }) => {
      const { service, runId } = await runFor(ctx.db, app, signedIn(ctx), path.runId, 'work');
      return service.stop(runId);
    });
    routes.add('getRunArtifact', { db, response: runArtifactContentSchema }, async ({ path, ctx }) => {
      const { service, runId } = await runFor(ctx.db, app, signedIn(ctx), path.runId, 'read');
      return service.artifact(runId, path.artifactId);
    });
    // Test matrices (A4.5) are part of the runs API.
    addMatrixRoutes(routes, app);
  },
  http(fastify, app) {
    fastify.addHook('onReady', () => {
      instances.set(app, { service: null, closed: false });
      return Promise.resolve();
    });
    // The engine's own port, once it has one (PORT=0 picks it at launch): a run never takes or names it.
    fastify.addHook('onListen', () => {
      const address = fastify.server.address();
      if (typeof address === 'object' && address !== null) noteListening(app, address.port);
      return Promise.resolve();
    });
    // Before the sandboxes and machines go: every run still going is stopped and torn down.
    fastify.addHook('preClose', async () => {
      const entry = instances.get(app);
      if (entry === undefined) return;
      entry.closed = true;
      await entry.service?.close();
      await closeMatrices(app);
    });
  },
});
