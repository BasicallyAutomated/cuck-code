/**
 * Project folders' records (A1.22, A1.23): the log of writes outside a project folder, who may make them, and the
 * stray files sessions left outside every project folder, with "move to project" and "delete".
 *
 * The gate (./wiring.ts) writes the rows on the system handle; the board and its actions run on the caller's own
 * handle (row-level security in the old hosted build: a row is visible with its project), after `openForCode` checked the
 * caller's access: the board needs the project, an action the right to change it.
 * A stray is only ever the file the session left: move and delete refuse anything but a regular file (never a
 * symlink, never a folder), anything inside the projects root, and a file on another machine.
 */
import { lstat } from 'node:fs/promises';
import type { Kysely } from 'kysely';
import type {
  MoveProjectFolderStrayRequest,
  ProjectFolderBoard,
  ProjectFolderStray,
  ProjectFolderWrite,
  RenameProjectFolderRequest,
} from '../../../src/api/contract/index.ts';
import { kindOfFile, type OutsideWriteEntry, type StraySighting } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, notFound } from '../../core/errors.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { managesProject } from '../skills/rights.ts';
import { projectsRoot } from '../storage/module.ts';
import { projectFolderLayout } from '../storage/root.ts';
import { isInsideRoot, relocate, removeFile } from './files.ts';
import { folderSettings, projectFolderOf, setFolderSettings } from './folder.ts';
import { renameProjectFolder } from './move.ts';
import { DEFAULT_RETENTION_DAYS, foldersDb } from './repo.ts';

export const HUB_MACHINE = 'hub';
const WRITES_SHOWN = 50;

export const layoutOf = (services: Pick<AppServices, 'config'>) => projectFolderLayout(services.config.PROJECT_FOLDER);

export async function retentionDays(db: Kysely<CoreTables>, projectId: string): Promise<number> {
  const row = await foldersDb(db)
    .selectFrom('project_folder_settings')
    .select('scratch_retention_days')
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  return row?.scratch_retention_days ?? DEFAULT_RETENTION_DAYS;
}

/**
 * Whether sessions may write outside the project folder (still with a stated reason each time): the project's own
 * setting (`project_folder_settings.outside_writes`), which the one person turns on or off.
 */
export async function mayWriteOutside(db: Kysely<CoreTables>, projectId: string, _userId: string): Promise<boolean> {
  return (await folderSettings(db, projectId)).outsideWrites;
}

export interface Who {
  readonly projectId: string;
  readonly userId: string;
}

export async function recordOutsideWrite(services: AppServices, who: Who, entry: OutsideWriteEntry): Promise<void> {
  await foldersDb(services.db)
    .insertInto('project_folder_writes')
    .values({
      project_id: who.projectId,
      session_id: entry.sessionId,
      user_id: who.userId,
      tool: entry.tool,
      path: entry.path,
      reason: entry.reason,
      outcome: entry.outcome,
      at: new Date(entry.at),
    })
    .execute();
}

export async function recordStray(
  services: AppServices,
  who: Who,
  sighting: StraySighting,
  machine: string = HUB_MACHINE,
): Promise<void> {
  await foldersDb(services.db)
    .insertInto('project_folder_strays')
    .values({
      project_id: who.projectId,
      session_id: sighting.sessionId,
      user_id: who.userId,
      machine,
      path: sighting.path,
      via: sighting.via,
      reason: sighting.reason,
      size_bytes: sighting.size,
      seen_at: new Date(sighting.at),
      resolution: null,
      resolved_to: null,
      resolved_at: null,
    })
    .onConflict((conflict) => conflict.columns(['session_id', 'machine', 'path']).doNothing())
    .execute();
}

async function canWork(db: Kysely<CoreTables>, services: AppServices, principal: Principal, projectId: string) {
  return openForCode(db, services, principal, projectId, 'work').then(
    () => true,
    () => false,
  );
}

export async function boardFor(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<ProjectFolderBoard> {
  const project = await openForCode(db, services, principal, projectId, 'read');
  const fdb = foldersDb(db);
  const strays = await fdb
    .selectFrom('project_folder_strays')
    .selectAll()
    .where('project_id', '=', project.id)
    .where('resolution', 'is', null)
    .orderBy('seen_at', 'desc')
    .execute();
  // A file on this disk that is no longer where the session left it is marked gone, and leaves the list. The marks
  // are written last, after every file check: the request's write transaction begins at its first write and holds
  // SQLite's writer, so no file IO may come after it.
  const present: typeof strays = [];
  const gone: string[] = [];
  for (const row of strays) {
    if (row.machine === HUB_MACHINE && (await lstat(row.path).catch(() => null)) === null) gone.push(row.id);
    else present.push(row);
  }
  const writes = await fdb
    .selectFrom('project_folder_writes')
    .selectAll()
    .where('project_id', '=', project.id)
    .orderBy('at', 'desc')
    .limit(WRITES_SHOWN)
    .execute();
  const scratchRetentionDays = await retentionDays(db, project.id);
  const { folder } = await folderSettings(db, project.id);
  const mayWrite = await mayWriteOutside(db, project.id, principal.userId);
  const canManage = await canWork(db, services, principal, project.id);
  for (const id of gone) await resolve(db, services, id, 'gone', null);
  return {
    projectId: project.id,
    folders: layoutOf(services).folders,
    scratchRetentionDays,
    folder,
    viewerId: principal.userId,
    mayWriteOutside: mayWrite,
    canManage,
    strays: present.map((row): ProjectFolderStray => ({
      id: row.id,
      sessionId: row.session_id,
      userId: row.user_id,
      path: row.path,
      via: row.via,
      reason: row.reason,
      sizeBytes: row.size_bytes,
      seenAt: new Date(row.seen_at).toISOString(),
      machine: row.machine,
      actionable: row.machine === HUB_MACHINE,
      suggestedKind: kindOfFile(row.path),
    })),
    writes: writes.map((row): ProjectFolderWrite => ({
      id: row.id,
      sessionId: row.session_id,
      userId: row.user_id,
      tool: row.tool,
      path: row.path,
      reason: row.reason,
      outcome: row.outcome,
      at: new Date(row.at).toISOString(),
    })),
  };
}

async function openStray(db: Kysely<CoreTables>, services: AppServices, projectId: string, strayId: string) {
  if (!isUuid(strayId)) throw notFound('The file');
  const row = await foldersDb(db)
    .selectFrom('project_folder_strays')
    .selectAll()
    .where('id', '=', strayId)
    .where('project_id', '=', projectId)
    .where('resolution', 'is', null)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The file');
  if (row.machine !== HUB_MACHINE) throw forbidden('That file is on another machine; it can only be listed here.');
  const root = await projectsRoot(services);
  if (await isInsideRoot(root, row.path)) throw forbidden('That file is inside a project folder already.');
  const stat = await lstat(row.path).catch(() => null);
  // Gone already (someone moved it): the board's next read marks it so; this action answers that it is not there.
  if (stat === null) throw notFound('The file');
  if (!stat.isFile()) throw forbidden('Only a file the session left can be moved or deleted.');
  return { row, root };
}

async function resolve(
  db: Kysely<CoreTables>,
  services: AppServices,
  strayId: string,
  how: 'moved' | 'deleted' | 'gone',
  to: string | null,
) {
  await foldersDb(db)
    .updateTable('project_folder_strays')
    .set({ resolution: how, resolved_to: to, resolved_at: services.now() })
    .where('id', '=', strayId)
    .execute();
}

export async function moveStray(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  strayId: string,
  body: MoveProjectFolderStrayRequest,
): Promise<ProjectFolderBoard> {
  await openForCode(db, services, principal, projectId, 'work');
  const { row, root } = await openStray(db, services, projectId, strayId);
  const target = await openForCode(db, services, principal, body.targetProjectId ?? projectId, 'work');
  const kind = body.kind ?? kindOfFile(row.path);
  const kept = kind === 'scratch' ? 'output' : kind;
  const relative = await relocate(
    root,
    await projectFolderOf(db, root, target.place),
    layoutOf(services),
    kept,
    row.path,
  );
  return resolvedOnBoard(db, services, principal, projectId, strayId, 'moved', `${target.id}:${relative}`);
}

export async function deleteStray(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  strayId: string,
): Promise<ProjectFolderBoard> {
  await openForCode(db, services, principal, projectId, 'work');
  const { row } = await openStray(db, services, projectId, strayId);
  await removeFile(row.path);
  return resolvedOnBoard(db, services, principal, projectId, strayId, 'deleted', null);
}

/**
 * The board after a stray was moved or deleted: read first (its file checks), the resolution written last, so the
 * request's write transaction never holds SQLite's writer across file IO.
 */
async function resolvedOnBoard(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  strayId: string,
  how: 'moved' | 'deleted',
  to: string | null,
): Promise<ProjectFolderBoard> {
  const board = await boardFor(db, services, principal, projectId);
  await resolve(db, services, strayId, how, to);
  return { ...board, strays: board.strays.filter((stray) => stray.id !== strayId) };
}

/**
 * Renames the project's folder (L.14): the folder and its stored setting move together, refused while a session of
 * the project answers. Runs on the system handle (the move reads the project set itself; ./move.ts), after the
 * caller's own handle checked the right to change the project.
 */
export async function renameFolder(
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: RenameProjectFolderRequest,
): Promise<ProjectFolderBoard> {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const project = await withTenant(services.db, tenant, (db) =>
    openForCode(db, services, principal, projectId, 'work'),
  );
  await renameProjectFolder(services, project.id, body.name);
  return withTenant(services.db, tenant, (db) => boardFor(db, services, principal, projectId));
}

export async function setOutsideWriter(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  userId: string,
  allowed: boolean,
): Promise<ProjectFolderBoard> {
  const project = await openForCode(db, services, principal, projectId, 'read');
  if (!managesProject(principal, project.place))
    throw forbidden("Only the project's managers can say who may write outside it.");
  if (!isUuid(userId)) throw notFound('The person');
  // The project's own setting (one person, no permission system), named by that person.
  if (userId !== principal.userId) throw notFound('The person');
  // The board first (its file checks), the setting written after: no file IO once the write transaction began.
  const board = await boardFor(db, services, principal, projectId);
  await setFolderSettings(db, project.id, { outsideWrites: allowed }, services.now());
  return { ...board, mayWriteOutside: await mayWriteOutside(db, project.id, principal.userId) };
}
