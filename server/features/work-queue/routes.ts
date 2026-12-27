/**
 * The queue's endpoint (src/api/contract/automations.ts › resumeQueuedRun): a person resumes their OWN parked run,
 * through their row-level-security transaction (another person's run is not found). A run parked on its budget may
 * get a new cap with it; the worker checks the run again when it claims it, so a cap still too low parks it again.
 */
import { resumeQueuedRunRequestSchema } from '../../../src/api/worker/http/automations.ts';
import { queuedRunSchema } from '../../../src/api/worker/http/queue.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { json, workQueueDb } from './repo.ts';
import { workQueueOf } from './state.ts';
import { queuedRunView } from './view.ts';

export function workQueueRoutes(routes: Routes, services: AppServices): void {
  routes.add(
    'resumeQueuedRun',
    { body: resumeQueuedRunRequestSchema, response: queuedRunSchema },
    async ({ path, body, ctx }) => {
      signedIn(ctx);
      if (!isUuid(path.runId)) throw notFound('The run');
      const db = workQueueDb(ctx.db);
      const row = await db.selectFrom('work_runs').selectAll().where('id', '=', path.runId).executeTakeFirst();
      if (row === undefined) throw notFound('The run');
      if (row.state !== 'parked') throw conflict('That run is not waiting any more.');
      if (body.maxCostUsd !== undefined) {
        const budget = { ...json(row.budget), maxCostUsd: body.maxCostUsd };
        await db
          .updateTable('work_runs')
          .set({ budget: JSON.stringify(budget), updated_at: services.now() })
          .where('id', '=', row.id)
          .execute();
      }
      const resumed = await workQueueOf(services).queue.resume(row.id, ctx.db);
      if (resumed === null) throw conflict('That run is not waiting any more.');
      void workQueueOf(services).runner?.tick();
      return queuedRunView(resumed);
    },
  );
}
