/**
 * Who may do what with a code project's extensions (skills A5.1, hooks A5.2, the tool library A5.6), from the
 * project's rights (A1.4's roles; the same decisions as server/features/project-secrets/rights.ts):
 *
 *   read (list skills, hooks, the library)   whoever can open the project (`not_found` otherwise)
 *   the project's own skills, hooks, tools    whoever MANAGES the project: its owner (personal), `projects.manage`
 *                                             (organisation), `server.projects.manage` (server)
 *   the organisation's skills and tools        `org.manage`, in an organisation project of the CURRENT organisation
 *   a personal skill                          its owner, in any project they can open
 *
 * The decisions are a port so each proof can plant a broken one (a mutant) and show its check catches it.
 */
import type { Kysely } from 'kysely';
import { can, isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import type { ProjectPlace } from '../storage/root.ts';

export interface ExtensionRights {
  readonly project: OpenProject;
  /** The project's own skills, hooks and library. */
  readonly manageProject: boolean;
  /** The organisation's skills and library (null: the project is not the current organisation's). */
  readonly orgId: string | null;
  readonly manageOrg: boolean;
}

export interface RightsPort {
  of(db: Kysely<CoreTables>, services: AppServices, principal: Principal, projectId: string): Promise<ExtensionRights>;
}

export function managesProject(principal: Principal, place: ProjectPlace): boolean {
  switch (place.scope) {
    case 'personal':
      return place.ownerId === principal.userId;
    case 'org':
      return place.orgId === principal.org?.id && can(principal, 'projects.manage');
    case 'server':
      return isServerAdmin(principal);
  }
}

export const EXTENSION_RIGHTS: RightsPort = {
  async of(db, services, principal, projectId) {
    const project = await openForCode(db, services, principal, projectId, 'read');
    const orgId =
      project.place.scope === 'org' && project.place.orgId !== null && project.place.orgId === principal.org?.id
        ? project.place.orgId
        : null;
    return {
      project,
      manageProject: managesProject(principal, project.place),
      orgId,
      manageOrg: orgId !== null && can(principal, 'org.manage'),
    };
  },
};
