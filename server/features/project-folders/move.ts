/**
 * The one-time move to readable folders (L.14). Before L.14 a project lived at `<root>/org/<org id>/<project id>`
 * (or `person/<person id>/<project id>`), its data in `.app` (the engine's default when nothing named the brand) or
 * `.cuck` (the CLI's), and the previews' builds under each `org/<id>`. Since L.14:
 *
 *   <root>/<readable name>            a project (./names.ts), its folder stored in `project_folder_settings.folder`
 *   <root>/AutoHUB/<readable name>    a project linked to AutoHUB (a Launch Site job, ../app-link)
 *   <project>/<app folder>            ONE folder per project for the app's rules, written tools, plans, knowledge,
 *                                     lanes and scratch (PROJECT_FOLDER = APP_FOLDER, from the brand)
 *   <root>/.cc-builds                 the previews' builds, one folder for the app
 *
 * The engine runs this at every start, after the migrations and before it listens, so no session is answering
 * (`PROJECT_FOLDER_MOVE`, server/core/config.ts):
 *
 *   apply    (default) move what is still in the old layout; nothing left to move: nothing happens
 *   dry-run  write the plan (`<root>/.folder-moves/<time>-plan.json`) and the log line, move nothing
 *   rollback undo the newest applied move from its journal (and move nothing while it stays set)
 *   off      do nothing
 *
 * Every step is written to the journal (`<root>/.folder-moves/<time>.json`, 0600) BEFORE the next one starts: a
 * project's folder is renamed, then its setting rewritten (renamed back if the write fails); each data folder and
 * build folder is a rename. Rollback walks the journal backwards. Nothing is ever deleted: a legacy folder that holds
 * something the app did not make, or a name both places hold, is left where it is and named in the journal's
 * `left` list. Emptied old folders (`org/<id>`, `person/<id>`) are removed only when empty; `server/` stays (runs and
 * evaluations work there).
 */
import { chmod, lstat, mkdir, readdir, readFile, rename, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { BUILDS_FOLDER } from '../previews/bundle.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import { projectsRoot } from '../storage/module.ts';
import { projectDir } from '../storage/root.ts';
import { ensureFolder, folderUnder, pickFolder, setFolderSettings } from './folder.ts';
import { legacyDataFolders } from './legacy-folders.ts';
import { folderKey, isAutohubFolder, isRootLevelFolder } from './names.ts';
import { foldersDb } from './repo.ts';

export { legacyDataFolders };

export const FOLDER_MOVE_MODES = ['apply', 'dry-run', 'rollback', 'off'] as const;
export type FolderMoveMode = (typeof FOLDER_MOVE_MODES)[number];

/** Where the journals and plans are (a dot-folder: never a project's readable name). */
export const MOVES_FOLDER = '.folder-moves';

/** What the app keeps in its per-project folder: a legacy folder holding anything else is not moved. */
const OURS: ReadonlySet<string> = new Set([
  'plans',
  'scratch',
  'knowledge',
  'lanes',
  'sync',
  'rules',
  'tools',
  'config.json',
  'output-styles',
  'worktrees',
  'screenshots',
  'brief',
  'briefs',
  'checkpoints',
]);

export type JournalStep =
  | {
      readonly kind: 'project';
      readonly projectId: string;
      readonly name: string;
      /** The old folder (absolute), or null when the project had none on disk (only its setting changes). */
      readonly from: string | null;
      /** The new folder, relative to the root (the new setting). */
      readonly to: string;
      /** The setting before (null: the old default by id). */
      readonly previous: string | null;
    }
  | { readonly kind: 'rename'; readonly from: string; readonly to: string; readonly why: 'data' | 'builds' };

export interface FolderMoveJournal {
  readonly version: 1;
  readonly root: string;
  readonly startedAt: string;
  status: 'planned' | 'applying' | 'applied' | 'failed' | 'rolled-back';
  readonly steps: JournalStep[];
  /** What was left in place, and why. */
  readonly left: { readonly path: string; readonly why: string }[];
  error?: string;
}

interface ProjectRow {
  readonly id: string;
  readonly name: string;
  readonly scope: 'server' | 'org' | 'personal';
  readonly org_id: string | null;
  readonly owner_id: string | null;
}

const exists = async (target: string): Promise<boolean> => (await lstat(target).catch(() => null)) !== null;
const isDir = async (target: string): Promise<boolean> =>
  (await lstat(target).catch(() => null))?.isDirectory() === true;

/** Whether any session of the project is answering now (its folder must not move under it). */
export async function projectAnswering(services: AppServices, projectId: string): Promise<boolean> {
  if (!moduleRuns(services, 'sessions')) return false;
  const rows = await services.db
    .$extendTables<{ agent_sessions: { id: string; project_id: string } }>()
    .selectFrom('agent_sessions')
    .select('id')
    .where('project_id', '=', projectId)
    .execute()
    .catch(() => []);
  const live = liveTurnsOf(services);
  return rows.some((row) => live.running(row.id) !== null);
}

/** The ids of projects linked to an AutoHUB job (none when the link module does not run). */
async function linkedProjects(services: AppServices, db: Kysely<CoreTables>): Promise<ReadonlySet<string>> {
  if (!moduleRuns(services, 'app-link')) return new Set();
  const rows = await db
    .$extendTables<{ app_link_project_jobs: { project_id: string } }>()
    .selectFrom('app_link_project_jobs')
    .select('project_id')
    .execute();
  return new Set(rows.map((row) => row.project_id));
}

const isLegacySetting = (folder: string | null): boolean =>
  folder === null || ['org', 'person', 'server'].includes(folder.split('/')[0] ?? '');

/** Writes the journal (0600, whole, after every step). */
async function save(file: string, journal: FolderMoveJournal): Promise<void> {
  await writeFile(file, `${JSON.stringify(journal, null, 2)}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
}

/** Moves `from` to `to` (a rename; its parent made first). */
async function moveDir(from: string, to: string): Promise<void> {
  await mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
  await rename(from, to);
}

/**
 * Merges `legacy` into `target`: renamed whole when `target` is not there, otherwise child by child (a name both hold
 * stays in `legacy`, listed in `left`). `ours` refuses a legacy folder holding anything outside OURS.
 */
async function mergeInto(
  legacy: string,
  target: string,
  why: 'data' | 'builds',
  step: (s: JournalStep) => Promise<void>,
  left: FolderMoveJournal['left'],
  apply: boolean,
): Promise<void> {
  const entries = await readdir(legacy);
  if (why === 'data') {
    const foreign = entries.filter((entry) => !OURS.has(entry));
    if (foreign.length > 0) {
      left.push({ path: legacy, why: `holds files the app did not make: ${foreign.slice(0, 5).join(', ')}` });
      return;
    }
  }
  if (!(await exists(target))) {
    if (apply) await moveDir(legacy, target);
    await step({ kind: 'rename', from: legacy, to: target, why });
    return;
  }
  for (const entry of entries) {
    const from = path.join(legacy, entry);
    const to = path.join(target, entry);
    if (await exists(to)) {
      left.push({ path: from, why: `the new folder already holds ${entry}` });
      continue;
    }
    if (apply) await moveDir(from, to);
    await step({ kind: 'rename', from, to, why });
  }
  if (apply && (await readdir(legacy)).length === 0) await rmdir(legacy);
}

/** The project folders under the root, after the project moves (absolute). */
async function currentFolders(db: Kysely<CoreTables>, root: string, rows: readonly ProjectRow[]): Promise<string[]> {
  const settings = new Map(
    (await foldersDb(db).selectFrom('project_folder_settings').select(['project_id', 'folder']).execute()).map((r) => [
      r.project_id,
      r.folder,
    ]),
  );
  return rows.map((row) => {
    const folder = settings.get(row.id) ?? null;
    return folder === null
      ? projectDir(root, { id: row.id, scope: row.scope, orgId: row.org_id, ownerId: row.owner_id })
      : folderUnder(root, folder);
  });
}

export interface FolderMoveResult {
  readonly mode: FolderMoveMode;
  /** The journal (or plan) written, or null when there was nothing to do. */
  readonly file: string | null;
  readonly journal: FolderMoveJournal | null;
}

/**
 * The one-time move (see the top of this file). `apply` false is the dry run: the same walk, every step recorded and
 * nothing renamed or rewritten.
 */
export async function moveToReadableFolders(services: AppServices, apply: boolean): Promise<FolderMoveResult> {
  const mode: FolderMoveMode = apply ? 'apply' : 'dry-run';
  const db = services.db;
  const root = await projectsRoot(services);
  const rows = (await projectsDb(db)
    .selectFrom('code_projects')
    .select(['id', 'name', 'scope', 'org_id', 'owner_id'])
    // A chats container has no folder to move (../sessions/projectless-runtime.ts).
    .where('kind', '=', 'project')
    .orderBy('created_at')
    .orderBy('id')
    .execute()) as ProjectRow[];
  const settings = new Map(
    (
      await foldersDb(db).selectFrom('project_folder_settings').select(['project_id', 'folder', 'scratch']).execute()
    ).map((row) => [row.project_id, row]),
  );
  const linked = await linkedProjects(services, db);
  const now = services.now();
  const journal: FolderMoveJournal = {
    version: 1,
    root,
    startedAt: now.toISOString(),
    status: apply ? 'applying' : 'planned',
    steps: [],
    left: [],
  };
  const stamp = now.toISOString().replaceAll(':', '-');
  const file = path.join(root, MOVES_FOLDER, apply ? `${stamp}.json` : `${stamp}-plan.json`);
  // Set inside step(): the cast keeps TypeScript from narrowing it to its first value.
  let opened = false as boolean;
  const step = async (s: JournalStep): Promise<void> => {
    journal.steps.push(s);
    if (!apply) return;
    if (!opened) {
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      opened = true;
    }
    await save(file, journal);
  };
  // A dry run writes no settings, so its picks must not collide with each other: it tracks what it would take.
  const planned = new Set<string>();
  const pick = async (row: ProjectRow, toAutohub: boolean): Promise<string> => {
    const candidate = await pickFolder(db, root, row.name, { linked: toAutohub, self: row.id, alsoTaken: planned });
    planned.add(folderKey(candidate));
    return candidate;
  };

  try {
    // 1. Each project into its readable folder (linked ones under AutoHUB/).
    for (const row of rows) {
      const setting = settings.get(row.id);
      const folder = setting?.folder ?? null;
      if (setting?.scratch === true) continue;
      const toAutohub = linked.has(row.id);
      const legacy = isLegacySetting(folder);
      const needsAutohub =
        toAutohub && folder !== null && !legacy && !isAutohubFolder(folder) && isRootLevelFolder(folder);
      if (!legacy && !needsAutohub) continue;
      const fromAbs =
        folder === null
          ? projectDir(root, { id: row.id, scope: row.scope, orgId: row.org_id, ownerId: row.owner_id })
          : folderUnder(root, folder);
      const from = (await isDir(fromAbs)) ? fromAbs : null;
      const to = await pick(row, toAutohub);
      if (apply) {
        if (from !== null) await moveDir(from, folderUnder(root, to));
        else await ensureFolder(root, folderUnder(root, to));
        try {
          await setFolderSettings(db, row.id, { folder: to }, services.now());
        } catch (error) {
          if (from !== null) await moveDir(folderUnder(root, to), from);
          throw error;
        }
      }
      await step({ kind: 'project', projectId: row.id, name: row.name, from, to, previous: folder });
    }

    // 2. One per-project folder: the legacy data folders into the brand's (only when rules and data share it).
    const target = services.config.PROJECT_FOLDER;
    if (target === services.config.APP_FOLDER) {
      const legacyNames = legacyDataFolders(target);
      const folders = apply
        ? await currentFolders(db, root, rows)
        : rows.map((row) => {
            const made = journal.steps.find((s) => s.kind === 'project' && s.projectId === row.id);
            if (made?.kind === 'project' && made.from !== null) return made.from;
            const folder = settings.get(row.id)?.folder ?? null;
            return folder === null
              ? projectDir(root, { id: row.id, scope: row.scope, orgId: row.org_id, ownerId: row.owner_id })
              : folderUnder(root, folder);
          });
      for (const projectFolder of folders) {
        for (const name of legacyNames) {
          const legacy = path.join(projectFolder, name);
          if (!(await isDir(legacy))) continue;
          await mergeInto(legacy, path.join(projectFolder, target), 'data', step, journal.left, apply);
        }
      }
    } else {
      journal.left.push({ path: root, why: 'APP_FOLDER and PROJECT_FOLDER differ: per-project folders not merged' });
    }

    // 3. The previews' builds into the app's one folder.
    const builds = path.join(root, BUILDS_FOLDER);
    const oldBuilds: string[] = [path.join(root, 'server', BUILDS_FOLDER)];
    for (const parent of ['org', 'person']) {
      const dir = path.join(root, parent);
      if (!(await isDir(dir))) continue;
      for (const owner of await readdir(dir)) oldBuilds.push(path.join(dir, owner, BUILDS_FOLDER));
    }
    for (const old of oldBuilds) {
      if (await isDir(old)) await mergeInto(old, builds, 'builds', step, journal.left, apply);
    }

    // 4. The emptied old folders (never recursive: only an empty folder goes).
    if (apply) {
      for (const parent of ['org', 'person']) {
        const dir = path.join(root, parent);
        if (!(await isDir(dir))) continue;
        for (const owner of await readdir(dir)) await rmdir(path.join(dir, owner)).catch(() => undefined);
        await rmdir(dir).catch(() => undefined);
      }
    }
  } catch (error) {
    journal.status = 'failed';
    journal.error = error instanceof Error ? error.message : String(error);
    if (apply && opened) await save(file, journal);
    throw error;
  }

  // Nothing to move (what is left in place was named by the run that left it): no journal, no log line.
  if (journal.steps.length === 0) return { mode, file: null, journal: null };
  if (apply) journal.status = 'applied';
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await save(file, journal);
  return { mode, file, journal };
}

/** The newest journal that applied steps (a plan or a rolled-back one is skipped), or null. */
export async function latestJournal(root: string): Promise<{ file: string; journal: FolderMoveJournal } | null> {
  const dir = path.join(root, MOVES_FOLDER);
  const names = (await readdir(dir).catch(() => [] as string[]))
    .filter((name) => name.endsWith('.json') && !name.endsWith('-plan.json'))
    .sort()
    .reverse();
  for (const name of names) {
    const file = path.join(dir, name);
    const journal = JSON.parse(await readFile(file, 'utf8')) as FolderMoveJournal;
    if (journal.status === 'applied' || journal.status === 'failed') return { file, journal };
  }
  return null;
}

/** Undoes a journal, newest step first: renames back, and each project's setting back to what it was. */
export async function rollBackFolderMove(
  db: Kysely<CoreTables>,
  file: string,
  journal: FolderMoveJournal,
  now: Date,
): Promise<number> {
  let undone = 0;
  for (const step of [...journal.steps].reverse()) {
    if (step.kind === 'rename') {
      if (await exists(step.to)) {
        await moveDir(step.to, step.from);
        undone += 1;
      }
      continue;
    }
    const current = folderUnder(journal.root, step.to);
    if (step.from !== null && (await exists(current))) await moveDir(current, step.from);
    await setFolderSettings(db, step.projectId, { folder: step.previous }, now);
    undone += 1;
  }
  journal.status = 'rolled-back';
  await save(file, journal);
  return undone;
}

/** The start-up step (the module's `afterMigrate`): never throws, so a failed move never keeps the app from starting. */
export async function runFolderMove(services: AppServices): Promise<void> {
  const mode = services.config.PROJECT_FOLDER_MOVE;
  try {
    if (mode === 'off') return;
    if (mode === 'rollback') {
      const found = await latestJournal(await projectsRoot(services));
      if (found === null) return;
      const undone = await rollBackFolderMove(services.db, found.file, found.journal, services.now());
      services.log.warn({ journal: found.file, undone }, 'project-folders: the folder move was rolled back');
      return;
    }
    const result = await moveToReadableFolders(services, mode === 'apply');
    if (result.journal === null) return;
    const moved = result.journal.steps.filter((s) => s.kind === 'project').length;
    services.log.info(
      { mode, journal: result.file, projects: moved, steps: result.journal.steps.length, left: result.journal.left },
      mode === 'apply'
        ? 'project-folders: projects moved to readable folders (undo: PROJECT_FOLDER_MOVE=rollback)'
        : 'project-folders: dry run of the folder move (nothing moved)',
    );
  } catch (error) {
    services.log.error({ err: error }, 'project-folders: the folder move failed (see its journal)');
  }
}

/**
 * Puts a project linked to AutoHUB under `AutoHUB/` (../app-link `projects.linkJob`), when its folder is a readable
 * one at the root and no session of it is answering; otherwise it stays, and the next start's move takes it there.
 * Answers the new folder (relative), or null when nothing moved.
 */
export async function moveLinkedProject(services: AppServices, projectId: string): Promise<string | null> {
  if (!moduleRuns(services, 'project-folders')) return null;
  const db = services.db;
  const setting = await foldersDb(db)
    .selectFrom('project_folder_settings')
    .select(['folder', 'scratch'])
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  const folder = setting?.folder ?? null;
  if (setting === undefined || setting.scratch || folder === null || !isRootLevelFolder(folder)) return null;
  if (await projectAnswering(services, projectId)) return null;
  const row = await projectsDb(db)
    .selectFrom('code_projects')
    .select('name')
    .where('id', '=', projectId)
    .executeTakeFirst();
  if (row === undefined) return null;
  const root = await projectsRoot(services);
  const to = await pickFolder(db, root, row.name, { linked: true, self: projectId });
  const from = folderUnder(root, folder);
  if (await isDir(from)) await moveDir(from, folderUnder(root, to));
  else await ensureFolder(root, folderUnder(root, to));
  try {
    await setFolderSettings(db, projectId, { folder: to }, services.now());
  } catch (error) {
    if (await isDir(folderUnder(root, to))) await moveDir(folderUnder(root, to), from);
    throw error;
  }
  return to;
}

/**
 * Settles the linked projects a link left in their old place because a session was answering (L.14): every project
 * linked to a job whose folder is still a root-level one moves under `AutoHUB/` the moment nothing of it answers.
 * Cheap when there is nothing to do (one query). Answers the projects moved.
 */
export async function settleLinkedFolders(services: AppServices): Promise<number> {
  if (!moduleRuns(services, 'project-folders')) return 0;
  const linked = await linkedProjects(services, services.db);
  if (linked.size === 0) return 0;
  const rows = await foldersDb(services.db)
    .selectFrom('project_folder_settings')
    .select(['project_id', 'folder', 'scratch'])
    .where('folder', 'is not', null)
    .execute();
  let moved = 0;
  for (const row of rows) {
    if (!linked.has(row.project_id) || row.scratch || row.folder === null || !isRootLevelFolder(row.folder)) continue;
    if ((await moveLinkedProject(services, row.project_id)) !== null) moved += 1;
  }
  return moved;
}

/**
 * Renames a project's FOLDER (L.14's "rename folder"; the project's name is its own and does not change): the folder
 * on disk and the stored setting move together, to a free readable folder for `name` beside the old one (under
 * `AutoHUB/` when it was). Refused while a session of the project answers, for a Scratch project (promote it) and
 * when `name` is the current one. Answers the new folder, relative to the projects root.
 */
export async function renameProjectFolder(
  services: AppServices,
  projectId: string,
  name: string,
): Promise<{ readonly folder: string; readonly previous: string }> {
  if (await projectAnswering(services, projectId))
    throw conflict('A session of this project is answering: stop it first.');
  const db = services.db;
  const row = (await projectsDb(db)
    .selectFrom('code_projects')
    .select(['id', 'name', 'scope', 'org_id', 'owner_id'])
    .where('id', '=', projectId)
    .executeTakeFirst()) as ProjectRow | undefined;
  if (row === undefined) throw notFound('The project');
  const setting = await foldersDb(db)
    .selectFrom('project_folder_settings')
    .select(['folder', 'scratch'])
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  if (setting?.scratch === true) throw conflict('A Scratch project has no folder name of its own: promote it first.');
  const root = await projectsRoot(services);
  const previous = setting?.folder ?? null;
  const fromAbs =
    previous === null
      ? projectDir(root, { id: row.id, scope: row.scope, orgId: row.org_id, ownerId: row.owner_id })
      : folderUnder(root, previous);
  const linked = previous !== null && isAutohubFolder(previous);
  const folder = await pickFolder(db, root, name, { linked, self: projectId });
  if (previous !== null && folderKey(previous) === folderKey(folder))
    throw conflict('The folder already has that name.');
  const target = folderUnder(root, folder);
  if (await isDir(fromAbs)) {
    if (await exists(target)) throw conflict('That place already holds something; nothing was moved.');
    await moveDir(fromAbs, target);
  } else {
    await ensureFolder(root, target);
  }
  try {
    await setFolderSettings(db, projectId, { folder }, services.now());
  } catch (error) {
    if (await isDir(target)) await moveDir(target, fromAbs);
    throw error;
  }
  return { folder, previous: previous ?? path.relative(root, fromAbs) };
}
