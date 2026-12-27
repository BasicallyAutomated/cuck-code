/**
 * Evaluations and learned routing (A4b.10; docs/architecture/evaluations.md). The rules: ./decide.ts, ./service.ts,
 * ./stats.ts; the run: ./job.ts over ./runner.ts and ./suite.ts.
 *
 *   job `evaluations.run`    queued by "Evaluate these models" (the changed ones) or "Run now", and by a chain or
 *                            ladder save only with EVALUATIONS_AUTO_RUN on (../models/module.ts › ./trigger.ts): the
 *                            suite for every model whose place changed (or that was asked for)
 *   listModelEvaluations     the suite, each model's standing, the newest runs (anyone in the organisation)
 *   runModelEvaluations      "Run now" or "Evaluate these models" (`changed`) (org.manage)
 *   acceptEvaluatedModel     trusts a held model again (org.manage)
 *   getRoutingStats          learned rates per entry and task kind, and where each kind starts (cost: org.manage)
 *
 * The sandbox folders live under PROJECTS_ROOT/server/.evaluations and are removed after each task.
 */
import path from 'node:path';
import {
  acceptEvaluatedModelRequestSchema,
  modelEvaluationsSchema,
  routingStatsQuerySchema,
  routingStatsSchema,
  runModelEvaluationsRequestSchema,
} from '../../../src/api/worker/http/evaluations.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { PermanentJobError } from '../../core/jobs/queue.ts';
import { parsePayload, runEvaluationJob } from './job.ts';
import { serverCanPay, serverEvalModel } from './model.ts';
import { folderSandboxes, type EvalSandboxPort } from './runner.ts';
import { acceptModel, listEvaluations, requestRun } from './service.ts';
import { routingStats } from './stats.ts';
import { STANDARD_SUITE } from './suite.ts';
import { EVALUATIONS_RUN_JOB } from './trigger.ts';
import { sandboxChoice } from '../sessions/local-sandbox.ts';
import { localSandboxes } from './sandboxes.ts';

export const evaluationsRoot = (services: AppServices): string =>
  path.resolve(services.config.PROJECTS_ROOT, 'server', '.evaluations');

/**
 * Where the tasks run (./sandboxes.ts): bubblewrap unless `LOCAL_SANDBOX=off` (or this machine cannot make one), then a
 * plain folder.
 */
async function evalSandboxes(services: AppServices): Promise<EvalSandboxPort> {
  const choice = await sandboxChoice(services.config.LOCAL_SANDBOX);
  if (choice.kind === 'sandboxed') return localSandboxes(evaluationsRoot(services), choice.tool);
  return folderSandboxes(evaluationsRoot(services));
}

export const evaluationsModule = defineModule({
  id: 'evaluations',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    // SQLite has one connection: no request transaction, so a handler's reads on the app's own handle
    // never wait behind it (L.7).
    const local = { db: 'system' } as const;
    const view = () => ({ autoRun: services.config.EVALUATIONS_AUTO_RUN, now: services.now() });
    routes.add('listModelEvaluations', { ...local, response: modelEvaluationsSchema }, ({ ctx }) =>
      listEvaluations(ctx.db, signedIn(ctx), view()),
    );
    routes.add(
      'runModelEvaluations',
      {
        ...local,
        body: runModelEvaluationsRequestSchema,
        response: modelEvaluationsSchema,
        rateLimit: { bucket: 'evaluations.run', limit: 20, windowSeconds: 3600 },
      },
      ({ body, ctx }) => requestRun(ctx.db, signedIn(ctx), view(), body),
    );
    routes.add(
      'acceptEvaluatedModel',
      { ...local, body: acceptEvaluatedModelRequestSchema, response: modelEvaluationsSchema },
      ({ body, ctx }) => acceptModel(ctx.db, signedIn(ctx), view(), body),
    );
    routes.add(
      'getRoutingStats',
      { ...local, query: routingStatsQuerySchema, response: routingStatsSchema },
      ({ query, ctx }) => routingStats(ctx.db, signedIn(ctx), query),
    );
  },
  jobs: (services) => ({
    [EVALUATIONS_RUN_JOB]: async (payload, context) => {
      const parsed = parsePayload(payload);
      if (parsed === null) throw new PermanentJobError('evaluations.run: the payload names no organisation and person');
      const outcomes = await runEvaluationJob(services, parsed, {
        canPay: serverCanPay(services),
        model: (owner) => serverEvalModel(services, owner),
        sandboxes: await evalSandboxes(services),
        suite: STANDARD_SUITE,
        signal: context.signal,
      });
      if (outcomes.length > 0)
        services.log.info(
          { orgId: parsed.orgId, models: outcomes.map((row) => `${row.modelId}:${row.verdict ?? 'failed'}`) },
          'evaluations: the suite ran',
        );
    },
  }),
});
