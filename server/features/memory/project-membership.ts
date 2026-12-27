/**
 * The projects a principal belongs to, for project-anchored notes (A1b.12): every Code project the principal may see
 * under the projects module's own scope predicate (a personal project's owner, a listed member, a member of the
 * organization for an organization project, a server admin for a server-wide one). One definition of: the memory screens and the Code tab agree on who a project's notes belong to.
 *
 * It reads the projects tables, so it answers none when those are absent (a build without the code projects module):
 * project-anchored notes then stay admin-only, as they were before this existed.
 */
import type { Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { projectsDb, visibleTo, viewerOf } from '../code/projects-repo.ts';

export async function projectIdsFromMembership(
  principal: Principal,
  services: AppServices,
  within?: Kysely<CoreTables>,
): Promise<readonly string[]> {
  // A request's transaction holds the app's one connection: read inside it (the system handle would wait for that
  // transaction forever).
  const db = within ?? services.db;
  try {
    const rows = await projectsDb(db)
      .selectFrom('code_projects as p')
      .select('p.id')
      .where(visibleTo(viewerOf(principal)))
      .execute();
    return rows.map((row) => row.id);
  } catch (error) {
    services.log.warn({ err: error }, 'project membership for memory could not be read; project notes stay admin-only');
    return [];
  }
}
