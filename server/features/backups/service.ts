/**
 * Project backups (A4b.7): a nightly `git bundle` of every coding project, a retention setting, a restore check and
 * a status read.
 *
 *   runNightly      every project, one after another: a bundle of every ref (`refs/cuck/*` included), checked with
 *                   `git bundle verify`, then restored into a scratch mirror and compared ref by ref with the
 *                   project (the restore check); then retention. One project failing is recorded and reported (its
 *                   row, the night's `failed` count, a warning in the log) and the others go on.
 *   checkRestore    the restore check alone, on a project's newest bundle (a person asks for it)
 *   prune           deletes bundles older than the retention, keeping each live project's newest
 *   projectBackup / settings / updateSettings   the reads and the one write people make
 *
 * WHERE: <PROJECTS_ROOT>/backups/<projectId>/<id>.bundle — the storage root's own `backups` folder, outside the scope
 * folders (server/, org/, person/), so a bundle never counts toward an organisation's or a person's storage limit
 * (server/features/storage/limits.ts measures the scope folders). A bundle is written to a `.partial` name and
 * renamed when it verified, so a crash never leaves a half bundle that looks whole.
 */
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import type {
  CodeBackupSettings,
  CodeProjectBackup,
  UpdateCodeBackupSettingsRequest,
} from '../../../src/api/contract/index.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { systemFor } from '../../core/db/portable.ts';
import { forbidden } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { folderOfPlace } from '../project-folders/folder.ts';
import type { ProjectPlace } from '../storage/root.ts';
import { projectsRoot } from '../storage/module.ts';
import { compareWithBundle, createBundle, isRepository, refsOf, type RefDifference } from './git.ts';
import { bundleId, bundleTime } from './ids.ts';
import { backupsDb, type BackupsDb } from './repo.ts';

export { bundleId, bundleTime } from './ids.ts';

export const DEFAULT_RETENTION_DAYS = 30;
const DAY_MS = 86_400_000;
const DETAIL_MAX = 500;

/** The backups folder (created when missing). */
export async function backupsRoot(services: Pick<AppServices, 'config'>): Promise<string> {
  const root = path.join(await projectsRoot(services), 'backups');
  await mkdir(root, { recursive: true, mode: 0o700 });
  return root;
}

const bundleFile = (root: string, projectId: string, id: string): string => path.join(root, projectId, `${id}.bundle`);

/** Hooks for the proof: a failure planted in one project, a broken restore check (a mutant). */
export interface BackupOptions {
  readonly beforeProject?: (projectId: string) => Promise<void>;
  readonly compare?: (dir: string, bundle: string) => Promise<readonly RefDifference[]>;
}

export type ProjectOutcome =
  | { readonly projectId: string; readonly state: 'ok'; readonly bundleId: string; readonly refCount: number }
  | { readonly projectId: string; readonly state: 'skipped' | 'failed'; readonly detail: string };

export interface NightSummary {
  readonly runDate: string;
  /** False: tonight's run had already finished (a retried job); nothing was done. */
  readonly ran: boolean;
  readonly outcomes: readonly ProjectOutcome[];
  readonly pruned: readonly string[];
}

const describe = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).slice(0, DETAIL_MAX);

function describeDifferences(differences: readonly RefDifference[]): string {
  const shown = differences.slice(0, 10).map((d) => d.ref);
  const more = differences.length > shown.length ? ` and ${String(differences.length - shown.length)} more` : '';
  return `${shown.join(', ')}${more}`.slice(0, DETAIL_MAX);
}

interface ProjectRow {
  readonly id: string;
  readonly scope: ProjectPlace['scope'];
  readonly org_id: string | null;
  readonly owner_id: string | null;
}

const placeOf = (row: ProjectRow): ProjectPlace => ({
  id: row.id,
  scope: row.scope,
  orgId: row.org_id,
  ownerId: row.owner_id,
});

async function recordRestore(
  db: BackupsDb,
  projectId: string,
  at: Date,
  result: CodeProjectBackup['restoreCheck']['result'],
  detail: string | null,
): Promise<void> {
  await db
    .updateTable('code_backup_projects')
    .set({ restore_result: result, restore_checked_at: at, restore_detail: detail })
    .where('project_id', '=', projectId)
    .execute();
}

/** One project's bundle and restore check. Throws on a failure (the caller records it). */
async function backUpProject(
  services: AppServices,
  db: BackupsDb,
  root: string,
  row: ProjectRow,
  at: Date,
  options: BackupOptions,
): Promise<ProjectOutcome> {
  await options.beforeProject?.(row.id);
  const dir = await folderOfPlace(services, db, placeOf(row));
  if (!(await isRepository(dir))) return { projectId: row.id, state: 'skipped', detail: 'not a git repository' };
  if ((await refsOf(dir)).size === 0) return { projectId: row.id, state: 'skipped', detail: 'no commits yet' };
  const id = bundleId(at);
  const file = bundleFile(root, row.id, id);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const partial = `${file}.partial`;
  let refCount: number;
  try {
    refCount = await createBundle(dir, partial);
    await rename(partial, file);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
  const { size } = await stat(file);
  await db
    .insertInto('code_backup_bundles')
    .values({ project_id: row.id, id, created_at: at, size_bytes: size, ref_count: refCount })
    .onConflict((oc) => oc.columns(['project_id', 'id']).doUpdateSet({ size_bytes: size, ref_count: refCount }))
    .execute();
  await db
    .insertInto('code_backup_projects')
    .values({ project_id: row.id, state: 'ok', last_run_at: at, last_success_at: at, detail: null })
    .onConflict((oc) =>
      oc.column('project_id').doUpdateSet({ state: 'ok', last_run_at: at, last_success_at: at, detail: null }),
    )
    .execute();
  await runRestoreCheck(db, row.id, dir, file, at, options);
  return { projectId: row.id, state: 'ok', bundleId: id, refCount };
}

async function runRestoreCheck(
  db: BackupsDb,
  projectId: string,
  dir: string,
  file: string,
  at: Date,
  options: BackupOptions,
): Promise<CodeProjectBackup['restoreCheck']['result']> {
  let differences: readonly RefDifference[];
  try {
    differences = await (options.compare ?? compareWithBundle)(dir, file);
  } catch (error) {
    await recordRestore(db, projectId, at, 'unreadable', describe(error));
    return 'unreadable';
  }
  if (differences.length === 0) {
    await recordRestore(db, projectId, at, 'match', null);
    return 'match';
  }
  await recordRestore(db, projectId, at, 'drifted', describeDifferences(differences));
  return 'drifted';
}

export async function retentionDays(db: Kysely<CoreTables>): Promise<number> {
  const row = await backupsDb(db).selectFrom('code_backup_settings').select('retention_days').executeTakeFirst();
  return row?.retention_days ?? DEFAULT_RETENTION_DAYS;
}

/**
 * Deletes every bundle older than the retention, except a live project's newest (a project whose backups all
 * expired still keeps one). A deleted project's bundles go when they expire. Answers the deleted files'
 * `<projectId>/<id>` names.
 */
export async function prune(services: AppServices, now: Date = services.now()): Promise<readonly string[]> {
  const db = backupsDb(services.db);
  const root = await backupsRoot(services);
  const days = await retentionDays(services.db);
  const cutoff = now.getTime() - days * DAY_MS;
  const live = new Set((await db.selectFrom('code_projects').select('id').execute()).map((row) => row.id));
  const deleted: string[] = [];
  for (const projectId of await readdir(root).catch(() => [] as string[])) {
    const folder = path.join(root, projectId);
    const ids = (await readdir(folder).catch(() => [] as string[]))
      .filter((name) => name.endsWith('.bundle'))
      .map((name) => name.slice(0, -'.bundle'.length))
      .filter((id) => bundleTime(id) !== null)
      .sort();
    const newest = ids.at(-1);
    for (const id of ids) {
      const time = bundleTime(id)?.getTime() ?? Number.POSITIVE_INFINITY;
      if (time >= cutoff) continue;
      if (live.has(projectId) && id === newest) continue;
      await rm(path.join(folder, `${id}.bundle`), { force: true });
      await db.deleteFrom('code_backup_bundles').where('project_id', '=', projectId).where('id', '=', id).execute();
      deleted.push(`${projectId}/${id}`);
    }
  }
  return deleted;
}

/** The UTC date a night's run belongs to. */
export const runDateOf = (at: Date): string => at.toISOString().slice(0, 10);

/** Tonight's run (see the file header). Idempotent per night: a finished night is not run again. */
export async function runNightly(services: AppServices, options: BackupOptions = {}): Promise<NightSummary> {
  const db = backupsDb(services.db);
  const started = services.now();
  const runDate = runDateOf(started);
  const existing = await db
    .selectFrom('code_backup_runs')
    .select('finished_at')
    .where('run_date', '=', runDate)
    .executeTakeFirst();
  if (existing?.finished_at != null) return { runDate, ran: false, outcomes: [], pruned: [] };
  await db
    .insertInto('code_backup_runs')
    .values({ run_date: runDate, started_at: started })
    .onConflict((oc) => oc.column('run_date').doUpdateSet({ started_at: started }))
    .execute();
  const root = await backupsRoot(services);
  const projects = (await db
    .selectFrom('code_projects')
    .select(['id', 'scope', 'org_id', 'owner_id'])
    // A chats container has no folder to back up (../sessions/projectless-runtime.ts).
    .where('kind', '=', 'project')
    .orderBy('created_at')
    .execute()) as ProjectRow[];
  const outcomes: ProjectOutcome[] = [];
  for (const row of projects) {
    // Every project gets its own time, so two projects' bundles never share an id by accident of speed.
    const at = services.now();
    let outcome: ProjectOutcome;
    try {
      outcome = await backUpProject(services, db, root, row, at, options);
    } catch (error) {
      outcome = { projectId: row.id, state: 'failed', detail: describe(error) };
      services.log.warn({ projectId: row.id, err: error }, 'backups: a project could not be backed up');
    }
    if (outcome.state !== 'ok') {
      const detail = outcome.detail;
      const state = outcome.state;
      await db
        .insertInto('code_backup_projects')
        .values({ project_id: row.id, state, last_run_at: at, detail })
        .onConflict((oc) => oc.column('project_id').doUpdateSet({ state, last_run_at: at, detail }))
        .execute();
    }
    outcomes.push(outcome);
  }
  const pruned = await prune(services, started);
  const tally = (state: ProjectOutcome['state']) => outcomes.filter((o) => o.state === state).length;
  await db
    .updateTable('code_backup_runs')
    .set({
      finished_at: services.now(),
      projects: outcomes.length,
      ok: tally('ok'),
      failed: tally('failed'),
      skipped: tally('skipped'),
    })
    .where('run_date', '=', runDate)
    .execute();
  if (tally('failed') > 0) {
    services.log.warn(
      { runDate, failed: outcomes.filter((o) => o.state === 'failed').map((o) => o.projectId) },
      'backups: the nightly run finished with failures',
    );
  }
  return { runDate, ran: true, outcomes, pruned };
}

// ── reads and the restore check people ask for ──

async function backupView(db: BackupsDb, projectId: string): Promise<CodeProjectBackup> {
  const row = await db
    .selectFrom('code_backup_projects')
    .selectAll()
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  const bundles = await db
    .selectFrom('code_backup_bundles')
    .select(['id', 'created_at', 'size_bytes', 'ref_count'])
    .where('project_id', '=', projectId)
    .orderBy('id', 'desc')
    .execute();
  return {
    projectId,
    state: row?.state ?? 'none',
    lastRunAt: row?.last_run_at.toISOString() ?? null,
    lastSuccessAt: row?.last_success_at?.toISOString() ?? null,
    detail: row?.detail ?? null,
    bundles: bundles.map((bundle) => ({
      id: bundle.id,
      createdAt: bundle.created_at.toISOString(),
      sizeBytes: Number(bundle.size_bytes),
      refCount: bundle.ref_count,
    })),
    restoreCheck: {
      result: row?.restore_result ?? 'not-run',
      checkedAt: row?.restore_checked_at?.toISOString() ?? null,
      detail: row?.restore_detail ?? null,
    },
  };
}

/** A project's backups, for whoever can see the project (its tenant handle: the rows answer to RLS too). */
export async function projectBackup(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<CodeProjectBackup> {
  await openForCode(db, services, principal, projectId, 'read');
  return backupView(backupsDb(db), projectId);
}

/** Runs the restore check on the project's newest bundle now (someone who may work in the project). */
export async function checkRestore(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  options: BackupOptions = {},
): Promise<CodeProjectBackup> {
  const project = await openForCode(db, services, principal, projectId, 'work');
  const system = backupsDb(systemFor(services.db, db));
  const newest = await system
    .selectFrom('code_backup_bundles')
    .select('id')
    .where('project_id', '=', projectId)
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (newest !== undefined) {
    await runRestoreCheck(
      system,
      projectId,
      project.dir,
      bundleFile(await backupsRoot(services), projectId, newest.id),
      services.now(),
      options,
    );
  }
  return backupView(backupsDb(db), projectId);
}

/** An admin of this app (`isServerAdmin`): the backups are on the app's own disk. */
function requireServerAdmin(_services: Pick<AppServices, 'config'>, principal: Principal): void {
  if (!isServerAdmin(principal)) throw forbidden('Only an admin of this app can change backups.');
}

export async function settings(
  db: Kysely<CoreTables>,
  services: Pick<AppServices, 'config'>,
  principal: Principal,
): Promise<CodeBackupSettings> {
  requireServerAdmin(services, principal);
  const bdb = backupsDb(db);
  const run = await bdb
    .selectFrom('code_backup_runs')
    .selectAll()
    .where('finished_at', 'is not', null)
    .orderBy('run_date', 'desc')
    .executeTakeFirst();
  return {
    retentionDays: await retentionDays(db),
    lastRun:
      run?.finished_at == null
        ? null
        : {
            at: run.finished_at.toISOString(),
            projects: run.projects,
            ok: run.ok,
            failed: run.failed,
            skipped: run.skipped,
          },
  };
}

export async function updateSettings(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  body: UpdateCodeBackupSettingsRequest,
): Promise<CodeBackupSettings> {
  requireServerAdmin(services, principal);
  const now = services.now();
  await backupsDb(db)
    .insertInto('code_backup_settings')
    .values({ id: 1, retention_days: body.retentionDays, updated_by: principal.userId, updated_at: now })
    .onConflict((oc) =>
      oc
        .column('id')
        .doUpdateSet({ retention_days: body.retentionDays, updated_by: principal.userId, updated_at: now }),
    )
    .execute();
  return settings(db, services, principal);
}
