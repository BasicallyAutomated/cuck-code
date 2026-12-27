/**
 * The person's sessions across ALL their projects, as an agent finds them (2026-11-30: `list_agents` and
 * `list_sessions`, and a message
 * may go to any of them, idle or stopped ones too). Read from the session rows and the live turns only, never a
 * transcript.
 *
 * Only the person's own top-level sessions that are not closed, and only in the projects the CALLER reaches:
 *  - a session of this app (its agent or a Claude Code run): the cross-project rule (../code/cross-project/resolve.ts
 *    › `reachableProjects`): the person's real projects, minus the ones whose manager turned other projects' access
 *    off (`allowCrossProjectReads`), its own project always;
 *  - an MCP connection (../mcp/tools/sessions.ts): the projects the connection reaches (../mcp/tools/reach.ts).
 * The person's sessions in a project outside that reach are WITHHELD: counted per project with why, never named or
 * titled, and never a silent drop. A hidden container of projectless chats is no project and is never counted; but a
 * session of this app reaches the person's projectless chats (2026-11-30), listed under CHATS_REACH_NAME, and a projectless chat reaches what
 * any session of the person reaches.
 */
import type { SessionStatus } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { reachableProjects } from '../code/cross-project/resolve.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { liveTurnsOf } from './live.ts';
import { findChatsContainer } from './projectless-runtime.ts';
import { sessionsDb } from './store.ts';

/** The projects a caller reaches: id → name. */
export type SessionReach = ReadonlyMap<string, string>;

export interface PersonSession {
  readonly id: string;
  readonly title: string;
  readonly status: SessionStatus;
  readonly projectId: string;
  readonly projectName: string;
  /** A reply of it runs on this app now. */
  readonly running: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WithheldSessions {
  readonly projectId: string;
  readonly sessions: number;
  readonly why: string;
}

export interface PersonSessions {
  readonly sessions: readonly PersonSession[];
  readonly withheld: readonly WithheldSessions[];
}

/** Why a session outside the reach is withheld (a project that keeps others out, or one the caller does not reach). */
export interface WithheldWhy {
  readonly keptOut: ReadonlySet<string>;
  readonly outside: string;
}

export const KEPT_OUT = 'its project does not let other projects’ sessions reach it (its manager turned that off)';
export const OUTSIDE_SESSION = 'its project is not one this session can reach';

/** How the person's projectless chats are named where a project's name would be (they have no project). */
export const CHATS_REACH_NAME = 'Chats (no project)';

/**
 * What a session of this app in `fromProjectId` reaches: the cross-project rule, its own project always, and the
 * person's projectless chats (their container is no project, so no project's setting keeps it out).
 */
export async function sessionReachFrom(
  services: AppServices,
  principal: Principal,
  fromProjectId: string,
): Promise<{ readonly reach: SessionReach; readonly why: WithheldWhy }> {
  const projects = await reachableProjects(services, principal);
  const reach = new Map<string, string>();
  const keptOut = new Set<string>();
  for (const project of projects)
    if (project.allowsReads || project.id === fromProjectId) reach.set(project.id, project.name);
    else keptOut.add(project.id);
  const chats = await findChatsContainer(services, principal);
  if (chats !== null) reach.set(chats, CHATS_REACH_NAME);
  return { reach, why: { keptOut, outside: OUTSIDE_SESSION } };
}

const tenantOf = (principal: Principal) => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

/**
 * The person's open top-level sessions in `reach`, newest first (at most `limit`; `projectId`: only that project;
 * never `exceptId`), and the ones outside it counted per real project.
 */
export async function personSessions(
  services: AppServices,
  principal: Principal,
  reach: SessionReach,
  why: WithheldWhy,
  options: { readonly limit: number; readonly projectId?: string; readonly exceptId?: string },
): Promise<PersonSessions> {
  const ids = [...reach.keys()].filter((id) => options.projectId === undefined || id === options.projectId);
  return withTenant(services.db, tenantOf(principal), async (db) => {
    const base = () => {
      let query = sessionsDb(db)
        .selectFrom('agent_sessions')
        .where('user_id', '=', principal.userId)
        .where('parent_id', 'is', null)
        .where('status', '!=', 'closed');
      if (options.exceptId !== undefined) query = query.where('id', '!=', options.exceptId);
      return query;
    };
    const rows =
      ids.length === 0
        ? []
        : await base()
            .select(['id', 'title', 'status', 'project_id', 'created_at', 'updated_at'])
            .where('project_id', 'in', ids)
            .orderBy('updated_at', 'desc')
            .limit(options.limit)
            .execute();
    let outside = base()
      .select((eb) => ['project_id', eb.fn.countAll<number>().as('n')])
      .groupBy('project_id');
    if (reach.size > 0) outside = outside.where('project_id', 'not in', [...reach.keys()]);
    if (options.projectId !== undefined) outside = outside.where('project_id', '=', options.projectId);
    const counted = await outside.execute();
    // Only real projects: a hidden container of projectless chats is not one.
    const real =
      counted.length === 0
        ? new Set<string>()
        : new Set(
            (
              await projectsDb(db)
                .selectFrom('code_projects')
                .select('id')
                .where(
                  'id',
                  'in',
                  counted.map((row) => row.project_id),
                )
                .where('kind', '=', 'project')
                .execute()
            ).map((row) => row.id),
          );
    const live = liveTurnsOf(services);
    return {
      sessions: rows.map((row) => ({
        id: row.id,
        title: row.title,
        status: row.status,
        projectId: row.project_id,
        projectName: reach.get(row.project_id) ?? '',
        running: live.running(row.id) !== null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
      withheld: counted
        .filter((row) => real.has(row.project_id))
        .map((row) => ({
          projectId: row.project_id,
          sessions: row.n,
          why: why.keptOut.has(row.project_id) ? KEPT_OUT : why.outside,
        })),
    };
  });
}

/** One session by id, if it is the person's own, top-level, with its project (null: none of theirs). */
export async function personSession(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<{
  readonly id: string;
  readonly title: string;
  readonly status: SessionStatus;
  readonly projectId: string;
} | null> {
  const row = await withTenant(services.db, tenantOf(principal), (db) =>
    sessionsDb(db)
      .selectFrom('agent_sessions')
      .select(['id', 'title', 'status', 'project_id', 'user_id', 'parent_id'])
      .where('id', '=', sessionId)
      .executeTakeFirst(),
  );
  if (row?.user_id !== principal.userId || row.parent_id !== null) return null;
  return { id: row.id, title: row.title, status: row.status, projectId: row.project_id };
}
