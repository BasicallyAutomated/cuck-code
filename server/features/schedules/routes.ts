/**
 * The Schedules endpoints (src/api/contract/schedules.ts): a project's schedules and their fired runs through the
 * person's row-level-security transaction, and the session's `/loop` (./loops.ts). Making a schedule needs the right
 * to change the project (./rows.ts). The loop endpoints run on the system handle (`db: 'system'`): a loop's turns
 * open their own transactions, which a request transaction would hold SQLite's one connection against.
 */
import {
  codeScheduleSchema,
  codeSchedulesSchema,
  codeSessionLoopSchema,
  createCodeScheduleRequestSchema,
  startCodeLoopRequestSchema,
} from '../../../src/api/worker/http/schedules.ts';
import { listCodeSessionTimersResultSchema } from '../../../src/api/worker/http/code.ts';
import { nullSchema } from '../../../src/api/worker/schemas.ts';
import { notFound } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { sessionFor } from '../sessions/service.ts';
import { scheduleView } from './repo.ts';
import { createScheduleRow, listSchedules, removeScheduleOrThrow } from './rows.ts';
import { loopView, startLoop, stopLoop } from './loops.ts';
import { cancelTimer, listTimers } from './timers.ts';

const writeLimit = { bucket: 'code.schedules.write', limit: 240, windowSeconds: 3600 } as const;
const OWN_TRANSACTIONS = 'system' as const;

export function schedulesRoutes(routes: Routes, services: AppServices): void {
  // A chat's timers (./timers.ts): its person sees them in the chat's settings and cancels one there.
  routes.add(
    'listCodeSessionTimers',
    { db: OWN_TRANSACTIONS, response: listCodeSessionTimersResultSchema },
    async ({ path, ctx }) => {
      await sessionFor(services, signedIn(ctx), path.sessionId);
      return { timers: await listTimers(services, path.sessionId) };
    },
  );
  routes.add(
    'cancelCodeSessionTimer',
    { db: OWN_TRANSACTIONS, response: listCodeSessionTimersResultSchema, rateLimit: writeLimit },
    async ({ path, ctx }) => {
      await sessionFor(services, signedIn(ctx), path.sessionId);
      if (!(await cancelTimer(services, path.sessionId, path.timerId))) throw notFound('The running timer');
      return { timers: await listTimers(services, path.sessionId) };
    },
  );

  routes.add('getCodeSchedules', { response: codeSchedulesSchema }, ({ path, ctx }) =>
    listSchedules(services, ctx.db, signedIn(ctx), path.projectId),
  );

  routes.add(
    'createCodeSchedule',
    { body: createCodeScheduleRequestSchema, response: codeScheduleSchema, rateLimit: writeLimit },
    async ({ path, body, ctx }) =>
      scheduleView(
        await createScheduleRow(services, ctx.db, signedIn(ctx), path.projectId, {
          kind: 'prompt',
          prompt: body.prompt,
          cron: body.cron,
          utcOffsetMinutes: body.utcOffsetMinutes ?? 0,
          businessHours: body.businessHours ?? null,
          maxRuns: body.maxRuns ?? null,
          mode: body.mode ?? 'plan',
        }),
      ),
  );

  routes.add('deleteCodeSchedule', { response: nullSchema, rateLimit: writeLimit }, async ({ path, ctx }) => {
    await removeScheduleOrThrow(ctx.db, signedIn(ctx), path.scheduleId);
    return null;
  });

  routes.add('getCodeSessionLoop', { db: OWN_TRANSACTIONS, response: codeSessionLoopSchema }, async ({ path, ctx }) => {
    await sessionFor(services, signedIn(ctx), path.sessionId);
    return loopView(services, path.sessionId);
  });

  routes.add(
    'startCodeSessionLoop',
    { db: OWN_TRANSACTIONS, body: startCodeLoopRequestSchema, response: codeSessionLoopSchema, rateLimit: writeLimit },
    ({ path, body, ctx }) => startLoop(services, signedIn(ctx), path.sessionId, body.text),
  );

  routes.add('stopCodeSessionLoop', { db: OWN_TRANSACTIONS, response: codeSessionLoopSchema }, ({ path, ctx }) =>
    stopLoop(services, signedIn(ctx), path.sessionId),
  );
}
