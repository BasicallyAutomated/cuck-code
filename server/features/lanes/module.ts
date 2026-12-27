/**
 * The lanes module (A2.21, A2.30): the lanes view and blame over HTTP, from src/api/contract/agents.ts.
 *
 *   GET /v1/code/projects/:projectId/lanes   every lane with ahead/behind its base (read from git, the project's
 *                                            sandbox on a server), test state, overlaps and merge readiness
 *   …/tasks/:taskId/{review,branch,push}       a branch per task, its review, an optional push (A2b.10,
 *                                            ../sessions/task-branch-routes.ts)
 *   POST …/lanes/:laneId/ready                Merge back: the lane joins the merge queue (./merge-back.ts)
 *   POST …/lanes/:laneId/discard              Discard: the lane ends unmerged; its chat works in the folder again
 *   POST …/sessions/:sessionId/lane           "Work in its own lane" for one chat (../sessions/own-lane-routes.ts)
 *   GET /v1/code/projects/:projectId/blame   who wrote a line, and the session whose transcript wrote it (the commit's
 *                                            `Cuck-Session` trailer)
 *
 *   ./service.ts, ./queue.ts, ./claims.ts, ./store.ts   lanes, the merge queue, path claims, the records
 *   ./workspace.ts                                     the per-app and per-project wiring
 *   ../git, ../coordination, ../test-runs              the git service, agents talking, background tests
 *
 * Both read: anyone who can open the project (A1.13's `read`). Removing it: delete this folder and its line in
 * server/features/index.ts (after the code module, whose projects and sandboxes it reads).
 */
import * as z from 'zod';
import { codeBlameSchema, laneListSchema, laneSummarySchema } from '../../../src/api/worker/http/agents.ts';
import { MAX_PAGE_LIMIT } from '../../../src/api/contract/index.ts';
import { pageQueryShape } from '../../../src/api/worker/schemas.ts';
import { HttpError, notFound, validation } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { ownLaneRoutes } from '../sessions/own-lane-routes.ts';
import { taskBranchRoutes } from '../sessions/task-branch-routes.ts';
import { GitServiceError } from '../git/errors.ts';
import { mergeBackOf } from './merge-back.ts';
import { LaneError } from './service.ts';
import { laneWorkspacesOf } from './workspace.ts';

const CLEANUP_EVERY_MS = 60 * 60 * 1000;

const pageQuery = z.object(pageQueryShape);

const blameQuery = z.object({
  path: z.string().min(1).max(1000),
  line: z.coerce.number().int().min(1).max(10_000_000),
  laneId: z.string().min(1).max(100).optional(),
});

function asHttp(error: unknown): never {
  if (error instanceof GitServiceError) {
    if (error.code === 'not_a_worktree') throw notFound('That tree');
    if (
      error.code === 'git_error' &&
      /no such path|has only \d+ lines?|no such file|not a git repository/i.test(error.details.stderr ?? '')
    ) {
      throw validation('git cannot blame that line here.');
    }
    throw new HttpError('validation', error.message);
  }
  throw error;
}

export const lanesModule = defineModule({
  id: 'lanes',
  // `cuck_lanes` (A2.21's lane records, devices D5): read once at ready, written behind (./store-db.ts).
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, app) {
    // The first `limit` lanes in creation order (a project holds a handful; no cursor, like the sessions list).
    routes.add('listCodeLanes', { query: pageQuery, response: laneListSchema }, async ({ path, query, ctx }) => {
      const project = await openForCode(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'read');
      const { lanes } = await laneWorkspacesOf(app).lanes(project);
      if (query.limit < 1) throw validation('The page limit must be at least 1.');
      const data = (await lanes.list(project.id)).slice(0, Math.min(query.limit, MAX_PAGE_LIMIT));
      return { data, prevCursor: null, nextCursor: null };
    });
    routes.add('getCodeBlame', { query: blameQuery, response: codeBlameSchema }, async ({ path, query, ctx }) => {
      const project = await openForCode(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'read');
      const { git, lanes } = await laneWorkspacesOf(app).lanes(project);
      let tree = project.dir;
      if (query.laneId !== undefined) {
        const lane = await lanes.get(query.laneId).catch(() => null);
        if (lane?.projectId !== project.id || lane.treeRemoved) throw notFound('The lane');
        tree = lane.tree.path;
      }
      try {
        const blame = await git.blame(tree, query.path, query.line);
        const zero = /^0+$/.test(blame.sha);
        return {
          path: query.path,
          line: query.line,
          commit: zero ? null : blame.sha,
          sessionId: blame.provenance.sessionId,
          model: blame.provenance.model,
          reviewer: blame.provenance.reviewer,
          laneId: blame.provenance.laneId,
          coAuthors: blame.provenance.coAuthors,
        };
      } catch (error) {
        return asHttp(error);
      }
    });
    // Merge back (./merge-back.ts): the person marks a lane ready; the queue merges it when its gate passes.
    routes.add('markCodeLaneReady', { response: laneSummarySchema }, async ({ path, ctx }) => {
      const project = await openForCode(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'work');
      try {
        await mergeBackOf(app).markReady(project, path.laneId);
      } catch (error) {
        if (error instanceof LaneError) {
          if (error.code === 'not_found') throw notFound('The lane');
          throw validation(error.message);
        }
        throw error;
      }
      const { lanes } = await laneWorkspacesOf(app).lanes(project);
      const lane = (await lanes.list(project.id)).find((candidate) => candidate.id === path.laneId);
      if (lane === undefined) throw notFound('The lane');
      return lane;
    });
    // Discard (./merge-back.ts): the person ends a lane without merging it; its chat works in the folder again.
    routes.add('discardCodeLane', { response: laneSummarySchema }, async ({ path, ctx }) => {
      const project = await openForCode(ctx.db, ctx.services, signedIn(ctx), path.projectId, 'work');
      try {
        await mergeBackOf(app).discard(project, path.laneId);
      } catch (error) {
        if (error instanceof LaneError) {
          if (error.code === 'not_found') throw notFound('The lane');
          throw validation(error.message);
        }
        throw error;
      }
      const { lanes } = await laneWorkspacesOf(app).lanes(project);
      const lane = (await lanes.list(project.id)).find((candidate) => candidate.id === path.laneId);
      if (lane === undefined) throw notFound('The lane');
      return lane;
    });
    // "Work in its own lane" for one chat (../sessions/own-lane-routes.ts).
    ownLaneRoutes(routes, app);
    // A branch per task, its review and an optional push (A2b.10).
    taskBranchRoutes(routes, app);
  },
  http(fastify, app) {
    // Cleanup of ended lanes' trees (§ Lanes › Limits): hourly; their branches stay.
    let timer: ReturnType<typeof setInterval> | undefined;
    // The lane records, read before any request can hold SQLite's one connection (./store-db.ts).
    fastify.addHook('onReady', () => laneWorkspacesOf(app).load());
    fastify.addHook('onReady', () => {
      timer = setInterval(() => {
        void laneWorkspacesOf(app).cleanup();
      }, CLEANUP_EVERY_MS);
      timer.unref();
      return Promise.resolve();
    });
    // Lanes waiting on the project folder are tried again every so often (and at each turn's end).
    fastify.addHook('onReady', () => {
      mergeBackOf(app).start();
      return Promise.resolve();
    });
    fastify.addHook('preClose', async () => {
      if (timer !== undefined) clearInterval(timer);
      await mergeBackOf(app).stop();
      await laneWorkspacesOf(app).store.flush();
    });
  },
});
