/**
 * Which OTHER project a session's person may reach from a session (cross-project reads and children): one rule for
 * every cross-project tool (./tools.ts) and for `start_subagent` with `project` (./crew.ts).
 *
 * A project is reachable when the projects module's own scope predicate lets the person see it (`visibleProjects`:
 * a personal project's owner, a listed member, the organisation for an organisation project) AND:
 *  - it is a real project: a person's hidden `chats` container is never one (the predicate already leaves it out);
 *  - a server-wide project only for a listed member or the person who made it: a server admin sees every server-wide
 *    project on the Code screens, but does not reach other people's through an agent;
 *  - its `allowCrossProjectReads` setting is not off (default on; a project whose manager turned it off is refused
 *    in words, never answered with nothing).
 *
 * The words are the model's (an id or a name); the answer is the host's. A refusal is a sentence the agent can repeat
 * to the person: which projects it can name instead, never a silent empty result.
 */
import type { PermissionMode } from '../../../../src/api/contract/index.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import { withTenant } from '../../../core/db/tenancy.ts';
import { isUuid } from '../../../core/ids.ts';
import type { AppServices } from '../../../core/module.ts';
import { projectsDb } from '../projects-repo.ts';
import { visibleProjects } from '../projects-service.ts';

/** A project another session may reach: what the tools and the crew need of it. */
export interface OtherProject {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly scope: 'personal' | 'org' | 'server';
  readonly orgId: string | null;
  readonly ownerId: string | null;
  readonly permissionMode: PermissionMode;
  /** The project's protected paths (its settings): never read through these tools either. */
  readonly protectedPaths: readonly string[];
}

export type Reached =
  | { readonly ok: true; readonly project: OtherProject }
  | { readonly ok: false; readonly reason: 'refused' | 'invalid'; readonly message: string };

/** How many names a refusal lists (the agent then knows what it may name). */
const NAMES_LISTED = 20;

const settingsRecord = (raw: unknown): Readonly<Record<string, unknown>> => {
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
};

/** Whether the project allows other projects' sessions to read it (default yes). */
export const allowsCrossProjectReads = (settings: unknown): boolean =>
  settingsRecord(settings)['allowCrossProjectReads'] !== false;

interface Candidate extends OtherProject {
  readonly allowsReads: boolean;
}

/** Every project the person may reach from a session (see the header), the session's own included. */
export async function reachableProjects(services: AppServices, principal: Principal): Promise<readonly Candidate[]> {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  return withTenant(services.db, tenant, async (db) => {
    const pdb = projectsDb(db);
    const rows = await visibleProjects(pdb, principal).orderBy('p.name').execute();
    const memberOf = new Set(
      (
        await pdb
          .selectFrom('code_project_members')
          .select('project_id')
          .where('user_id', '=', principal.userId)
          .execute()
      ).map((row) => row.project_id),
    );
    return rows
      .filter((row) => row.kind === 'project')
      .filter((row) => row.scope !== 'server' || row.created_by === principal.userId || memberOf.has(row.id))
      .map((row) => {
        const settings = settingsRecord(row.settings);
        const protectedPaths = Array.isArray(settings['protectedPaths'])
          ? settings['protectedPaths'].filter((each): each is string => typeof each === 'string')
          : [];
        return {
          id: row.id,
          name: row.name,
          description: row.description,
          scope: row.scope,
          orgId: row.org_id,
          ownerId: row.owner_id,
          permissionMode: row.permission_mode,
          protectedPaths,
          allowsReads: allowsCrossProjectReads(settings),
        };
      });
  });
}

const namesOf = (projects: readonly Candidate[]): string =>
  projects.length === 0
    ? 'you can reach no other project'
    : `projects you can name: ${projects
        .slice(0, NAMES_LISTED)
        .map((project) => `${project.name} (${project.id})`)
        .join('; ')}${projects.length > NAMES_LISTED ? '; …' : ''}`;

/**
 * Resolves the words (an id or a name, case and surrounding space ignored) to a reachable project OTHER than
 * `fromProjectId` (when given), or a refusal in words.
 */
export async function resolveOtherProject(
  services: AppServices,
  principal: Principal,
  words: string,
  options: { readonly fromProjectId?: string; readonly allowOwn?: boolean } = {},
): Promise<Reached> {
  const wanted = words.trim();
  if (wanted === '') return { ok: false, reason: 'invalid', message: 'name the project (its id or name)' };
  const all = await reachableProjects(services, principal);
  const others = all.filter((project) => project.id !== options.fromProjectId);
  const key = wanted.toLowerCase();
  const matches = isUuid(wanted)
    ? all.filter((project) => project.id === wanted)
    : all.filter((project) => project.name.trim().toLowerCase() === key);
  if (matches.length === 0)
    return {
      ok: false,
      reason: 'refused',
      message: `no project you can reach is "${wanted}" (a project you cannot see, or a hidden one, is never reachable); ${namesOf(others)}`,
    };
  if (matches.length > 1)
    return {
      ok: false,
      reason: 'invalid',
      message: `"${wanted}" names ${String(matches.length)} projects: name one by id (${matches.map((project) => project.id).join(', ')})`,
    };
  const [found] = matches as [Candidate];
  if (found.id === options.fromProjectId && options.allowOwn !== true)
    return {
      ok: false,
      reason: 'invalid',
      message: `${found.name} is this session's own project: read it with read_file, grep and search_knowledge_bases instead`,
    };
  if (!found.allowsReads)
    return {
      ok: false,
      reason: 'refused',
      message: `${found.name} does not allow other projects to read it (its manager turned that off): ask the person`,
    };
  const { allowsReads: _allows, ...project } = found;
  return { ok: true, project };
}
