/**
 * The Shadow endpoints (src/api/contract/shadow.ts), through the person's row-level-security transaction: a project's
 * automations with what each would have made against what people did, recording what people did about one event, and
 * promotion. Promotion is a PERSON's (the signed-in caller): ./shadow.ts › `promote` refuses any other actor.
 */
import type { CodeShadowReport } from '../../../src/api/contract/index.ts';
import {
  codeShadowReportSchema,
  codeShadowReportsSchema,
  recordCodeShadowActualRequestSchema,
} from '../../../src/api/worker/http/shadow.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { openForCode } from '../code/workspace.ts';
import { triggersDb, type TriggerRow } from '../triggers/repo.ts';
import { promote, recordActual, report, ShadowRefused, type Actor, type ShadowDeps } from './shadow.ts';
import { shadowOf } from './state.ts';
import { dbShadowStore } from './store.ts';

const writeLimit = { bucket: 'code.shadow.write', limit: 240, windowSeconds: 3600 } as const;
const LISTED = 50;

function depsOf(services: AppServices, db: Kysely<CoreTables>, userId: string): ShadowDeps {
  const decide = shadowOf(services).decide;
  return {
    store: dbShadowStore(db, userId, () => services.now()),
    // The routes never act: nothing here makes an output.
    effects: { apply: () => Promise.reject(new Error('the shadow routes make nothing')) },
    now: () => services.now().getTime(),
    ...(decide === undefined ? {} : { decide }),
  };
}

/** The report of `trigger`; a trigger with no shadow row acts and has nothing recorded. */
async function reportOf(deps: ShadowDeps, trigger: TriggerRow): Promise<CodeShadowReport> {
  const found = await deps.store.get(trigger.id);
  if (found === null) {
    return {
      triggerId: trigger.id,
      name: trigger.name,
      mode: 'live',
      promotedAt: null,
      rows: [],
      counts: { same: 0, differs: 0, 'would-only': 0, 'actual-only': 0 },
      agreement: null,
    };
  }
  const made = await report(deps, trigger.id);
  return {
    triggerId: trigger.id,
    name: trigger.name,
    mode: made.mode,
    promotedAt: found.promotedAt === null ? null : new Date(found.promotedAt).toISOString(),
    rows: made.rows,
    counts: made.counts,
    agreement: made.agreement,
  };
}

async function triggerOf(db: Kysely<CoreTables>, principal: Principal, triggerId: string): Promise<TriggerRow> {
  if (!isUuid(triggerId)) throw notFound('The automation');
  const row = await triggersDb(db)
    .selectFrom('automation_triggers')
    .selectAll()
    .where('id', '=', triggerId)
    .where('user_id', '=', principal.userId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The automation');
  return row;
}

/** Promotes `triggerId` as `actor` (the route: the signed-in person; the verifier also asks as others). */
export async function promoteAs(
  services: AppServices,
  db: Kysely<CoreTables>,
  principal: Principal,
  triggerId: string,
  actor: Actor,
): Promise<CodeShadowReport> {
  const trigger = await triggerOf(db, principal, triggerId);
  const deps = depsOf(services, db, principal.userId);
  try {
    await promote(deps, trigger.id, actor);
  } catch (error) {
    if (error instanceof ShadowRefused) throw conflict(error.message);
    throw error;
  }
  return reportOf(deps, trigger);
}

export function shadowRoutes(routes: Routes, services: AppServices): void {
  routes.add('getCodeShadowReports', { response: codeShadowReportsSchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    await openForCode(ctx.db, services, principal, path.projectId, 'read');
    const triggers = await triggersDb(ctx.db)
      .selectFrom('automation_triggers')
      .selectAll()
      .where('project_id', '=', path.projectId)
      .where('user_id', '=', principal.userId)
      .orderBy('created_at')
      .orderBy('id')
      .limit(LISTED)
      .execute();
    const deps = depsOf(services, ctx.db, principal.userId);
    const automations: CodeShadowReport[] = [];
    for (const trigger of triggers) automations.push(await reportOf(deps, trigger));
    return { automations };
  });

  routes.add(
    'recordCodeShadowActual',
    { body: recordCodeShadowActualRequestSchema, response: codeShadowReportSchema, rateLimit: writeLimit },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const trigger = await triggerOf(ctx.db, principal, path.triggerId);
      const deps = depsOf(services, ctx.db, principal.userId);
      if ((await deps.store.get(trigger.id)) === null) throw conflict('This automation was never in shadow.');
      await recordActual(deps, trigger.id, body.eventKey, body.effects);
      return reportOf(deps, trigger);
    },
  );

  routes.add('promoteCodeTrigger', { response: codeShadowReportSchema, rateLimit: writeLimit }, ({ path, ctx }) => {
    const principal = signedIn(ctx);
    return promoteAs(services, ctx.db, principal, path.triggerId, { kind: 'person', id: principal.userId });
  });
}
