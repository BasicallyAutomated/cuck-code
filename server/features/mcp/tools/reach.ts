/**
 * The projects an MCP call reaches, as the person: the projects they may see, cut to the ones this connection reaches
 * (its named projects, its organisation's, or every one through the launch token). The memory, documents and session
 * tools read and write only inside it; a project outside it is `not_found`, the same answer as one that does not exist.
 */
import type { Kysely } from 'kysely';
import type { Principal } from '../../../core/auth/principal.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import { notFound } from '../../../core/errors.ts';
import { projectsDb } from '../../code/projects-repo.ts';
import { callerOf } from '../../memory/engine.ts';
import { projectIdsFromMembership } from '../../memory/project-membership.ts';
import { sessionReachFrom, type SessionReach, type WithheldWhy } from '../../sessions/reachable-sessions.ts';
import { withinLimits } from '../acting.ts';
import type { ToolContext } from '../registry.ts';
import { placeOf } from './projects.ts';

/** The ids of the projects this call reaches. */
export async function reachOf(ctx: ToolContext, db: Kysely<CoreTables>, principal: Principal): Promise<string[]> {
  const visible = await projectIdsFromMembership(principal, ctx.services, db);
  if (visible.length === 0) return [];
  const rows = await projectsDb(db)
    .selectFrom('code_projects')
    .select(['id', 'scope', 'org_id'])
    .where('id', 'in', visible)
    .execute();
  return rows.filter((row) => withinLimits(ctx.connection, ctx.seams, row)).map((row) => row.id);
}

/** The person as a memory caller over this call's reach (a limited connection reaches only its named projects). */
export async function memoryCallerOf(ctx: ToolContext, db: Kysely<CoreTables>, principal: Principal) {
  const reach = await reachOf(ctx, db, principal);
  return { reach, caller: callerOf(principal, reach, { limited: ctx.connection.everyProject !== true }) };
}

/**
 * The project a call names, or the one its run works in (a Claude Code run of a session: ../../sessions), checked to be
 * within reach. Throws `not_found` for a project outside it, and a plain refusal when none is named nor implied.
 */
export async function namedProject(ctx: ToolContext, projectId: string | undefined) {
  const id = projectId ?? ctx.projectId ?? null;
  if (id === null) throw notFound('The project (name it: projectId)');
  return placeOf(ctx, id);
}

/**
 * The projects whose sessions this call may list and read (2026-11-30: discovery finds the person's sessions in
 * ALL their projects). A Claude Code run of one of this app's sessions reaches what that session reaches (the
 * cross-project rule, ../../sessions/reachable-sessions.ts › `sessionReachFrom`: every project of the person but one
 * that keeps other projects out); any other connection, the projects it reaches (`reachOf`). The person's sessions
 * outside it are withheld (counted, never named).
 */
export async function sessionReachOf(
  ctx: ToolContext,
  principal: Principal,
): Promise<{ readonly reach: SessionReach; readonly why: WithheldWhy }> {
  if (ctx.sessionId !== undefined && ctx.projectId !== undefined)
    return sessionReachFrom(ctx.services, principal, ctx.projectId);
  const ids = await ctx.as(null, (db, person) => reachOf(ctx, db, person));
  const rows =
    ids.length === 0
      ? []
      : await projectsDb(ctx.services.db)
          .selectFrom('code_projects')
          .select(['id', 'name'])
          .where('id', 'in', ids)
          .execute();
  return {
    reach: new Map(rows.map((row) => [row.id, row.name])),
    why: { keptOut: new Set(), outside: 'its project is not one this connection reaches' },
  };
}

/** The person this call acts as (outside any transaction, so the session reads open their own). */
export const personOf = (ctx: ToolContext): Promise<Principal> =>
  ctx.as(null, (_db, principal) => Promise.resolve(principal));
