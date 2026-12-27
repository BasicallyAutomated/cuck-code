/**
 * The progress board module (A2b.18): one page per ledger-style plan file, over HTTP from src/api/contract/progress.ts.
 *
 *   GET  /v1/code/projects/:projectId/progress          the plan files and the chosen plan's board (read)
 *   POST /v1/code/projects/:projectId/progress/answers  answer a batched question and write it into the plan (work)
 *
 *   ./ledger.ts      the plan file as data (lines, waves, phases)       ./blockers.ts   what a line waits on
 *   ./board.ts       counts, lanes, blocked lines, questions (pure)     ./writeback.ts  an answer written into the plan
 *   ./service.ts     the two operations over a `ProgressSource`         ./source.ts     the real source for a request
 *
 * It reads the lanes, attention, machines, queue and sessions modules and edits none of them: an answer goes through
 * the attention module's own `answerBatchQuestion`. The agent tool is `get_plan_progress`
 * (packages/agent-runtime/src/tools/progress), over `progressToolPort`. Removing it: delete this folder and its line
 * in server/features/index.ts.
 */
import {
  answerProgressQuestionRequestSchema,
  progressQuerySchema,
  progressViewSchema,
} from '../../../src/api/worker/http/progress.ts';
import { signedIn } from '../../core/http/routes.ts';
import { HttpError } from '../../core/errors.ts';
import { defineModule } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { answerProgressQuestion, progressView } from './service.ts';
import { progressSource } from './source.ts';

const unavailable = (): HttpError => new HttpError('unavailable', 'This server opens no harness host for projects.');

export const progressModule = defineModule({
  id: 'progress',
  routes(routes, app) {
    // SQLite has one connection: no request transaction, so a handler's reads on the app's own handle
    // never wait behind it (L.7).
    const local = { db: 'system' } as const;
    routes.add(
      'getCodeProgress',
      { ...local, query: progressQuerySchema, response: progressViewSchema },
      async ({ path, query, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'read');
        const source = progressSource(app, ctx.db, principal, project, 'read');
        // A server with no harness host (a test's) has no files to read: an empty page, never an error.
        return source === null ? { plans: [], board: null } : progressView(source, query.plan);
      },
    );
    routes.add(
      'answerCodeProgressQuestion',
      { ...local, body: answerProgressQuestionRequestSchema, response: progressViewSchema },
      async ({ path, body, ctx }) => {
        const principal = signedIn(ctx);
        const project = await openForCode(ctx.db, ctx.services, principal, path.projectId, 'work');
        const source = progressSource(app, ctx.db, principal, project, 'work');
        if (source === null) throw unavailable();
        return answerProgressQuestion(source, body);
      },
    );
  },
});
