/**
 * Best-of-N over HTTP (A5.9), from src/api/contract/best-of-n.ts:
 *
 *   GET  /v1/code/projects/:projectId/best-of-n                       the project's runs, newest first (read)
 *   GET  /v1/code/projects/:projectId/best-of-n/:runId                one run (read)
 *   POST /v1/code/projects/:projectId/best-of-n                       open a run; its attempts start (work)
 *   POST …/best-of-n/:runId/attempts                                  one more attempt (work)
 *   POST …/best-of-n/:runId/attempts/:attemptId/verify                score an attempt once its agent stopped (work)
 *   POST …/best-of-n/:runId/pick                                      pick one the verifier agreed with (work)
 *
 * A read of the runs also cleans the picked runs whose grace period is over (the losers' trees and branches).
 * Each handler opens the project in a short tenant transaction of its own (`db: 'system'`), since a verify waits for
 * its attempt's turn to end and must not hold a transaction meanwhile; the store opens its own (./store-db.ts).
 * Removing it: delete this folder and its line in server/features/index.ts.
 */
import type { BestOfNRunCard } from '../../../src/api/contract/best-of-n.ts';
import {
  addBestOfNAttemptRequestSchema,
  bestOfNRunCardSchema,
  bestOfNRunListSchema,
  openBestOfNRunRequestSchema,
  pickBestOfNAttemptRequestSchema,
} from '../../../src/api/worker/http/best-of-n.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { recordRoutingOutcome } from '../evaluations/stats.ts';
import type { HandlerContext } from '../../core/http/routes.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { LaneError } from '../lanes/options.ts';
import { cardOf } from './rules.ts';
import type { BestOfNService } from './service.ts';
import { BestOfNError, type BestOfNRun } from './types.ts';
import { bestOfNFor } from './wiring.ts';
import { projectRowsCleanup } from '../code/project-rows.ts';

const writeLimit = { bucket: 'code.best-of-n.write', limit: 60, windowSeconds: 3600 } as const;

function asHttp(error: unknown): never {
  if (error instanceof BestOfNError) {
    if (error.code === 'not_found') throw notFound('The run or attempt');
    if (error.code === 'open' || error.code === 'stale' || error.code === 'closed') throw conflict(error.message);
    throw validation(error.message);
  }
  if (error instanceof LaneError) {
    if (error.code === 'not_found') throw notFound('The lane');
    throw error.code === 'stale' ? conflict(error.message) : validation(error.message);
  }
  throw error;
}

async function withService<T>(
  ctx: HandlerContext,
  projectId: string,
  need: 'read' | 'work',
  fn: (service: BestOfNService, project: OpenProject) => Promise<T>,
): Promise<T> {
  const principal = signedIn(ctx);
  const project = await ctx.tenant((db) => openForCode(db, ctx.services, principal, projectId, need));
  const service = await bestOfNFor(ctx.services, principal, project);
  try {
    return await fn(service, project);
  } catch (error) {
    return asHttp(error);
  }
}

/** A run of this project, or not found (an id from another project answers as if it did not exist). */
async function runCard(service: BestOfNService, projectId: string, runId: string): Promise<BestOfNRunCard> {
  const run = await service.get(runId);
  if (run.projectId !== projectId) throw notFound('The run');
  return cardOf(run);
}

/** Aborted when the client goes away before the answer was sent (a verify waits for its attempt's turn). */
function clientGone(ctx: HandlerContext): AbortSignal {
  const controller = new AbortController();
  ctx.reply.raw.once('close', () => {
    if (!ctx.reply.raw.writableFinished) controller.abort(new Error('the client went away'));
  });
  return controller.signal;
}

/**
 * A person's pick, as learned routing's evidence (A4b.10): the picked attempt's model did the task, and a person
 * accepted it (`accepted` in routing_outcomes; an attempt on the session's own model names none, and records none).
 * Only while the evaluations module runs; a failed write is logged and never undoes the pick.
 */
async function recordPick(app: AppServices, principal: Principal, run: BestOfNRun): Promise<void> {
  const picked = run.attempts.find((attempt) => attempt.id === run.pickedAttemptId);
  const org = principal.org;
  const modelId = picked?.approach.model ?? null;
  if (picked === undefined || modelId === null || org === null || !moduleRuns(app, 'evaluations')) return;
  await withTenant(app.db, { userId: principal.userId, orgId: org.id }, (db) =>
    recordRoutingOutcome(db, {
      orgId: org.id,
      taskId: picked.sessionId ?? picked.id,
      sessionId: picked.sessionId,
      modelId,
      entryId: null,
      taskKind: 'feature',
      outcome: 'accepted',
      at: app.now(),
    }),
  ).catch((error: unknown) => {
    app.log.warn({ err: error }, 'best-of-n: could not record the pick for learned routing');
  });
}

async function owned(service: BestOfNService, projectId: string, runId: string): Promise<void> {
  await runCard(service, projectId, runId);
}

/** Its rows of a project, let go of when the project is deleted and swept at boot for orphans (../code/project-rows.ts). */
const PROJECT_ROWS = projectRowsCleanup('best-of-n', [
  ['best_of_n_attempts', 'project_id'],
  ['best_of_n_runs', 'project_id'],
]);

export const bestOfNModule = defineModule({
  id: 'best-of-n',
  hooks: { releaseProject: PROJECT_ROWS.release },
  afterMigrate: PROJECT_ROWS.sweep,
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, app) {
    routes.add('listBestOfNRuns', { response: bestOfNRunListSchema, db: 'system' }, ({ path, ctx }) =>
      withService(ctx, path.projectId, 'read', async (service, project) => {
        await service.cleanupDue(project.id);
        const runs = await service.list(project.id);
        return { data: [...runs].reverse().map(cardOf) };
      }),
    );
    routes.add('getBestOfNRun', { response: bestOfNRunCardSchema, db: 'system' }, ({ path, ctx }) =>
      withService(ctx, path.projectId, 'read', async (service, project) => {
        await service.cleanupDue(project.id);
        return runCard(service, project.id, path.runId);
      }),
    );
    routes.add(
      'openBestOfNRun',
      { body: openBestOfNRunRequestSchema, response: bestOfNRunCardSchema, db: 'system', rateLimit: writeLimit },
      ({ path, body, ctx }) =>
        withService(ctx, path.projectId, 'work', async (service, project) =>
          cardOf(
            await service.open({
              projectId: project.id,
              task: body.task,
              reason: body.reason,
              approaches: body.approaches,
              ...(body.base === undefined ? {} : { base: body.base }),
              mode: body.mode,
              openedBy: null,
            }),
          ),
        ),
    );
    routes.add(
      'addBestOfNAttempt',
      { body: addBestOfNAttemptRequestSchema, response: bestOfNRunCardSchema, db: 'system', rateLimit: writeLimit },
      ({ path, body, ctx }) =>
        withService(ctx, path.projectId, 'work', async (service, project) => {
          await owned(service, project.id, path.runId);
          await service.addAttempt(path.runId, body.approach);
          return runCard(service, project.id, path.runId);
        }),
    );
    routes.add(
      'verifyBestOfNAttempt',
      { response: bestOfNRunCardSchema, db: 'system', rateLimit: writeLimit },
      ({ path, ctx }) =>
        withService(ctx, path.projectId, 'work', async (service, project) => {
          await owned(service, project.id, path.runId);
          return cardOf(await service.verify(path.runId, path.attemptId, clientGone(ctx)));
        }),
    );
    routes.add(
      'pickBestOfNAttempt',
      { body: pickBestOfNAttemptRequestSchema, response: bestOfNRunCardSchema, db: 'system', rateLimit: writeLimit },
      ({ path, body, ctx }) =>
        withService(ctx, path.projectId, 'work', async (service, project) => {
          await owned(service, project.id, path.runId);
          const by = signedIn(ctx).userId;
          const run =
            body.attemptId === null
              ? await service.pickRecommended(path.runId, by)
              : await service.pick(path.runId, body.attemptId, by);
          // A4b.10: a person's pick is an accepted outcome for the attempt's model (learned routing reads it).
          await recordPick(app, signedIn(ctx), run);
          return cardOf(run);
        }),
    );
  },
});
