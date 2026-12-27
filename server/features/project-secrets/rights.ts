/**
 * Who may do what with secrets, from the project's rights (A1.4's roles, server/features/code/workspace.ts):
 *
 *   list names, use (a command receives them)   whoever may WORK in the project: a personal project's owner; an
 *                                               organisation member with `projects.create` or `projects.manage`, or
 *                                               someone added to it; a server project's members and server admins
 *   add, replace, remove a project's secret     whoever MANAGES the project: its owner (personal), `projects.manage`
 *                                               (organisation), `server.projects.manage` (server)
 *   an organisation's secrets                   names: `projects.create`, `projects.manage` or `org.manage`;
 *                                               add, replace, remove: `org.manage`
 *
 * Someone who can only SEE a project (a guest's `projects.view`) can neither list nor use its secrets. A project out
 * of the caller's scope answers `not_found`, as every project read does.
 */
import type { Kysely } from 'kysely';
import { can, isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import type { ProjectPlace } from '../storage/root.ts';
import { openForCode } from '../code/workspace.ts';

export interface ProjectSecretRights {
  readonly place: ProjectPlace;
  readonly manage: boolean;
}

export interface OrgSecretRights {
  readonly orgId: string;
  readonly list: boolean;
  readonly manage: boolean;
}

/** The decisions, as a port: the proof swaps in a broken one (a mutant) and shows the checks catch it. */
export interface SecretRights {
  project(
    db: Kysely<CoreTables>,
    services: AppServices,
    principal: Principal,
    projectId: string,
  ): Promise<ProjectSecretRights>;
  org(principal: Principal): OrgSecretRights;
}

function managesProject(principal: Principal, place: ProjectPlace): boolean {
  switch (place.scope) {
    case 'personal':
      return place.ownerId === principal.userId;
    case 'org':
      return place.orgId === principal.org?.id && can(principal, 'projects.manage');
    case 'server':
      return isServerAdmin(principal);
  }
}

export const DEFAULT_RIGHTS: SecretRights = {
  async project(db, services, principal, projectId) {
    // `work`: not_found out of scope, forbidden for someone who may only look.
    const project = await openForCode(db, services, principal, projectId, 'work');
    return { place: project.place, manage: managesProject(principal, project.place) };
  },
  org(principal) {
    const org = principal.org;
    if (org === null) throw validation('Pick an organisation first.');
    return {
      orgId: org.id,
      list: can(principal, 'projects.create') || can(principal, 'projects.manage') || can(principal, 'org.manage'),
      manage: can(principal, 'org.manage'),
    };
  },
};

export function requireManage(manage: boolean, what: string): void {
  if (!manage) throw forbidden(`You can use ${what}'s secrets but not change them.`);
}
