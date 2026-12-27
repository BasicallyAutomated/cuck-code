/**
 * Where a project's folder is (A1.21, L.14): the project's folder setting (`project_folder_settings.folder`, 0002), a
 * path RELATIVE to the projects root, so a setting can never name a place outside it. Every project made since L.14
 * has one: `<its readable name>`, or `AutoHUB/<its readable name>` for a project linked to AutoHUB (./names.ts). A
 * Scratch project (P.20) lives in the app's scratch area, `<projects root>/scratch/<project>`, until it is promoted.
 * A project from before L.14 with no setting still answers the old place, `<projects root>/<scope>/<owner>/<project>`
 * (../storage/root.ts › projectDir), until the one-time move (./move.ts) gives it its readable folder.
 *
 * `openForCode` (../code/workspace.ts) answers this folder, so every session, editor and tool host of the project
 * works in it; the sweep, "move to project", backups, safety scans, imports and previews read it too
 * (`folderOfPlace`).
 */
import { mkdir, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { projectsRoot } from '../storage/module.ts';
import { projectDir, type ProjectPlace } from '../storage/root.ts';
import { firstFreeFolder, folderKey } from './names.ts';
import { foldersDb } from './repo.ts';

/** The app's scratch area, under the projects root. */
export const SCRATCH_AREA = 'scratch';

const within = (parent: string, child: string): boolean => child === parent || child.startsWith(parent + path.sep);

/** A folder setting as an absolute path under `root`; refused when it is absolute or climbs out. */
export function folderUnder(root: string, relative: string): string {
  const parts = relative.split(/[\\/]/);
  if (path.isAbsolute(relative) || relative.includes('\0') || parts.some((part) => part === '..' || part === ''))
    throw forbidden("A project's folder is a path inside the projects root.");
  return path.join(root, ...parts);
}

export interface FolderSettings {
  readonly folder: string | null;
  readonly scratch: boolean;
  readonly outsideWrites: boolean;
}

const NO_SETTINGS: FolderSettings = { folder: null, scratch: false, outsideWrites: false };

export async function folderSettings(db: Kysely<CoreTables>, projectId: string): Promise<FolderSettings> {
  const row = await foldersDb(db)
    .selectFrom('project_folder_settings')
    .select(['folder', 'scratch', 'outside_writes'])
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  return row === undefined
    ? NO_SETTINGS
    : { folder: row.folder, scratch: row.scratch, outsideWrites: row.outside_writes };
}

/** Changes the project's folder settings (a project made after the 0001 migration has no row yet: it gets one). */
export async function setFolderSettings(
  db: Kysely<CoreTables>,
  projectId: string,
  patch: Partial<FolderSettings>,
  now: Date,
): Promise<void> {
  const values = {
    ...(patch.folder === undefined ? {} : { folder: patch.folder }),
    ...(patch.scratch === undefined ? {} : { scratch: patch.scratch }),
    ...(patch.outsideWrites === undefined ? {} : { outside_writes: patch.outsideWrites }),
    updated_at: now,
  };
  await foldersDb(db)
    .insertInto('project_folder_settings')
    .values({ project_id: projectId, ...values })
    .onConflict((conflict) => conflict.column('project_id').doUpdateSet(values))
    .execute();
}

/**
 * The project's folder (absolute, not necessarily made yet). `settings` false: an app without this module (its
 * table is not there), where every project has the default folder.
 */
export async function projectFolderOf(
  db: Kysely<CoreTables>,
  root: string,
  place: ProjectPlace,
  settings = true,
): Promise<string> {
  if (!settings) return projectDir(root, place);
  const { folder } = await folderSettings(db, place.id);
  return folder === null ? projectDir(root, place) : folderUnder(root, folder);
}

/** Makes the folder (owner only) and answers its real path, refused when it would land outside the root. */
export async function ensureFolder(root: string, dir: string): Promise<string> {
  if (!within(root, dir)) throw forbidden('That folder is outside the storage root.');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const real = await realpath(dir);
  const realRoot = await realpath(root);
  if (!within(realRoot, real)) throw forbidden('That folder is outside the storage root.');
  return real;
}

/** The project's folder, as every reader outside this module asks for it (the default when the module is off). */
export async function folderOfPlace(
  services: AppServices,
  db: Kysely<CoreTables>,
  place: ProjectPlace,
): Promise<string> {
  return projectFolderOf(db, await projectsRoot(services), place, moduleRuns(services, 'project-folders'));
}

/** The names already in `dir` (lower case; none when it does not exist). */
async function namesIn(dir: string): Promise<ReadonlySet<string>> {
  const entries = await readdir(dir).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  return new Set(entries.map(folderKey));
}

/**
 * A free readable folder for a project called `name` (relative to `root`; under `AutoHUB/` when `linked`): one no
 * other project's setting names and nothing on disk occupies. `self` is the project's own id, whose current setting
 * does not count as taken (a project choosing again keeps a name it already holds).
 */
export async function pickFolder(
  db: Kysely<CoreTables>,
  root: string,
  name: string,
  options: {
    readonly linked: boolean;
    readonly self?: string;
    /** Folders (folderKey) to treat as taken besides the stored ones (a dry run's earlier picks). */
    readonly alsoTaken?: ReadonlySet<string>;
  },
): Promise<string> {
  const rows = await foldersDb(db)
    .selectFrom('project_folder_settings')
    .select(['project_id', 'folder'])
    .where('folder', 'is not', null)
    .execute();
  const own = rows.find((row) => row.project_id === options.self)?.folder ?? null;
  const used = new Set(rows.filter((row) => row.project_id !== options.self).map((row) => folderKey(row.folder ?? '')));
  const disk = new Map<string, ReadonlySet<string>>();
  return firstFreeFolder(name, options.linked, async (relative) => {
    const key = folderKey(relative);
    if (used.has(key) || options.alsoTaken?.has(key) === true) return true;
    if (own !== null && folderKey(own) === key) return false;
    const parent = path.dirname(relative);
    let names = disk.get(parent);
    if (names === undefined) {
      names = await namesIn(parent === '.' ? root : folderUnder(root, parent));
      disk.set(parent, names);
    }
    return names.has(folderKey(path.basename(relative)));
  });
}

/** A project's folder by id (absolute; null when there is no such project): for tests and tools that hold only an id. */
export async function folderOfProject(services: AppServices, projectId: string): Promise<string | null> {
  const row = await services.db
    .$extendTables<{
      code_projects: { id: string; scope: ProjectPlace['scope']; org_id: string | null; owner_id: string | null };
    }>()
    .selectFrom('code_projects')
    .select(['id', 'scope', 'org_id', 'owner_id'])
    .where('id', '=', projectId)
    .executeTakeFirst();
  if (row === undefined) return null;
  return folderOfPlace(services, services.db, {
    id: row.id,
    scope: row.scope,
    orgId: row.org_id,
    ownerId: row.owner_id,
  });
}
