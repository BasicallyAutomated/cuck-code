/**
 * Deleting a coding project (`getCodeProjectDeletion`, `deleteCodeProject`): what it would do, then doing it.
 *
 *   who      the right to change the project (./projects-service.ts › mayManage): out of scope is `not_found`, in
 *            scope without that right is `forbidden`;
 *   refused  while any of its sessions answers or waits on someone (`conflict`): the caller's own are named, other
 *            people's counted (a session is its person's);
 *   goes     its row, and with it (every table names the project `on delete cascade`) its sessions, their turns,
 *            checkpoints' records and cards, its members, settings, secrets, schedules, automations and the rest;
 *            its open terminals and test runs (closed first, by the caller: ./projects-module.ts); every module's
 *            hold on it outside this database (`releaseProject`: app-link unlinks its hub job, so the hub's Code tab
 *            shows it gone rather than broken) — before the rows, so a refused unlink is still reported;
 *   files    its folder is removed ONLY when its real path is inside the projects root (PROJECTS_ROOT) and no other
 *            project's folder is it, holds it or is inside it. A folder reached through a link to somewhere else on
 *            disk keeps its files: the link is removed, the folder and the repository's own history stay, and only
 *            the app's hidden checkpoint refs of the project's sessions leave it. The confirm says which.
 *
 * Audited `project.deleted` in the organisation's log (when there is one) and logged.
 */
import { execFile } from 'node:child_process';
import { lstat, realpath, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Kysely } from 'kysely';
import type { CodeProjectDeleted, CodeProjectDeletion, CodeProjectFilesFate } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, forbidden, notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { projectFolderOf } from '../project-folders/folder.ts';
import { projectsRoot } from '../storage/module.ts';
import { CHECKPOINT_REF_PREFIX } from '../../../packages/tool-host/src/node/checkpoints.ts';
import { projectsDb } from './projects-repo.ts';
import type { ProjectPlace } from '../storage/root.ts';
import { mayManage, openableProjects } from './projects-service.ts';
import { removeEngineFiles } from '../sessions/engine-files.ts';

const run = promisify(execFile);

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type HeldTables = {
  agent_sessions: { id: string; project_id: string; user_id: string; title: string; status: string };
  app_link_project_jobs: { project_id: string };
};

/** A session in these states is answering or waiting on someone (the contract's `running` and `waiting`). */
const BUSY = ['running', 'parked', 'waiting'] as const;

const placeOf = (row: {
  readonly id: string;
  readonly scope: ProjectPlace['scope'];
  readonly org_id: string | null;
  readonly owner_id: string | null;
}): ProjectPlace => ({ id: row.id, scope: row.scope, orgId: row.org_id, ownerId: row.owner_id });

const within = (parent: string, child: string): boolean => child === parent || child.startsWith(parent + path.sep);
const strictlyWithin = (parent: string, child: string): boolean => child.startsWith(parent + path.sep);

interface Target {
  readonly row: { readonly id: string; readonly name: string; readonly scope: 'server' | 'org' | 'personal' };
  readonly place: ProjectPlace;
  /** The folder as the app spells it (under the root). */
  readonly folder: string;
  /** Its real path, or null when it does not exist. */
  readonly real: string | null;
  readonly files: CodeProjectFilesFate;
}

async function realOrNull(target: string): Promise<string | null> {
  return realpath(target).catch(() => null);
}

/** Every other project's folder, as real paths where they exist (the spelling where they do not). */
async function otherFolders(services: AppServices, root: string, projectId: string): Promise<readonly string[]> {
  const rows = await projectsDb(services.db)
    .selectFrom('code_projects')
    .select(['id', 'scope', 'org_id', 'owner_id'])
    .where('id', '!=', projectId)
    .execute();
  const settings = moduleRuns(services, 'project-folders');
  return Promise.all(
    rows.map(async (row) => {
      const folder = await projectFolderOf(services.db, root, placeOf(row), settings).catch(() => null);
      return folder === null ? '' : ((await realOrNull(folder)) ?? folder);
    }),
  );
}

/**
 * Whether `real` (the project's folder, resolved) may be removed: strictly inside the root, and neither another
 * project's folder nor one holding or held by one.
 */
async function removable(services: AppServices, root: string, projectId: string, real: string): Promise<boolean> {
  if (!strictlyWithin(root, real)) return false;
  for (const other of await otherFolders(services, root, projectId)) {
    if (other === '') continue;
    if (within(real, other) || within(other, real)) return false;
  }
  return true;
}

async function targetOf(services: AppServices, principal: Principal, projectId: string): Promise<Target> {
  if (!isUuid(projectId)) throw notFound('The project');
  const row = await openableProjects(projectsDb(services.db), principal)
    .where('p.id', '=', projectId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The project');
  const place = placeOf(row);
  const root = await projectsRoot(services);
  const folder = await projectFolderOf(services.db, root, place, moduleRuns(services, 'project-folders'));
  const real = await realOrNull(folder);
  // A folder never made (or already gone) has nothing to keep: it counts as removed.
  const files: CodeProjectFilesFate =
    real === null || (await removable(services, root, row.id, real)) ? 'removed' : 'kept';
  return { row: { id: row.id, name: row.name, scope: row.scope }, place, folder, real, files };
}

/** The project's sessions (none when the sessions module does not run in this app). */
async function sessionsOf(services: AppServices, db: Kysely<CoreTables>, projectId: string) {
  if (!moduleRuns(services, 'sessions')) return [];
  return db
    .$extendTables<HeldTables>()
    .selectFrom('agent_sessions')
    .select(['id', 'user_id', 'title', 'status'])
    .where('project_id', '=', projectId)
    .execute();
}

async function linkedToHub(services: AppServices, projectId: string): Promise<boolean> {
  if (!moduleRuns(services, 'app-link')) return false;
  const row = await services.db
    .$extendTables<HeldTables>()
    .selectFrom('app_link_project_jobs')
    .select('project_id')
    .where('project_id', '=', projectId)
    .executeTakeFirst()
    .catch(() => undefined);
  return row !== undefined;
}

function runningOf(
  principal: Principal,
  sessions: readonly { readonly user_id: string; readonly title: string; readonly status: string }[],
): CodeProjectDeletion['running'] {
  const busy = sessions.filter((session) => (BUSY as readonly string[]).includes(session.status));
  const own = busy.filter((session) => session.user_id === principal.userId);
  return {
    titles: own.map((session) => session.title),
    others: busy.length - own.length,
  };
}

/** What deleting the project would do, and what stops it now. */
export async function projectDeletion(
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<CodeProjectDeletion> {
  const target = await targetOf(services, principal, projectId);
  const sessions = await sessionsOf(services, services.db, target.row.id);
  return {
    projectId: target.row.id,
    name: target.row.name,
    canDelete: mayManage(principal, target.place),
    folder: target.real ?? target.folder,
    files: target.files,
    sessions: sessions.length,
    running: runningOf(principal, sessions),
    linkedToHub: await linkedToHub(services, target.row.id),
  };
}

/** Removes the app's hidden checkpoint refs of `sessionIds` from a repository the delete leaves in place. */
async function dropCheckpointRefs(services: AppServices, dir: string, sessionIds: readonly string[]): Promise<void> {
  for (const sessionId of sessionIds) {
    const prefix = `${CHECKPOINT_REF_PREFIX}/${sessionId}/`;
    try {
      const listed = await run('git', ['-C', dir, 'for-each-ref', '--format=%(refname)', prefix]);
      for (const ref of listed.stdout.split('\n').filter((line) => line.startsWith(prefix))) {
        await run('git', ['-C', dir, 'update-ref', '-d', ref]);
      }
    } catch (error) {
      // Not a repository, or no git: nothing of the app's is in it.
      services.log.debug({ err: error, sessionId }, 'code: no checkpoint refs to remove from a kept folder');
    }
  }
}

/** Removes the folder (inside the root) or, for one reached through a link, the link (its files stay). */
async function settleFiles(
  services: AppServices,
  target: Target,
  sessionIds: readonly string[],
): Promise<CodeProjectDeleted['files']> {
  if (target.real === null) return 'removed';
  const root = await projectsRoot(services);
  try {
    if (target.files === 'removed') {
      // Checked again now: the folder must still resolve inside the root (nothing swapped it for a link meanwhile).
      const now = await realOrNull(target.folder);
      if (now === null) return 'removed';
      if (projectDeleteSeams.mutant === 'removeOutside' || (await removable(services, root, target.row.id, now))) {
        await rm(now, { recursive: true, force: true });
        return 'removed';
      }
      services.log.warn({ projectId: target.row.id }, 'code: a deleted project’s folder is no longer inside; kept');
      await dropCheckpointRefs(services, now, sessionIds);
      return 'kept';
    }
    await dropCheckpointRefs(services, target.real, sessionIds);
    // The app's own link to the folder (its spelling is under the root) goes; what it points at stays.
    const parent = await realOrNull(path.dirname(target.folder));
    const link = await lstat(target.folder).catch(() => null);
    if (link?.isSymbolicLink() === true && parent !== null && within(root, parent)) await unlink(target.folder);
    return 'kept';
  } catch (error) {
    services.log.warn({ err: error, projectId: target.row.id }, 'code: a deleted project’s folder was not removed');
    return 'failed';
  }
}

/** Testing seam: a planted mutant (a negative control: the proof must fail under it) that skips one rule. */
export const projectDeleteSeams: { mutant: 'ignoreRunning' | 'removeOutside' | 'skipRelease' | undefined } = {
  mutant: undefined,
};

/**
 * Deletes the project (see the file header). `beforeRows` closes what this process holds live for it (terminals,
 * test runs): called once the checks passed, before anything is removed.
 */
export async function deleteProject(
  services: AppServices,
  principal: Principal,
  projectId: string,
  options: { readonly ip?: string; readonly beforeRows?: (projectId: string) => Promise<void> } = {},
): Promise<CodeProjectDeleted> {
  const target = await targetOf(services, principal, projectId);
  if (!mayManage(principal, target.place)) throw forbidden('You cannot delete this project.');
  const sessions = await sessionsOf(services, services.db, target.row.id);
  const running = runningOf(principal, sessions);
  if (projectDeleteSeams.mutant !== 'ignoreRunning' && (running.titles.length > 0 || running.others > 0)) {
    const named = running.titles.map((title) => `“${title}”`).join(', ');
    const others = running.others > 0 ? `${String(running.others)} of other people’s` : '';
    throw conflict(`Stop the project’s running sessions first: ${[named, others].filter(Boolean).join(' and ')}.`);
  }
  const files: Target = projectDeleteSeams.mutant === 'removeOutside' ? { ...target, files: 'removed' } : target;
  await options.beforeRows?.(target.row.id);
  const released =
    projectDeleteSeams.mutant === 'skipRelease' ? [] : await services.hooks.releaseProject(target.row.id);
  // By kind (one today, `hub-job`; a new kind is a new field of the answer).
  const hubJob = released.find((entry) => entry.kind === 'hub-job');
  const removed: Record<string, Readonly<Record<string, number>>> = {};
  for (const entry of released) if (entry.kind === 'removed') removed[entry.module] = entry.removed;
  await services.db.transaction().execute(async (tx) => {
    await projectsDb(tx).deleteFrom('code_projects').where('id', '=', target.row.id).execute();
    // Its last known name outlives it, so the spend report can still say what the kept ledger rows were for.
    await projectsDb(tx)
      .insertInto('code_deleted_projects')
      .values({ id: target.row.id, org_id: target.place.orgId, name: target.row.name, deleted_at: services.now() })
      .onConflict((conflict) => conflict.column('id').doNothing())
      .execute();
    const orgId = principal.org?.id;
    if (orgId !== undefined) {
      await services.hooks.recordAudit(tx, {
        orgId,
        action: 'project.deleted',
        actorId: principal.userId,
        actorName: principal.displayName,
        targetKind: 'project',
        targetId: target.row.id,
        targetLabel: target.row.name,
        ipAddress: options.ip ?? null,
        details: { scope: target.row.scope, sessions: sessions.length, files: files.files },
      });
    }
  });
  const fate = await settleFiles(
    services,
    files,
    sessions.map((session) => session.id),
  );
  // The sessions' Claude Code attachments, kept outside every project, go with them.
  await removeEngineFiles(
    services,
    sessions.map((session) => session.id),
  );
  services.log.info(
    { projectId: target.row.id, sessions: sessions.length, files: fate, hub: hubJob?.ok ?? null },
    'code: project deleted',
  );
  return {
    projectId: target.row.id,
    sessions: sessions.length,
    files: fate,
    hub: hubJob === undefined ? null : hubJob.ok ? 'unlinked' : 'failed',
    removed,
  };
}
