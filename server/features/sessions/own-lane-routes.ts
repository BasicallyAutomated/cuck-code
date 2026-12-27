/**
 * over HTTP (2026-11-30: a lane only when the person asks), registered by the lanes
 * module:
 *
 *   POST /v1/code/projects/:projectId/sessions/:sessionId/lane   work: the chat's own lane (./own-lane.ts ›
 *                                                                `openOwnLane`), from its next turn
 *
 * Refused for a chat that is not this project's, one placed elsewhere (a paired peer's engine, the person's machine,
 * a worker lease) or answering now, and when git cannot make the lane; a chat with an open lane gets that one.
 */
import { laneSummarySchema } from '../../../src/api/worker/http/agents.ts';
import { notFound, validation } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { onWorkerLease } from './hosting.ts';
import { liveTurnsOf } from './live.ts';
import { openOwnLane } from './own-lane.ts';
import { ceilingOf } from './service.ts';
import { sessionsDb } from './store.ts';

export function ownLaneRoutes(routes: Routes, app: AppServices): void {
  routes.add('openCodeSessionLane', { response: laneSummarySchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'work');
    const row = await sessionsDb(ctx.db)
      .selectFrom('agent_sessions')
      .select(['id', 'title', 'project_id', 'parent_id', 'runs_on', 'tool_host'])
      .where('id', '=', path.sessionId)
      .executeTakeFirst();
    if (row?.project_id !== project.id || row.parent_id !== null) throw notFound('The chat');
    if (row.runs_on !== null || row.tool_host === 'client' || onWorkerLease(app, principal, row.id))
      throw validation('This chat runs on another machine, so it works where it is placed: no lane here.');
    if (liveTurnsOf(app).running(row.id) !== null)
      throw validation('This chat is answering now; ask for its lane once the reply has ended.');
    const made = await openOwnLane(app, principal, { id: row.id, title: row.title }, project, {
      mode: ceilingOf(principal).max,
      asked: 'chat',
    });
    if ('skipped' in made) throw validation(`No lane was made: ${made.skipped}.`);
    const { lanes } = await laneWorkspacesOf(app).lanes(project);
    const lane = (await lanes.list(project.id)).find((candidate) => candidate.id === made.lane.id);
    if (lane === undefined) throw notFound('The lane');
    return lane;
  });
}
