/**
 * The routes of a task's branch (A2b.10; contract src/api/contract/task-review.ts), registered by the lanes module:
 *
 *   GET  /v1/code/projects/:projectId/tasks/:taskId/review   read
 *   POST /v1/code/projects/:projectId/tasks/:taskId/branch   work
 *   POST /v1/code/projects/:projectId/tasks/:taskId/push     work: the remote must be in CODE_PUSH_REMOTES, the
 *                                                            credential a project secret by name (`deliver`)
 *
 * Kept apart from ./task-branches.ts so the service (and verify-lanes) never loads the HTTP schemas.
 */
import {
  openTaskBranchRequestSchema,
  pushTaskBranchRequestSchema,
  taskBranchPushSchema,
  taskReviewSchema,
} from '../../../src/api/worker/http/task-review.ts';
import { HttpError, notFound, validation } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { PushRefusal } from '../git/push.ts';
import { LaneError } from '../lanes/service.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { deliver } from '../project-secrets/service.ts';
import { TaskBranches } from './task-branches.ts';
import { gitRemoteGate } from '../governance/gates.ts';

function asHttp(error: unknown): never {
  if (error instanceof LaneError) {
    if (error.code === 'not_found') throw notFound('The task’s branch');
    throw validation(error.message);
  }
  if (error instanceof PushRefusal) throw new HttpError('validation', error.message);
  throw error;
}

async function branchesFor(services: AppServices, project: OpenProject): Promise<TaskBranches> {
  const { lanes, store } = await laneWorkspacesOf(services).lanes(project);
  return new TaskBranches({ lanes, store });
}

/** The three routes (the lanes module calls this from its `routes`). */
export function taskBranchRoutes(routes: Routes, app: AppServices): void {
  routes.add('getCodeTaskReview', { response: taskReviewSchema }, async ({ path, ctx }) => {
    const project = await openForCode(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'read');
    return (await branchesFor(app, project)).review(project.id, path.taskId).catch(asHttp);
  });
  routes.add(
    'openCodeTaskBranch',
    { body: openTaskBranchRequestSchema, response: taskReviewSchema },
    async ({ path, body, ctx }) => {
      const project = await openForCode(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'work');
      const branches = await branchesFor(app, project);
      await branches
        .open({
          projectId: project.id,
          taskId: path.taskId,
          title: body.title,
          session: null,
          claims: body.claims ?? [],
        })
        .catch(asHttp);
      return branches.review(project.id, path.taskId).catch(asHttp);
    },
  );
  routes.add(
    'pushCodeTaskBranch',
    { body: pushTaskBranchRequestSchema, response: taskBranchPushSchema, idempotent: false },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'work');
      const credential = {
        secret: body.credentialSecret,
        ...(body.username === undefined ? {} : { username: body.username }),
      };
      // A4b.4 / A4b.2: a blocked remote is refused before git runs; a push is on the project's data trail.
      // System handle: the row must survive a refusal's rollback; the project was opened with the person's rights.
      const governed = await gitRemoteGate(
        app.db,
        { orgId: principal.org?.id ?? null, userId: principal.userId },
        { projectId: project.id, remote: body.remote, branch: path.taskId },
        app.now,
      );
      const pushed = await (
        await branchesFor(app, project)
      )
        .push(
          project.id,
          path.taskId,
          { remote: body.remote, credential },
          {
            policy: { allowed: app.config.CODE_PUSH_REMOTES },
            secret: async (name) =>
              (await deliver({ db: ctx.db, services: ctx.services }, principal, project.id)).get(name) ?? null,
            log: (line) => {
              app.log.info({ projectId: project.id, taskId: path.taskId }, line);
            },
          },
        )
        .catch(async (error: unknown) => {
          await governed.done({ outcome: 'failed' });
          return asHttp(error);
        });
      await governed.done();
      return pushed;
    },
  );
}
