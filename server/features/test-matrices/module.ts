/**
 * Test matrices' routes (A4.5), registered by the runs module (../runs/module.ts) because they are part of the runs
 * API (src/api/contract/runs.ts › Test matrices): reading a project's matrices is the project's read rule, starting
 * one or accepting a shot its work rule (../code/workspace.ts › openForCode). A matrix of a project you cannot see is
 * `not_found`.
 *
 * The machines it places on: the server host (its Playwright browsers, `LocalShooter`), as the fleet sees its
 * operating system, then every paired worker the request names (`workers`): a Sandbox lease there as the person
 * starting it, the project's branch synced in, the shot taken in that sandbox (./worker-shooter.ts). A target only a
 * worker fits is shot on that worker; one no machine fits is `unplaced`, with why.
 */
import { arch, platform } from 'node:os';
import path from 'node:path';
import {
  matrixImageSchema,
  matrixRunSchema,
  matrixRunsListSchema,
  startMatrixRequestSchema,
} from '../../../src/api/worker/http/runs.ts';
import { HttpError } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import type { MatrixRun, StartMatrixRequest } from '../../../src/api/contract/runs.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { hubCapabilities } from '../fleet/capability.ts';
import { HUB_MACHINE_ID } from '../fleet/service.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { machineSyncOf, machinesOf } from '../machines/module.ts';
import { actorFor } from '../machines/service.ts';
import { projectsRoot } from '../storage/module.ts';
import { FileBaselines } from './baselines.ts';
import { MatrixService, type MatrixPlace, type MatrixPlaceContext, type MatrixServiceDeps } from './service.ts';
import { LocalShooter } from './shooter.ts';
import { currentBranch, unavailablePlace, workerPlace } from './worker-shooter.ts';

const instances = new WeakMap<AppServices, MatrixService>();

/** The server host as a place to shoot (its browsers, the operating system it runs on). */
export function hubPlace(
  shooter: LocalShooter = new LocalShooter({ machineId: HUB_MACHINE_ID, machineName: 'server host' }),
) {
  return async (): Promise<readonly MatrixPlace[]> => [
    {
      machine: {
        id: shooter.machineId,
        name: shooter.machineName,
        online: true,
        capabilities: hubCapabilities({ os: platform(), arch: arch(), cores: 1, memoryBytes: 0, gpus: [] }),
        browsers: await shooter.browsers(),
      },
      shooter,
    },
  ];
}

/**
 * The places of one run: the server host's, then a place per worker the request names (./worker-shooter.ts), each
 * opened as the person who started it. `hub` is the server host's (a test narrows its browsers).
 */
export function serverPlaces(
  app: AppServices,
  hub: () => Promise<readonly MatrixPlace[]> = hubPlace(),
): (context: MatrixPlaceContext) => Promise<readonly MatrixPlace[]> {
  return async (context) => {
    const here = await hub();
    const workers = context.request.workers ?? [];
    if (workers.length === 0) return here;
    const machines = machinesOf(app);
    const sync = machineSyncOf(app);
    const actor = context.actor;
    if (machines === undefined || sync === undefined || actor === null)
      return [
        ...here,
        ...workers.map((worker) =>
          unavailablePlace(
            worker.machineId,
            actor === null ? 'no one to lease it as' : 'this server cannot reach paired machines',
          ),
        ),
      ];
    const placed = await Promise.all(
      workers.map((worker) =>
        workerPlace(
          { machines, sync, actor, matrixId: context.matrixId, name: context.request.name, source: context.source },
          worker,
        ),
      ),
    );
    return [...here, ...placed];
  };
}

export async function buildMatrixService(
  app: AppServices,
  overrides: Partial<MatrixServiceDeps> = {},
): Promise<MatrixService> {
  return new MatrixService({
    places: serverPlaces(app),
    baselines: new FileBaselines(path.join(await projectsRoot(app), 'matrices')),
    now: () => app.now().getTime(),
    ...overrides,
  });
}

export async function matricesOf(app: AppServices): Promise<MatrixService> {
  let service = instances.get(app);
  if (service === undefined) {
    service = await buildMatrixService(app);
    instances.set(app, service);
  }
  return service;
}

/** Replaces this server's matrix service (verify-test-matrices' mutant passes; never the server itself). */
export function installMatrixService(app: AppServices, service: MatrixService): void {
  instances.set(app, service);
}

export function closeMatrices(app: AppServices): Promise<void> {
  return instances.get(app)?.close() ?? Promise.resolve();
}

/**
 * Starts a matrix of `project` for `principal` (the route and start_test_matrix): with workers named, the project's
 * branch is what they sync.
 */
export async function startMatrixFor(
  app: AppServices,
  principal: Principal,
  project: OpenProject,
  request: StartMatrixRequest,
  sessionId: string | null,
): Promise<MatrixRun> {
  let source: MatrixPlaceContext['source'] = null;
  if ((request.workers ?? []).length > 0) {
    const branch = await currentBranch(project.dir);
    if (branch !== null) source = { git: await laneWorkspacesOf(app).git(project, null), branch };
  }
  return (await matricesOf(app)).start({
    projectId: project.id,
    root: project.dir,
    request,
    actor: actorFor(principal),
    sessionId,
    source,
  });
}

export function addMatrixRoutes(routes: Routes, app: AppServices): void {
  routes.add('listMatrices', { response: matrixRunsListSchema }, async ({ path: params, ctx }) => {
    await openForCode(ctx.db, app, signedIn(ctx), params.projectId, 'read');
    return { matrices: (await matricesOf(app)).list(params.projectId) };
  });
  routes.add(
    'startMatrix',
    {
      body: startMatrixRequestSchema,
      response: matrixRunSchema,
      rateLimit: { bucket: 'runs.matrix', limit: 30, windowSeconds: 3600 },
    },
    async ({ path: params, body, ctx }) => {
      const principal = signedIn(ctx);
      const project = await openForCode(ctx.db, app, principal, params.projectId, 'work');
      return startMatrixFor(app, principal, project, body, null);
    },
  );
  /** The matrix's service, once the project's own rule let the caller in (`check` runs it). */
  const owned = async (matrixId: string, check: (projectId: string) => Promise<unknown>): Promise<MatrixService> => {
    const service = await matricesOf(app);
    await check(service.projectOf(matrixId));
    return service;
  };
  routes.add('getMatrix', { response: matrixRunSchema }, async ({ path: params, ctx }) =>
    (await owned(params.matrixId, (id) => openForCode(ctx.db, app, signedIn(ctx), id, 'read'))).view(params.matrixId),
  );
  routes.add('getMatrixImage', { response: matrixImageSchema }, async ({ path: params, ctx }) => {
    const kind = params.kind;
    if (kind !== 'baseline' && kind !== 'current' && kind !== 'diff')
      throw new HttpError('not_found', 'No such image.');
    const service = await owned(params.matrixId, (id) => openForCode(ctx.db, app, signedIn(ctx), id, 'read'));
    return service.image(params.matrixId, params.cellId, kind);
  });
  routes.add('acceptMatrixCell', { response: matrixRunSchema }, async ({ path: params, ctx }) => {
    const service = await owned(params.matrixId, (id) => openForCode(ctx.db, app, signedIn(ctx), id, 'work'));
    return service.accept(params.matrixId, params.cellId);
  });
}
