/**
 * The routing ladder's storage (A2.39): an organisation's one ordered list (`ai_model_ladders`, none: the shipped
 * list) and the routing mode of each project and session (`ai_routing_modes`, none: a session follows its project,
 * a project is on). Writing the list needs `org.manage`; a project's mode needs work rights on it; a session's mode,
 * its owner. Pure decisions are `@cuckcode/model-routing`'s; this file only stores and reads.
 */
import {
  catalogueOf,
  DEFAULT_LADDER,
  validateLadder,
  type Ladder,
  type LadderEntry,
  type RoutingMode,
} from '@cuckcode/model-routing';
import type { Kysely } from 'kysely';
import type {
  ModelLadder,
  RoutingModeView,
  SetModelLadderRequest,
  SetRouterModelRequest,
  SetRoutingModeRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import type { Actor } from '../accounts/service.ts';
import { decisionSettings } from './decision-settings.ts';
import { openForCode } from '../code/workspace.ts';
import { sessionsDb } from '../sessions/store.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type LadderTables = {
  ai_model_ladders: { org_id: string; entries: unknown; updated_at: Date };
  ai_routing_modes: {
    org_id: string;
    scope: 'project' | 'session';
    scope_id: string;
    mode: RoutingMode;
    updated_at: Date;
  };
  ai_router_models: {
    org_id: string;
    scope: 'org' | 'project';
    scope_id: string;
    model_id: string;
    updated_at: Date;
  };
};

/** The scope id of the app-wide (organisation) router model. */
const ORG_SCOPE_ID = '*';

const ladderDb = (db: Kysely<CoreTables>) => db.$extendTables<LadderTables>();

const toView = (ladder: Ladder, custom: boolean): ModelLadder => ({
  entries: ladder.entries.map((entry) => ({ ...entry, examples: [...entry.examples] })),
  custom,
});

/** The organisation's list (row-level security picks the organisation), or the shipped one. */
export async function loadLadder(
  db: Kysely<CoreTables>,
): Promise<{ readonly ladder: Ladder; readonly custom: boolean }> {
  const row = await ladderDb(db).selectFrom('ai_model_ladders').select('entries').executeTakeFirst();
  if (row === undefined) return { ladder: DEFAULT_LADDER, custom: false };
  const entries = row.entries as readonly LadderEntry[];
  // A list the catalogue no longer fits (a model was removed) is not used half-broken: the shipped one runs instead.
  if (validateLadder(entries, catalogueOf()).length > 0) return { ladder: DEFAULT_LADDER, custom: true };
  return { ladder: { entries }, custom: true };
}

export async function getLadder(db: Kysely<CoreTables>): Promise<ModelLadder> {
  const { ladder, custom } = await loadLadder(db);
  return toView(ladder, custom);
}

export async function setLadder(
  db: Kysely<CoreTables>,
  actor: Actor,
  now: Date,
  body: SetModelLadderRequest,
): Promise<ModelLadder> {
  if (!actor.manager) throw forbidden('Only an organisation manager may change the model ladder.');
  const table = ladderDb(db);
  if (body.entries.length === 0) {
    await table.deleteFrom('ai_model_ladders').execute();
    return toView(DEFAULT_LADDER, false);
  }
  const entries: LadderEntry[] = body.entries.map((entry) => ({
    id: entry.id,
    modelId: entry.modelId,
    effort: entry.effort,
    description: entry.description.trim(),
    examples: entry.examples.map((example) => example.trim()),
  }));
  const problems = validateLadder(entries, catalogueOf());
  const first = problems[0];
  // `Entry 3 (description): …`: the editor reads the entry and the field from it (ladder-edit.ts › ladderSaveProblem).
  if (first !== undefined)
    throw validation(
      first.index === null ? first.message : `Entry ${String(first.index + 1)} (${first.field}): ${first.message}`,
    );
  await table
    .insertInto('ai_model_ladders')
    .values({ org_id: actor.orgId, entries: JSON.stringify(entries), updated_at: now })
    .onConflict((conflict) =>
      conflict.column('org_id').doUpdateSet({ entries: JSON.stringify(entries), updated_at: now }),
    )
    .execute();
  return toView({ entries }, true);
}

async function modeOf(db: Kysely<CoreTables>, scope: 'project' | 'session', id: string | null) {
  if (id === null) return null;
  const row = await ladderDb(db)
    .selectFrom('ai_routing_modes')
    .select('mode')
    .where('scope', '=', scope)
    .where('scope_id', '=', id)
    .executeTakeFirst();
  return row?.mode ?? null;
}

async function routerModelOf(db: Kysely<CoreTables>, scope: 'org' | 'project', id: string | null) {
  if (id === null) return null;
  const row = await ladderDb(db)
    .selectFrom('ai_router_models')
    .select('model_id')
    .where('scope', '=', scope)
    .where('scope_id', '=', id)
    .executeTakeFirst();
  return row?.model_id ?? null;
}

/** The router model that applies (a project's, else the app's, else null: the first Fast entry), unvalidated. */
export async function effectiveRouterModel(db: Kysely<CoreTables>, projectId: string | null): Promise<string | null> {
  return (await routerModelOf(db, 'project', projectId)) ?? (await routerModelOf(db, 'org', ORG_SCOPE_ID));
}

/** The modes a project and a session set, and the one that applies; the router model beside them. */
export async function routingModeView(
  db: Kysely<CoreTables>,
  projectId: string | null,
  sessionId: string | null,
): Promise<RoutingModeView> {
  const project = await modeOf(db, 'project', projectId);
  const session = await modeOf(db, 'session', sessionId);
  const routerProject = await routerModelOf(db, 'project', projectId);
  const routerOrg = await routerModelOf(db, 'org', ORG_SCOPE_ID);
  return {
    projectId,
    sessionId,
    project,
    session,
    effective: session ?? project ?? 'on',
    routerModel: { project: routerProject, org: routerOrg, effective: routerProject ?? routerOrg },
    decision: await decisionSettings(db),
  };
}

/** Sets (or, with null, clears) the router model of the app (a manager) or of a project (work rights). */
export async function setRouterModel(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  actor: Actor,
  now: Date,
  body: SetRouterModelRequest,
): Promise<RoutingModeView> {
  let projectId: string | null = null;
  let scopeId = ORG_SCOPE_ID;
  if (body.scope === 'project') {
    if (body.id === undefined) throw validation('A project needs its id.');
    await openForCode(db, services, principal, body.id, 'work');
    projectId = body.id;
    scopeId = body.id;
  } else if (!actor.manager) throw forbidden('Only an organisation manager may set the app-wide router model.');
  if (body.modelId !== null && catalogueOf().get(body.modelId) === undefined)
    throw validation('This model is not in the catalogue.');
  const table = ladderDb(db);
  if (body.modelId === null) {
    await table
      .deleteFrom('ai_router_models')
      .where('scope', '=', body.scope)
      .where('scope_id', '=', scopeId)
      .execute();
  } else {
    const modelId = body.modelId;
    await table
      .insertInto('ai_router_models')
      .values({ org_id: actor.orgId, scope: body.scope, scope_id: scopeId, model_id: modelId, updated_at: now })
      .onConflict((conflict) =>
        conflict.columns(['org_id', 'scope', 'scope_id']).doUpdateSet({ model_id: modelId, updated_at: now }),
      )
      .execute();
  }
  return routingModeView(db, projectId, null);
}

/**
 * The session's project, when the person owns the session (null otherwise: a 404 to the caller). Read on the request's
 * own connection: through the session store (its own tenant transaction on `services.db`) it waited forever for
 * SQLite's one connection, held by this request, so a session's mode could never be read or set in local mode.
 */
async function ownedSessionProject(db: Kysely<CoreTables>, principal: Principal, sessionId: string) {
  const row = await sessionsDb(db)
    .selectFrom('agent_sessions')
    .select('project_id')
    .where('id', '=', sessionId)
    .where('user_id', '=', principal.userId)
    .executeTakeFirst();
  return row?.project_id ?? null;
}

export async function getRoutingMode(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  query: { readonly projectId?: string | undefined; readonly sessionId?: string | undefined },
): Promise<RoutingModeView> {
  const sessionId = query.sessionId ?? null;
  let projectId = query.projectId ?? null;
  if (sessionId !== null) {
    const owned = await ownedSessionProject(db, principal, sessionId);
    if (owned === null) throw notFound('The session');
    projectId ??= owned;
  }
  if (projectId !== null) await openForCode(db, services, principal, projectId, 'read');
  return routingModeView(db, projectId, sessionId);
}

export async function setRoutingMode(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  actor: Actor,
  now: Date,
  body: SetRoutingModeRequest,
): Promise<RoutingModeView> {
  let projectId: string | null;
  if (body.scope === 'project') {
    await openForCode(db, services, principal, body.id, 'work');
    projectId = body.id;
  } else {
    projectId = await ownedSessionProject(db, principal, body.id);
    if (projectId === null) throw notFound('The session');
  }
  const table = ladderDb(db);
  if (body.mode === null) {
    await table
      .deleteFrom('ai_routing_modes')
      .where('scope', '=', body.scope)
      .where('scope_id', '=', body.id)
      .execute();
  } else {
    await table
      .insertInto('ai_routing_modes')
      .values({ org_id: actor.orgId, scope: body.scope, scope_id: body.id, mode: body.mode, updated_at: now })
      .onConflict((conflict) =>
        conflict.columns(['org_id', 'scope', 'scope_id']).doUpdateSet({ mode: body.mode ?? 'on', updated_at: now }),
      )
      .execute();
  }
  return routingModeView(db, projectId, body.scope === 'session' ? body.id : null);
}
