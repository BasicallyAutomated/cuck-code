/**
 * Coding projects (A1.3): create, list, open and change them, and their members, in three scopes. Every read goes
 * through the scope predicate (./projects-repo.ts: `listedIn` for the list, `openableBy` by id), so a project outside
 * the caller's scopes is `not_found`, never `forbidden` (its existence is not confirmed). Who may change one:
 *
 *   organisation — `projects.create` to create, `projects.manage` to change it or its members (the current org);
 *   personal     — its owner, always;
 *   server-wide  — the server's `server.projects.manage` (a server admin);
 *   any          — an admin of this app (2026-12-04: admins reach everything).
 *
 * Any project, a personal one too, may be shared with people (its members, accounts phase 3): they open it and work in
 * it, and never manage it. The list shows the current view's projects (personal ones only in the Personal view); an
 * admin's `scope=all` lists every project.
 *
 * A project's default permission mode may be `bypass` only for someone holding the server's `code.mode.bypass`
 * (held by nobody by default, A1.4). The project's folder lives under the storage root (server/features/storage).
 */
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import type { Kysely } from 'kysely';
import { DEFAULT_TEST_POLICY, isTestPolicy, type TEST_POLICIES } from '@cuckcode/agent-runtime';
import {
  CODE_PROJECT_NETWORKS,
  CODE_TEST_POLICIES,
  SAFETY_LICENCE_CLASSES,
  SCAN_ACTIONS,
} from '../../../src/api/contract/index.ts';
import type {
  AddCodeProjectMemberRequest,
  CodeProject,
  CodeProjectMember,
  CodeProjectMemberList,
  CodeProjectLicences,
  CodeProjectOwner,
  CodeProjectScope,
  CodeProjectSettings,
  CreateCodeProjectRequest,
  CursorPage,
  ListCodeProjectsQuery,
  PermissionMode,
  ShareablePeopleList,
  UpdateCodeProjectRequest,
} from '../../../src/api/contract/index.ts';
import { can, canOnServer, isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { keysetPage } from '../../core/db/paging.ts';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { normalizeEmail } from '../../core/tokens.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { ensureFolder, folderUnder, pickFolder, setFolderSettings } from '../project-folders/folder.ts';
import { DEFAULT_LANE_SEED_FILES } from '../lanes/seed-files.ts';
import { projectsRoot } from '../storage/module.ts';
import { ensureProjectDir, type ProjectPlace } from '../storage/root.ts';
import {
  everyProject,
  listedIn,
  openableBy,
  projectsDb,
  viewerOf,
  visibleTo,
  type CodeProjectKind,
  type CodeProjectTables,
  type ProjectsDb,
  type ScopeFilter,
} from './projects-repo.ts';

type Row = CodeProjectTables['code_projects'] & { id: string; description: string; kind: CodeProjectKind };

export const DEFAULT_PROJECT_SETTINGS: CodeProjectSettings = {
  testCommand: null,
  allowCommands: [],
  denyCommands: [],
  protectedPaths: [],
  runGitHooks: false,
  // The working policy (A4g.14): speed first unless the project picks thorough. Stored in the settings JSON, so a
  // project saved before it existed reads the default with no migration.
  testPolicy: DEFAULT_TEST_POLICY,
  network: 'off',
  networkAllow: [],
  networkBlock: [],
  // The agent's browser may GET a page's fonts and libraries from the page-asset hosts (2026-11-29): on by default.
  networkAssets: true,
  relatedProjects: [],
  // A worker on this app's own agent with no model named runs on it (2026-11-29); null: the app picks.
  defaultWorkerModel: null,
  // Frontier-tier calls a session may make (the escalation chart's cap, @cuckcode/agent-runtime › FRONTIER_SESSION_CAP).
  frontierCap: 3,
  // Ignored files and folders lent to each new lane (../lanes/seed-files.ts): env files.
  laneSeedFiles: DEFAULT_LANE_SEED_FILES,
  // Every chat in its own lane (../sessions/own-lane.ts): off (2026-11-30: chats work in the folder unless asked).
  chatLanes: false,
  // The project's own licence actions over the organisation's safety policy (2026-11-30); none: the organisation's.
  licences: {},
};

/**
 * A licence map as stored (CodeProjectLicences): only known classes with a known action; anything else is left out,
 * so that class follows the organisation's policy (../safety-scans/policy.ts › withProjectLicences).
 */
export function cleanLicences(value: unknown): CodeProjectLicences {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  const stored = value as Readonly<Record<string, unknown>>;
  const out: Partial<Record<(typeof SAFETY_LICENCE_CLASSES)[number], (typeof SCAN_ACTIONS)[number]>> = {};
  for (const licenceClass of SAFETY_LICENCE_CLASSES) {
    const action = SCAN_ACTIONS.find((each) => each === stored[licenceClass]);
    if (action !== undefined) out[licenceClass] = action;
  }
  return out;
}

/** At most this many related projects (./cross-project/related.ts). */
const MAX_RELATED = 5;

/** A related-projects list as stored: ids only, no repeats, never the project itself, at most five. */
export function cleanRelated(value: unknown, selfId: string): readonly string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.filter(
    (item): item is string => typeof item === 'string' && item.trim() !== '' && item.length <= 200,
  );
  return [...new Set(ids)].filter((id) => id !== selfId).slice(0, MAX_RELATED);
}

/** A Frontier-call cap as stored: a whole number from 0 to 100; anything else is the default. */
export function cleanFrontierCap(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100
    ? value
    : FRONTIER_CAP_DEFAULT;
}

/** The Frontier-call cap a project has until someone sets one. */
export const FRONTIER_CAP_DEFAULT = 3;

/** A seed list as stored: up to 50 trimmed globs of at most 200 characters; anything else is the default. */
export function cleanSeedFiles(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return DEFAULT_PROJECT_SETTINGS.laneSeedFiles ?? DEFAULT_LANE_SEED_FILES;
  const globs = value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, 200));
  return [...new Set(globs.filter((glob) => glob !== ''))].slice(0, 50);
}

/** A default worker model as stored: a catalogue id, trimmed, at most 200 characters; anything else is none. */
export function cleanWorkerModel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return id === '' || id.length > 200 ? null : id;
}

const projectNotFound = () => notFound('The project');

/** The contract's choices are the runtime's: a policy one of them lacks fails to compile here (A4g.14). */
export const SAME_TEST_POLICIES: readonly (typeof TEST_POLICIES)[number][] = CODE_TEST_POLICIES;

/** Where a project's bytes live and whose limit they count toward (server/features/storage). */
export const placeOf = (row: Pick<Row, 'id' | 'scope' | 'org_id' | 'owner_id'>): ProjectPlace => ({
  id: row.id,
  scope: row.scope,
  orgId: row.org_id,
  ownerId: row.owner_id,
});

const strings = (value: unknown, fallback: readonly string[]): readonly string[] =>
  Array.isArray(value) && value.every((item): item is string => typeof item === 'string') ? value : fallback;

/** The stored changes over the defaults; anything malformed falls back to its default. */
export function settingsOf(stored: Readonly<Record<string, unknown>>): CodeProjectSettings {
  const d = DEFAULT_PROJECT_SETTINGS;
  return {
    testCommand: typeof stored['testCommand'] === 'string' ? stored['testCommand'] : d.testCommand,
    allowCommands: strings(stored['allowCommands'], d.allowCommands),
    denyCommands: strings(stored['denyCommands'], d.denyCommands),
    protectedPaths: strings(stored['protectedPaths'], d.protectedPaths),
    runGitHooks: typeof stored['runGitHooks'] === 'boolean' ? stored['runGitHooks'] : d.runGitHooks,
    testPolicy: isTestPolicy(stored['testPolicy']) ? stored['testPolicy'] : d.testPolicy,
    network: (CODE_PROJECT_NETWORKS as readonly unknown[]).includes(stored['network'])
      ? (stored['network'] as CodeProjectSettings['network'])
      : d.network,
    networkAllow: strings(stored['networkAllow'], d.networkAllow),
    networkBlock: strings(stored['networkBlock'], d.networkBlock),
    networkAssets: typeof stored['networkAssets'] === 'boolean' ? stored['networkAssets'] : d.networkAssets,
    relatedProjects: strings(stored['relatedProjects'], d.relatedProjects).slice(0, MAX_RELATED),
    defaultWorkerModel: cleanWorkerModel(stored['defaultWorkerModel']),
    frontierCap: cleanFrontierCap(stored['frontierCap']),
    laneSeedFiles: cleanSeedFiles(stored['laneSeedFiles']),
    // `sessionLanes` (2026-11-29, on by default and saved by every settings dialog since) is not read: off for all.
    chatLanes: typeof stored['chatLanes'] === 'boolean' ? stored['chatLanes'] : d.chatLanes,
    licences: cleanLicences(stored['licences']),
  };
}

export function projectView(row: Row): CodeProject {
  return {
    id: row.id,
    scope: row.scope,
    name: row.name,
    description: row.description,
    permissionMode: row.permission_mode,
    settings: settingsOf(row.settings),
    branch: row.branch,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    lastOpenedAt: row.last_opened_at === null ? null : row.last_opened_at.toISOString(),
  };
}

function checkName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === '') throw validation('Name must not be blank.');
  if (trimmed.length > 120) throw validation('The name can have at most 120 characters.');
  return trimmed;
}

/** `bypass` (no prompts, no reviewer) only for a holder of the server's `code.mode.bypass` grant. */
function checkMode(principal: Principal, mode: PermissionMode | undefined): void {
  if (mode === 'bypass' && !canOnServer(principal, 'code.mode.bypass')) {
    throw forbidden('Bypass mode needs a grant from a server admin.');
  }
}

/** The projects `principal` may see (one query, the scope predicate), optionally a planted `filter` (tests only). */
export function visibleProjects(db: ProjectsDb, principal: Principal, filter: ScopeFilter = visibleTo) {
  return db
    .selectFrom('code_projects as p')
    .selectAll('p')
    .where(filter(viewerOf(principal)));
}

/**
 * The projects `principal` may open by id (./projects-repo.ts › openableBy): what they see, and for an admin of this
 * app every project (2026-12-04). A project's page, code, members, sessions: never a list.
 */
export function openableProjects(db: ProjectsDb, principal: Principal, filter: ScopeFilter = openableBy) {
  return visibleProjects(db, principal, filter);
}

/** Whether `principal` may open the project `projectId` (`openableProjects`); false for no project or a malformed id. */
export async function mayOpenProject(
  db: Kysely<CoreTables>,
  principal: Principal,
  projectId: string,
): Promise<boolean> {
  if (!isUuid(projectId)) return false;
  const row = await openableProjects(projectsDb(db), principal)
    .clearSelect()
    .select('p.id')
    .where('p.id', '=', projectId)
    .executeTakeFirst();
  return row !== undefined;
}

async function visibleOr404(db: ProjectsDb, principal: Principal, projectId: string): Promise<Row> {
  if (!isUuid(projectId)) throw projectNotFound();
  const row = await openableProjects(db, principal).where('p.id', '=', projectId).executeTakeFirst();
  if (row === undefined) throw projectNotFound();
  return row as Row;
}

/**
 * Whether `principal` may change a project's name, mode, settings (its network among them, A4b.3) and members: its
 * manager (see the file header), or any admin of this app (2026-12-04). A member never may.
 */
export function mayManage(
  principal: Principal,
  place: { readonly scope: CodeProjectScope; readonly ownerId: string | null; readonly orgId: string | null },
): boolean {
  if (isServerAdmin(principal)) return true;
  return place.scope === 'personal'
    ? place.ownerId === principal.userId
    : place.scope === 'org'
      ? place.orgId === principal.org?.id && can(principal, 'projects.manage')
      : isServerAdmin(principal);
}

function requireManage(principal: Principal, row: Row): void {
  if (!mayManage(principal, { scope: row.scope, ownerId: row.owner_id, orgId: row.org_id })) {
    throw forbidden('You cannot change this project.');
  }
}

/**
 * A page of the projects list: the current view's (./projects-repo.ts › listedIn), or with `scope: 'all'` an admin's
 * "Everyone's projects" (every project; `forbidden` to anyone else), each with its owner by name (`ownersOf`).
 * `filter`: a planted predicate (tests only). `system`: the handle the owners' names are read with (a person or an
 * organisation outside the tenant's view of `users` and `orgs`: the endpoint passes the system handle).
 */
export async function listProjects(
  base: Kysely<CoreTables>,
  principal: Principal,
  query: ListCodeProjectsQuery,
  filter?: ScopeFilter,
  system: Kysely<CoreTables> = base,
): Promise<CursorPage<CodeProject>> {
  if (query.scope === 'all' && !isServerAdmin(principal))
    throw forbidden("Only this app's admins see everyone's projects.");
  const db = projectsDb(base);
  const predicate = filter ?? (query.scope === 'all' ? everyProject : listedIn);
  return keysetPage(
    query,
    [
      { ref: 'p.updated_at', kind: 'timestamp' },
      { ref: 'p.id', kind: 'uuid' },
    ],
    async (slice) =>
      ownersOf(
        system,
        (await visibleProjects(db, principal, predicate)
          .where(slice.where)
          .orderBy(slice.order)
          .limit(slice.limit)
          .execute()) as Row[],
      ),
    (row) => [row.updated_at, row.id],
    ({ owner, ...row }) => ({ ...projectView(row), owner }),
  );
}

/** The `users` and `orgs` columns a project's owner is named from. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type OwnerTables = { users: { id: string; display_name: string }; orgs: { id: string; name: string } };

/**
 * `rows`, each with its owner by name (CodeProject.owner, accounts phase 3c): a personal project's person, an
 * organisation project's organisation, null for a server-wide one. Two lookups for the whole page, never one per row.
 * An owner gone from its table keeps its id with an empty name.
 */
async function ownersOf(
  system: Kysely<CoreTables>,
  rows: readonly Row[],
): Promise<(Row & { readonly owner: CodeProjectOwner | null })[]> {
  const db = system.$extendTables<OwnerTables>();
  const personOf = (row: Row): string | null => (row.scope === 'personal' ? row.owner_id : null);
  const orgOf = (row: Row): string | null => (row.scope === 'org' ? row.org_id : null);
  const idsOf = (pick: (row: Row) => string | null): string[] => [...new Set(rows.flatMap((row) => pick(row) ?? []))];
  const people = idsOf(personOf);
  const orgs = idsOf(orgOf);
  const personNames = new Map(
    people.length === 0
      ? []
      : (await db.selectFrom('users').select(['id', 'display_name']).where('id', 'in', people).execute()).map(
          (user) => [user.id, user.display_name] as const,
        ),
  );
  const orgNames = new Map(
    orgs.length === 0
      ? []
      : (await db.selectFrom('orgs').select(['id', 'name']).where('id', 'in', orgs).execute()).map(
          (org) => [org.id, org.name] as const,
        ),
  );
  return rows.map((row) => {
    const person = personOf(row);
    const org = orgOf(row);
    const owner: CodeProjectOwner | null =
      person !== null
        ? { id: person, name: personNames.get(person) ?? '' }
        : org !== null
          ? { id: org, name: orgNames.get(org) ?? '' }
          : null;
    return { ...row, owner };
  });
}

/** What a create resolves to: the scope and the one owner column it names. */
function ownerOf(principal: Principal, scope: CodeProjectScope): { orgId: string | null; ownerId: string | null } {
  switch (scope) {
    case 'org': {
      const orgId = principal.org?.id;
      if (orgId === undefined) throw forbidden('No current organisation.');
      if (!can(principal, 'projects.create')) throw forbidden("Missing the 'projects.create' permission.");
      return { orgId, ownerId: null };
    }
    case 'personal':
      return { orgId: null, ownerId: principal.userId };
    case 'server':
      if (!isServerAdmin(principal)) {
        throw forbidden("Missing the server's 'server.projects.manage' permission.");
      }
      return { orgId: null, ownerId: null };
  }
}

/** What `createProject` takes besides the request. */
export interface CreateProjectOptions {
  readonly id?: string;
  /** Its folder, relative to the projects root (a Scratch project's); default: a readable one from its name. */
  readonly folder?: string;
  /**
   * Fills the new folder BEFORE the row is written (the code module's source: git, files), answering the branch and
   * the test command the row starts with. A throw removes the folder and writes nothing.
   */
  readonly fill?: (
    dir: string,
  ) => Promise<{ readonly branch: string | null; readonly testCommand: string | null | undefined }>;
}

/** A project whose folder is made (and filled) and whose row is not written yet (`prepareProject`). */
export interface PreparedProject {
  readonly id: string;
  readonly dir: string;
  /** Removes the folder again (the row was never written: an import that failed after preparing it). */
  discard(): Promise<void>;
  /** Writes the row (no file IO: safe inside a write transaction). */
  insert(base: Kysely<CoreTables>): Promise<CodeProject>;
}

export async function createProject(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  request: CreateCodeProjectRequest,
  options: CreateProjectOptions = {},
): Promise<CodeProject> {
  return (await prepareProject(base, services, principal, request, options)).insert(base);
}

/**
 * Every file step of creating a project (its folder chosen, made and filled), and the row as a step of its own. The
 * folder exists from the start (empty: the code module fills it from the source, A1.13), made BEFORE the row: the
 * row is the request's first write, so its transaction holds nothing across the folder's file IO. A caller that
 * creates several projects in one transaction (an import) prepares them all first, then inserts them. With the
 * project-folders module (every app since L.14) the folder is `<root>/<its readable name>`, chosen now and kept across
 * renames (../project-folders/names.ts); the folder index is unique, so two projects never get one folder.
 */
export async function prepareProject(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  request: CreateCodeProjectRequest,
  options: CreateProjectOptions = {},
): Promise<PreparedProject> {
  const scope = request.scope ?? (principal.org === null ? 'personal' : 'org');
  const owner = ownerOf(principal, scope);
  checkMode(principal, request.permissionMode);
  const id = options.id ?? randomUUID();
  const name = checkName(request.name);
  const root = await projectsRoot(services);
  const folders = moduleRuns(services, 'project-folders');
  const folder = folders ? (options.folder ?? (await pickFolder(base, root, name, { linked: false }))) : null;
  const dir =
    folder !== null
      ? await ensureFolder(root, folderUnder(root, folder))
      : await ensureProjectDir(root, { id, scope, orgId: owner.orgId, ownerId: owner.ownerId });
  let filled: { readonly branch: string | null; readonly testCommand: string | null | undefined } | null = null;
  if (options.fill !== undefined) {
    try {
      filled = await options.fill(dir);
    } catch (error) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }
  const settings =
    filled === null || filled.testCommand === request.settings?.testCommand
      ? { ...request.settings }
      : { ...request.settings, testCommand: filled.testCommand };
  return {
    id,
    dir,
    async discard() {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    },
    async insert(handle) {
      const now = services.now();
      const row = await projectsDb(handle)
        .insertInto('code_projects')
        .values({
          id,
          scope,
          org_id: owner.orgId,
          owner_id: owner.ownerId,
          created_by: principal.userId,
          name,
          permission_mode: request.permissionMode ?? 'ask',
          settings,
          branch: filled?.branch ?? null,
          created_at: now,
          updated_at: now,
          last_opened_at: null,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      if (folder !== null) await setFolderSettings(handle, row.id, { folder }, now);
      return projectView(row as Row);
    },
  };
}

/** Opens a project (marks `lastOpenedAt`). */
export async function openProject(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<CodeProject> {
  const db = projectsDb(base);
  const row = await visibleOr404(db, principal, projectId);
  const now = services.now();
  await db.updateTable('code_projects').set({ last_opened_at: now }).where('id', '=', row.id).execute();
  return projectView({ ...row, last_opened_at: now });
}

export async function updateProject(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  patch: UpdateCodeProjectRequest,
): Promise<CodeProject> {
  const db = projectsDb(base);
  const row = await visibleOr404(db, principal, projectId);
  requireManage(principal, row);
  checkMode(principal, patch.permissionMode);
  const settings = {
    ...row.settings,
    ...patch.settings,
    ...(patch.settings?.relatedProjects === undefined
      ? {}
      : { relatedProjects: cleanRelated(patch.settings.relatedProjects, row.id) }),
    ...(patch.settings?.defaultWorkerModel === undefined
      ? {}
      : { defaultWorkerModel: cleanWorkerModel(patch.settings.defaultWorkerModel) }),
    ...(patch.settings?.frontierCap === undefined ? {} : { frontierCap: cleanFrontierCap(patch.settings.frontierCap) }),
    ...(patch.settings?.laneSeedFiles === undefined
      ? {}
      : { laneSeedFiles: cleanSeedFiles(patch.settings.laneSeedFiles) }),
    ...(patch.settings?.licences === undefined ? {} : { licences: cleanLicences(patch.settings.licences) }),
  };
  const now = services.now();
  const updated = await db
    .updateTable('code_projects')
    .set({
      name: patch.name === undefined ? row.name : checkName(patch.name),
      permission_mode: patch.permissionMode ?? row.permission_mode,
      settings,
      updated_at: now,
    })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  return projectView(updated as Row);
}

// ── members ─────────────────────────────────────────────────────────────────────────────────────────

/** The `users` columns the members read (a disabled person is never added, nor offered). */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type PeopleTables = {
  users: { id: string; email: string; email_normalized: string; display_name: string; disabled_at: Date | null };
};
const peopleOf = (db: Kysely<CoreTables>) => db.$extendTables<PeopleTables>();

/**
 * The project's members (oldest first), its owner by name (`ownersOf`: a member's panel says whose it is, accounts
 * phase 3c) and whether `principal` may change them. `system`: the handle the names are read with — a member from
 * another organisation is outside the tenant's view of `users`, so the request's own handle would drop them (the
 * endpoint passes the system handle; the membership rows are still read through `base`).
 * Never the root handle on a chain that holds the writer (after a write: the guard's stale read): there, leave it out.
 */
export async function listMembers(
  base: Kysely<CoreTables>,
  principal: Principal,
  projectId: string,
  system: Kysely<CoreTables> = base,
): Promise<CodeProjectMemberList> {
  const db = projectsDb(base);
  const row = await visibleOr404(db, principal, projectId);
  const rows = await db
    .selectFrom('code_project_members')
    .select(['user_id', 'added_at'])
    .where('project_id', '=', row.id)
    .orderBy('added_at')
    .orderBy('user_id')
    .execute();
  const ids = rows.map((member) => member.user_id);
  const names = new Map(
    ids.length === 0
      ? []
      : (
          await projectsDb(system).selectFrom('users').select(['id', 'display_name']).where('id', 'in', ids).execute()
        ).map((user) => [user.id, user.display_name]),
  );
  const owner = (await ownersOf(system, [row]))[0]?.owner ?? null;
  return {
    projectId: row.id,
    owner,
    members: rows.map((member): CodeProjectMember => ({
      userId: member.user_id,
      displayName: names.get(member.user_id) ?? '',
      addedAt: new Date(member.added_at).toISOString(),
    })),
    canManage: mayManage(principal, placeOf(row)),
    // Every project takes members since accounts phase 3 (2026-12-04: a personal one too).
    acceptsMembers: true,
    viewerId: principal.userId,
  };
}

/**
 * Adds the person `userId` to the project (from any organisation; a personal project too, 2026-12-04): they then
 * open it and work in it, and never manage it. Refused: an unknown or disabled person (`not_found`), the personal
 * project's own owner (`validation`). Twice is once. `system`: the handle people are found with (a person from another
 * organisation is outside the tenant's `users`).
 */
export async function addMember(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  userId: string,
  system: Kysely<CoreTables> = base,
): Promise<void> {
  const db = projectsDb(base);
  const row = await visibleOr404(db, principal, projectId);
  requireManage(principal, row);
  if (!isUuid(userId)) throw notFound('The person');
  const person = await peopleOf(system)
    .selectFrom('users')
    .select('id')
    .where('id', '=', userId)
    .where('disabled_at', 'is', null)
    .executeTakeFirst();
  if (person === undefined) throw notFound('The person');
  if (row.scope === 'personal' && row.owner_id === person.id) {
    throw validation('This is their own project: they need no sharing.');
  }
  await db
    .insertInto('code_project_members')
    .values({ project_id: row.id, user_id: person.id, added_by: principal.userId, added_at: services.now() })
    .onConflict((oc) => oc.columns(['project_id', 'user_id']).doNothing())
    .execute();
  await services.hooks.accessChanged(base, [person.id]);
}

/**
 * Adds the person a request names: by id (picked from `listShareablePeople`) or by the address of their account (the
 * panel's form). The project and the right to change it are checked first, so an address is looked up only for
 * someone who may add members: nobody else learns whether it has an account. `system`: the handle accounts are found
 * with (a person from another organisation is outside the tenant's).
 */
export async function addMemberBy(
  base: Kysely<CoreTables>,
  system: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  request: AddCodeProjectMemberRequest,
): Promise<void> {
  if ('userId' in request) {
    await addMember(base, services, principal, projectId, request.userId, system);
    return;
  }
  await addMemberByEmail(base, system, services, principal, projectId, request.email);
}

/** Adds the person whose account has `email` (see `addMemberBy`). */
export async function addMemberByEmail(
  base: Kysely<CoreTables>,
  system: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  email: string,
): Promise<void> {
  const row = await visibleOr404(projectsDb(base), principal, projectId);
  requireManage(principal, row);
  const user = await peopleOf(system)
    .selectFrom('users')
    .select('id')
    .where('email_normalized', '=', normalizeEmail(email))
    .executeTakeFirst();
  if (user === undefined) throw notFound('The person');
  await addMember(base, services, principal, row.id, user.id, system);
}

/**
 * The people `principal` may share the project with (its managers only, no admin right needed): every enabled person
 * but the personal project's owner and its members, by name. `system`: the handle people are read with.
 */
export async function listShareablePeople(
  base: Kysely<CoreTables>,
  system: Kysely<CoreTables>,
  principal: Principal,
  projectId: string,
): Promise<ShareablePeopleList> {
  const db = projectsDb(base);
  const row = await visibleOr404(db, principal, projectId);
  requireManage(principal, row);
  const members = new Set(
    (await db.selectFrom('code_project_members').select('user_id').where('project_id', '=', row.id).execute()).map(
      (member) => member.user_id,
    ),
  );
  const people = await peopleOf(system)
    .selectFrom('users')
    .select(['id', 'display_name', 'email'])
    .where('disabled_at', 'is', null)
    .orderBy('display_name')
    .orderBy('id')
    .execute();
  return {
    projectId: row.id,
    people: people
      .filter((person) => !members.has(person.id) && !(row.scope === 'personal' && person.id === row.owner_id))
      .map((person) => ({ userId: person.id, displayName: person.display_name, email: person.email })),
  };
}

export async function removeMember(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  userId: string,
): Promise<void> {
  const db = projectsDb(base);
  const row = await visibleOr404(db, principal, projectId);
  if (!isUuid(userId)) throw notFound('The person');
  // Anyone may leave; removing someone else needs the right to change the project.
  if (userId !== principal.userId) requireManage(principal, row);
  await db.deleteFrom('code_project_members').where('project_id', '=', row.id).where('user_id', '=', userId).execute();
  await services.hooks.accessChanged(base, [userId]);
}
