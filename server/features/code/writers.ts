/**
 * Who may change a project, as far as this machine's safety goes (accounts phase 5, 2026-12-01: a person who is
 * not an admin gets only Sandbox on the machine the app runs on). A project only admins may change keeps today's
 * behaviour everywhere; one anyone else may change is treated as written by them: what this machine runs FROM it
 * (its live preview's dev server, git on its repository) must not run their code outside a sandbox.
 *
 * Its writers are the ones `openForCode(…, 'work')` lets in (./workspace.ts › mayWork): its owner (a personal project),
 * the members of its organisation whose fixed role may make or manage projects (an organisation's project), and its
 * members. A disabled person still counts (fail closed: their rows stay).
 */
import type { Kysely } from 'kysely';
import { BUILT_IN_ROLE_PERMISSIONS, type BuiltInRoleId } from '../../../src/api/contract/index.ts';
import { isServerAdminId } from '../../core/auth/person.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { ProjectPlace } from '../storage/root.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type WriterTables = {
  org_members: { org_id: string; user_id: string; role_id: string };
  code_project_members: { project_id: string; user_id: string };
};

/** Whether a fixed role may make or manage an organisation's projects (so change them). */
const writesProjects = (roleId: string): boolean => {
  const permissions: readonly string[] = Object.hasOwn(BUILT_IN_ROLE_PERMISSIONS, roleId)
    ? BUILT_IN_ROLE_PERMISSIONS[roleId as BuiltInRoleId]
    : [];
  return permissions.includes('projects.create') || permissions.includes('projects.manage');
};

/** The people who may change the project at `place`. */
export async function projectWriters(db: Kysely<CoreTables>, place: ProjectPlace): Promise<ReadonlySet<string>> {
  const tables = db.$extendTables<WriterTables>();
  const writers = new Set<string>();
  if (place.scope === 'personal' && place.ownerId !== null) writers.add(place.ownerId);
  if (place.scope === 'org' && place.orgId !== null) {
    const members = await tables
      .selectFrom('org_members')
      .select(['user_id', 'role_id'])
      .where('org_id', '=', place.orgId)
      .execute();
    for (const member of members) if (writesProjects(member.role_id)) writers.add(member.user_id);
  }
  const shared = await tables
    .selectFrom('code_project_members')
    .select('user_id')
    .where('project_id', '=', place.id)
    .execute();
  for (const member of shared) writers.add(member.user_id);
  return writers;
}

/** Whether anyone who is not one of this app's admins may change the project at `place`. */
export async function nonAdminsMayWrite(db: Kysely<CoreTables>, place: ProjectPlace): Promise<boolean> {
  for (const writer of await projectWriters(db, place)) if (!(await isServerAdminId(db, writer))) return true;
  return false;
}
