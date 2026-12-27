/**
 * The Dependency watch endpoints (src/api/contract/dependency-watch.ts): the project's watch (its schedule and its
 * offers), switching it on or off (on makes its `dependency_watch` schedule, ../schedules; off removes it), and a check
 * now. The run endpoint uses the system handle (`db: 'system'`): it runs git, test jobs and its own transactions.
 */
import type { Kysely } from 'kysely';
import type { CodeDependencyWatch } from '../../../src/api/contract/index.ts';
import {
  codeDependencyWatchSchema,
  setCodeDependencyWatchRequestSchema,
} from '../../../src/api/worker/http/dependency-watch.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { createScheduleRow, removeSchedule } from '../schedules/rows.ts';
import { dependencyWatchDb, offerView } from './repo.ts';
import { runWatchFor } from './run.ts';

export const DEFAULT_WATCH_CRON = '0 6 * * *';
export const WATCH_PROMPT = 'Check the project’s dependencies for advisories and new releases.';
const writeLimit = { bucket: 'code.dependency-watch.write', limit: 120, windowSeconds: 3600 } as const;
const OFFERS_LISTED = 50;

export async function watchView(
  services: AppServices,
  db: Kysely<CoreTables>,
  principal: Principal,
  projectId: string,
): Promise<CodeDependencyWatch> {
  await openForCode(db, services, principal, projectId, 'read');
  const tables = dependencyWatchDb(db);
  const schedule = await tables
    .selectFrom('code_schedules')
    .select(['id', 'cron'])
    .where('project_id', '=', projectId)
    .where('user_id', '=', principal.userId)
    .where('kind', '=', 'dependency_watch')
    .executeTakeFirst();
  const offers = await tables
    .selectFrom('code_dependency_offers')
    .selectAll()
    .where('project_id', '=', projectId)
    .where('user_id', '=', principal.userId)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(OFFERS_LISTED)
    .execute();
  const lastRun =
    schedule === undefined
      ? undefined
      : await tables
          .selectFrom('code_schedule_runs')
          .select(['fired_at'])
          .where('schedule_id', '=', schedule.id)
          .orderBy('fired_at', 'desc')
          .executeTakeFirst();
  const times = [lastRun?.fired_at, offers[0]?.created_at].filter((at): at is Date => at !== undefined);
  const latest = times.length === 0 ? null : new Date(Math.max(...times.map((at) => at.getTime())));
  return {
    projectId,
    scheduleId: schedule?.id ?? null,
    cron: schedule?.cron ?? null,
    lastRunAt: latest?.toISOString() ?? null,
    offers: offers.map(offerView),
  };
}

export function dependencyWatchRoutes(routes: Routes, services: AppServices): void {
  routes.add('getCodeDependencyWatch', { response: codeDependencyWatchSchema }, ({ path, ctx }) =>
    watchView(services, ctx.db, signedIn(ctx), path.projectId),
  );

  routes.add(
    'setCodeDependencyWatch',
    { body: setCodeDependencyWatchRequestSchema, response: codeDependencyWatchSchema, rateLimit: writeLimit },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const current = await watchView(services, ctx.db, principal, path.projectId);
      if (current.scheduleId !== null && (!body.on || (body.cron !== undefined && body.cron !== current.cron))) {
        await removeSchedule(ctx.db, principal, current.scheduleId, path.projectId);
      }
      if (body.on && (current.scheduleId === null || (body.cron !== undefined && body.cron !== current.cron))) {
        await createScheduleRow(services, ctx.db, principal, path.projectId, {
          kind: 'dependency_watch',
          prompt: WATCH_PROMPT,
          cron: body.cron ?? current.cron ?? DEFAULT_WATCH_CRON,
          utcOffsetMinutes: 0,
          businessHours: null,
          maxRuns: null,
          mode: 'plan',
        });
      }
      return watchView(services, ctx.db, principal, path.projectId);
    },
  );

  routes.add(
    'runCodeDependencyWatch',
    { db: 'system', response: codeDependencyWatchSchema, rateLimit: writeLimit },
    async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      await runWatchFor(services, principal, path.projectId, new AbortController().signal);
      const scope = { userId: principal.userId, orgId: principal.org?.id ?? null };
      return withTenant(services.db, scope, (db) => watchView(services, db, principal, path.projectId));
    },
  );
}
