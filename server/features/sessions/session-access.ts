/**
 * Who may read and write a session (accounts phase 3b, 2026-12-04): THE check every route that reads or writes a
 * session goes through (./service.ts › `sessionFor`, the session list of a project, forks, tests-first). A session is
 * reachable when
 *
 *   its project is one the caller may open (../code/projects-service.ts › mayOpenProject: they see it — its owner,
 *   one of its organisation's people, someone it is shared with — or they are an admin of this app), or
 *   it is their own projectless chat (its project is their chats container, ./projectless-runtime.ts).
 *
 * Anyone else's is `not_found`, never `forbidden`: its existence is not confirmed. Before this, a session was read by
 * its id alone (the row-level security that once held the boundary is the old hosted database's; L.12).
 */
import type { Principal } from '../../core/auth/principal.ts';
import { notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { mayOpenProject } from '../code/projects-service.ts';

/** Whether `principal` may read and write the sessions of the project `projectId` (see the file header). */
export async function maySeeSessionsOf(
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<boolean> {
  if (!isUuid(projectId)) return false;
  if (await mayOpenProject(services.db, principal, projectId)) return true;
  const chats = await projectsDb(services.db)
    .selectFrom('code_projects')
    .select('id')
    .where('id', '=', projectId)
    .where('kind', '=', 'chats')
    .where('owner_id', '=', principal.userId)
    .executeTakeFirst();
  return chats !== undefined;
}

/** Throws `not_found` (`what`) unless `principal` may read the sessions of the project `projectId`. */
export async function requireSessionsOf(
  services: AppServices,
  principal: Principal,
  projectId: string,
  what = 'The session',
): Promise<void> {
  if (!(await maySeeSessionsOf(services, principal, projectId))) throw notFound(what);
}
