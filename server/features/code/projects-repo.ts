/**
 * Coding projects' tables and THE scope predicate (A1.3). The predicate is the one rule of who sees a project, used
 * by every read and write of ./projects-service.ts on both dialects:
 *
 *   an organisation project  — the viewer's CURRENT organisation, and their role there holds `projects.view`;
 *   a personal project       — the viewer is its owner;
 *   a server-wide project    — the viewer holds the server's `server.projects.manage` (a server admin);
 *   any of the three kinds   — the viewer was added to it as a member (a personal one too: 2026-12-04).
 *
 * Accounts phase 3 (2026-12-04) adds two around it: `listedIn`, what the projects list shows in the viewer's
 * current view (personal projects only in their Personal view, never in an organisation's), and `openableBy`, what
 * they may open by id (the predicate, and for an admin of this app every project). An admin's "Everyone's projects"
 * is `everyProject`. A normal list never shows an admin anyone else's projects.
 *
 * On the old hosted database row-level security enforces the same tenant boundary underneath (./projects-migrations), so a service
 * bug cannot cross it; on SQLite (local mode) this predicate and the local guard are what hold.
 */
import type { ExpressionBuilder, Generated, Kysely, SqlBool, Expression } from 'kysely';
import type {
  CodeProjectScope,
  PermissionMode,
  ProjectAreaKind,
  ProjectAreaSource,
  ProjectAreaStatus,
} from '../../../src/api/contract/index.ts';
import { can, inPersonalView, isServerAdmin, type Principal } from '../../core/auth/principal.ts';

/** A project's kind: a real project, or a person's hidden container of projectless chats (./chats.ts). */
export type CodeProjectKind = 'project' | 'chats';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type CodeProjectTables = {
  code_projects: {
    id: Generated<string>;
    scope: CodeProjectScope;
    /** `chats`: a person's hidden container of projectless chats (./chats.ts); every other project is `project`. */
    kind: Generated<CodeProjectKind>;
    org_id: string | null;
    owner_id: string | null;
    created_by: string | null;
    name: string;
    description: Generated<string>;
    permission_mode: PermissionMode;
    settings: Readonly<Record<string, unknown>>;
    branch: string | null;
    created_at: Date;
    updated_at: Date;
    last_opened_at: Date | null;
  };
  code_project_members: {
    project_id: string;
    user_id: string;
    added_by: string | null;
    added_at: Date;
  };
  /** A project's areas (projects-migrations/0002; src/api/contract/areas.ts › ProjectArea). */
  code_project_areas: {
    id: Generated<string>;
    project_id: string;
    path: string;
    name: string;
    kind: ProjectAreaKind;
    status: Generated<ProjectAreaStatus>;
    source: ProjectAreaSource;
    promoted_project_id: string | null;
    created_at: Generated<Date>;
  };
  /** A deleted project's last known name (projects-migrations/0004): the kept spend rows are shown under it. */
  code_deleted_projects: {
    id: string;
    org_id: string | null;
    name: string;
    deleted_at: Date;
  };
  users: { id: string; email: string; display_name: string };
};

export type ProjectsDb = Kysely<CoreTables & CodeProjectTables>;
export const projectsDb = (db: Kysely<CoreTables>): ProjectsDb => db.$extendTables<CodeProjectTables>();

/** What the predicate needs to know about who is asking. */
export interface Viewer {
  readonly userId: string;
  readonly orgId: string | null;
  /** May see the current organisation's projects (`projects.view` there). */
  readonly orgView: boolean;
  /** A server admin (`server.projects.manage`): sees every server-wide project, and may open any project by id. */
  readonly serverProjects: boolean;
  /** In their Personal view (no current organisation, or their own personal one): see `listedIn`. */
  readonly personalView: boolean;
}

export function viewerOf(principal: Principal): Viewer {
  return {
    userId: principal.userId,
    orgId: principal.org?.id ?? null,
    orgView: can(principal, 'projects.view'),
    serverProjects: isServerAdmin(principal),
    personalView: inPersonalView(principal),
  };
}

type ProjectsEb = ExpressionBuilder<CoreTables & CodeProjectTables & { p: CodeProjectTables['code_projects'] }, 'p'>;

/** Whether the viewer was added to `p` as a member (code_project_members). */
const memberOf = (eb: ProjectsEb, viewer: Viewer): Expression<SqlBool> =>
  eb.exists(
    eb
      .selectFrom('code_project_members as m')
      .select('m.user_id')
      .whereRef('m.project_id', '=', 'p.id')
      .where('m.user_id', '=', viewer.userId),
  );

/** The current organisation's projects, for a viewer whose role there holds `projects.view`. */
const ofCurrentOrg = (eb: ProjectsEb, viewer: Viewer): Expression<SqlBool> | null =>
  viewer.orgId !== null && viewer.orgView
    ? eb.and([eb('p.scope', '=', 'org'), eb('p.org_id', '=', viewer.orgId)])
    : null;

/** The scope predicate over `code_projects as p` (see the file header): every project the person may see. */
export function visibleTo(viewer: Viewer): (eb: ProjectsEb) => Expression<SqlBool> {
  return (eb) => {
    const branches: Expression<SqlBool>[] = [
      eb.and([eb('p.scope', '=', 'personal'), eb('p.owner_id', '=', viewer.userId)]),
      memberOf(eb, viewer),
    ];
    const org = ofCurrentOrg(eb, viewer);
    if (org !== null) branches.push(org);
    if (viewer.serverProjects) branches.push(eb('p.scope', '=', 'server'));
    // A person's chats container (./chats.ts) is no project anyone opens: never listed, never opened for code, so no
    // folder, tool host or project screen can ever be reached through it. Its sessions are read by owner instead.
    return eb.and([eb('p.kind', '=', 'project'), eb.or(branches)]);
  };
}

/**
 * What the projects list shows in the viewer's current view (2026-12-04, decision 1), narrower than `visibleTo`:
 *
 *   Personal view      everything `visibleTo` answers: their personal projects, every project shared with them (any
 *                      scope, any organisation), their personal organisation's projects and, for an admin, the server's;
 *   organisation view  that organisation's projects (`projects.view`) and the projects of THAT organisation shared
 *                      with them; never a personal or a server project, never another organisation's.
 */
export function listedIn(viewer: Viewer): (eb: ProjectsEb) => Expression<SqlBool> {
  if (viewer.personalView) return visibleTo(viewer);
  return (eb) => {
    const branches: Expression<SqlBool>[] = [];
    const org = ofCurrentOrg(eb, viewer);
    if (org !== null) branches.push(org);
    if (viewer.orgId !== null) branches.push(eb.and([eb('p.org_id', '=', viewer.orgId), memberOf(eb, viewer)]));
    return eb.and([eb('p.kind', '=', 'project'), branches.length === 0 ? eb.val(false) : eb.or(branches)]);
  };
}

/**
 * What the person may open by id (a project's page, its code, its members, its sessions): what they see
 * (`visibleTo`), and for an admin of this app every project (2026-12-04, decision 2: admins reach everything).
 * Never a chats container.
 */
export function openableBy(viewer: Viewer): (eb: ProjectsEb) => Expression<SqlBool> {
  if (!viewer.serverProjects) return visibleTo(viewer);
  return (eb) => eb('p.kind', '=', 'project');
}

/** An admin's "Everyone's projects" (`GET /v1/code/projects?scope=all`): every project, whoever's. */
export const everyProject: ScopeFilter = () => (eb) => eb('p.kind', '=', 'project');

/** The predicate's type, so a test can plant a different one (a negative control) and show the check catches it. */
export type ScopeFilter = typeof visibleTo;
