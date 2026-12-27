/**
 * The import job (`imports.run`, A2d.1): one run brings every project of the job in, one after the other (bulk), each
 * into the project row the request already created in its scope.
 *
 *   fetching    the source's files into a work folder (<PROJECTS_ROOT>/.imports/<item>): uploads streamed down, a zip
 *               unpacked safely (./zip.ts), a git URL cloned runner-side with network after its URL is checked again
 *               (./git-source.ts); a server path is read in place
 *   staging     the walk (./stage.ts: `.gitignore` + the default list, links never followed), the budget, the scope's
 *               storage limit (A1.5, `assertFits`), then the copy into the project's folder
 *   secrets …   ./pipeline.ts: the secret scan, the "Imported" commit, the inventory, the analysis and its report
 *
 * Before any of it, the blocks chosen on the form become the project's own (./blocks.ts, A2d.3).
 *
 * Durable and resumable. Each item records its phase and progress; a run that stops (a restart, a crash) leaves the
 * item where it was, and the next run starts that item again from its source: the copy rewrites every file whole at
 * its path, so nothing is duplicated, and the project row was named on the item from the start, so no second project
 * is ever made. A run CLAIMS an item through its heartbeat: a second run (the queue takes a job again after its
 * visibility timeout) finds the heartbeat fresh and backs off instead of importing beside the first.
 *
 * A refusal (./refusal.ts) fails that project with its message and drops its empty project; the job goes on with the
 * next one. A project the safety scan refused for its licences alone keeps its empty project and its uploads, so its
 * starter may import it anyway for that project (./anyway.ts). Anything else is a fault: the run stops and the queue retries it, and on the last attempt the project
 * fails with a generic message (the detail goes to the log, never to the person).
 */
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { sql } from 'kysely';
import type { CodeImportBudget, LicenceClass } from '../../../src/api/contract/index.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { withConfiguredBudget } from './budget.ts';
import { assertFits, bytesUnder } from '../storage/limits.ts';
import { projectsRoot } from '../storage/module.ts';
import { ensureProjectDir } from '../storage/root.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { ensureFolder, folderOfPlace } from '../project-folders/folder.ts';
import { dropAttachmentRefs } from '../uploads/repo.ts';
import { blockedMessage, importSafetyCheck, licenceOnlyBlock } from '../safety-scans/service.ts';
import { IMPORT_ANYWAY_NOTE } from './anyway.ts';
import { dropProject, placeFrom } from './project-row.ts';
import { ImportRefusal } from './refusal.ts';
import { importsDb, parsed, type ImportsDb, type ItemRow, type ItemUpdate } from './repo.ts';
import { REF_KIND } from './service.ts';
import { fetchSource, type SourceDeps } from './sources.ts';
import { applyHarnessImport } from './harness-source.ts';
import { DEFAULT_ANALYSIS_DEPS, type AnalysisDeps } from './analysis/run.ts';
import { AFTER_COPY, afterCopy, jsonb } from './pipeline.ts';
import { saveChosenBlocks } from './blocks.ts';
import { difference } from './reimport.ts';
import { copyPlan, planTree } from './stage.ts';

export { DEFAULT_IMPORT_BUDGET } from './budget.ts';
import { importChanged } from './progress.ts';

export interface RunnerOptions {
  /** A heartbeat older than this means its run is gone (and the item may be taken). */
  readonly staleMs: number;
  /** How often a run renews its heartbeat while it works. */
  readonly heartbeatMs: number;
  /** Progress is written at most this often. */
  readonly progressMs: number;
  /** Called after each copied file (tests stop a run part-way through here). */
  readonly afterFile?: (itemId: string, filesDone: number) => void;
}

export const DEFAULT_RUNNER_OPTIONS: RunnerOptions = { staleMs: 60_000, heartbeatMs: 15_000, progressMs: 500 };

export type ImportDeps = SourceDeps & {
  readonly budget: CodeImportBudget;
  readonly runner: RunnerOptions;
  /** The analysis (A2d.6): its model, the blocks it honours, budget and sandbox; default DEFAULT_ANALYSIS_DEPS. */
  readonly analysis?: AnalysisDeps;
};

/** Another run holds the item (its heartbeat is fresh): back off, the queue tries again later. */
export class ItemBusy extends Error {
  constructor() {
    super('another run is importing this project');
    this.name = 'ItemBusy';
  }
}

export interface RunContext {
  readonly signal: AbortSignal;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly log: FastifyBaseLogger;
}

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);

/** Claims the item for this run: refused while another run's heartbeat is fresh. */
async function claim(db: ImportsDb, services: AppServices, item: ItemRow, staleMs: number): Promise<void> {
  const now = services.now();
  const claimed = await db
    .updateTable('code_import_items')
    .set({ heartbeat_at: now, attempts: sql`attempts + 1` })
    .where('id', '=', item.id)
    .where('phase', 'not in', ['done', 'failed'])
    .where((eb) => eb.or([eb('heartbeat_at', 'is', null), eb('heartbeat_at', '<', ago(now, staleMs))]))
    .executeTakeFirst();
  if (claimed.numUpdatedRows === 0n) throw new ItemBusy();
}

/** Who started each item's job (the audience of its progress events, ./progress.ts). */
const starters = new WeakMap<ItemRow, string>();

async function patch(db: ImportsDb, services: AppServices, item: ItemRow, values: ItemUpdate): Promise<void> {
  const now = services.now();
  await db.updateTable('code_import_items').set(values).where('id', '=', item.id).execute();
  await db.updateTable('code_imports').set({ updated_at: now }).where('id', '=', item.import_id).execute();
  // A heartbeat is not progress: everything else is (a phase, the counts, a failure).
  const starter = starters.get(item);
  if (starter !== undefined && Object.keys(values).some((key) => key !== 'heartbeat_at')) {
    importChanged(services, item.import_id, starter);
  }
}

/** One project of the job, from its phase to `done`. Throws an ImportRefusal, ItemBusy or a fault. */
async function runItem(
  db: ImportsDb,
  services: AppServices,
  deps: ImportDeps,
  job: { readonly orgId: string | null; readonly createdBy: string },
  item: ItemRow,
  signal: AbortSignal,
): Promise<void> {
  const root = await projectsRoot(services);
  if (item.project_id === null) throw new ImportRefusal('source_unavailable', 'The project was deleted.');
  const project = await db.selectFrom('code_projects').selectAll().where('id', '=', item.project_id).executeTakeFirst();
  if (project === undefined) throw new ImportRefusal('source_unavailable', 'The project was deleted.');
  const place = placeFrom(project);
  const destination = moduleRuns(services, 'project-folders')
    ? await ensureFolder(root, await folderOfPlace(services, db, place))
    : await ensureProjectDir(root, place);
  const work = path.join(root, '.imports', item.id);
  const write = (values: ItemUpdate) => patch(db, services, item, values);
  // Blocks first (A2d.3): the blocks chosen on the form are the project's before a file is fetched, so they are in
  // force for every step after (the sandbox's network, the analysis' model port) and for anything else on it.
  await saveChosenBlocks(db, services, item, job.createdBy);
  try {
    let history = item.history;
    if (!AFTER_COPY.includes(item.phase)) {
      await rm(work, { recursive: true, force: true });
      await mkdir(work, { recursive: true, mode: 0o700 });
      await write({ phase: 'fetching' });
      const fetched = await fetchSource(services, deps, parsed(item.source), work, signal, root, {
        userId: job.createdBy,
        budget: deps.budget,
      });
      signal.throwIfAborted();
      let plan = await planTree(fetched.root, deps.budget);
      if (item.reimport_of !== null) {
        // A2d.8: only what is added or changed is copied; the difference is the report's first part.
        const diff = await difference(fetched.root, plan, destination, services.config.PROJECT_FOLDER);
        plan = diff.plan;
        await write({
          report: jsonb(
            {
              files: { added: diff.added, changed: diff.changed, missing: diff.missing },
              sections: [],
              hashes: {},
            },
            db,
          ),
        });
      }
      await write({
        phase: 'staging',
        files_total: plan.files.length,
        bytes_total: plan.bytes,
        files_done: 0,
        bytes_done: 0,
        ignored: plan.ignored + fetched.skipped,
      });
      // The scope's limit, counted on what is not there yet (a resumed import already holds part of it).
      const already = item.reimport_of === null ? await bytesUnder(destination) : 0;
      try {
        await assertFits(db, services.config, root, place, Math.max(0, plan.bytes - already));
      } catch (error) {
        if (error instanceof HttpError && error.code === 'quota_exceeded') {
          throw new ImportRefusal('quota_exceeded', error.message);
        }
        throw error;
      }
      // The safety scan (A4b.8) over exactly what lands: a blocking finding refuses this project.
      const scan = await importSafetyCheck(
        services,
        project.id,
        fetched.root,
        plan.files.map((file) => file.relative),
        project.created_by,
      );
      if (scan.verdict === 'block') {
        // Licences alone (2026-11-30): the project and its source are kept, and its starter may import it
        // anyway for this project (./anyway.ts). Anything else that blocks (a secret, an advisory) stays a block.
        const licences = licenceOnlyBlock(scan);
        throw new ImportRefusal(
          'safety_blocked',
          licences === null ? blockedMessage(scan) : `${blockedMessage(scan)} ${IMPORT_ANYWAY_NOTE}`,
          licences,
        );
      }
      let written = 0;
      await copyPlan(
        fetched.root,
        destination,
        plan,
        async (files, bytes) => {
          deps.runner.afterFile?.(item.id, files);
          const now = Date.now();
          if (now - written >= deps.runner.progressMs || files === plan.files.length) {
            written = now;
            await write({ files_done: files, bytes_done: bytes, heartbeat_at: services.now() });
          }
        },
        signal,
      );
      history = plan.hasGit ? 'kept' : 'pending';
      await write({ phase: 'secrets', history });
    }
    await afterCopy(
      {
        db,
        services,
        analysis: deps.analysis ?? DEFAULT_ANALYSIS_DEPS,
        item,
        orgId: job.orgId,
        createdBy: job.createdBy,
        project: { id: project.id, dir: destination, place },
        signal,
        patch: write,
      },
      item.phase === 'staging' || !AFTER_COPY.includes(item.phase) ? 'secrets' : item.phase,
      history,
    );
    // Another coding app's project (./harness-source.ts): its chats, instruction files and config, once the files are
    // in. What fails there is said on the item; the files stay imported.
    const source = parsed(item.source);
    if (source.kind === 'harness') {
      const result = await applyHarnessImport(
        services,
        source,
        { orgId: job.orgId, createdBy: job.createdBy, itemId: item.id },
        { id: project.id, dir: destination },
      );
      await write({ harness: jsonb(result, db) });
    }
    await write({ phase: 'done', heartbeat_at: null });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function failItem(
  db: ImportsDb,
  services: AppServices,
  item: ItemRow,
  code: ItemRow['error_code'],
  message: string,
  licences: readonly LicenceClass[] | null = null,
) {
  // A re-import's project is the one an earlier import made: a refused re-import leaves it as it was. A project
  // refused for its licences alone is kept too (empty), so it can be imported anyway for it (./anyway.ts).
  const keep = item.reimport_of !== null || licences !== null;
  if (!keep) await dropProject(db, services, item);
  await patch(db, services, item, {
    phase: 'failed',
    error_code: code,
    error_message: message,
    heartbeat_at: null,
    project_id: keep ? item.project_id : null,
    blocked_licences: licences === null ? null : jsonb(licences, db),
  });
}

/**
 * Runs (or resumes) one import job. System scope on purpose: the job writes the projects of its starter in their
 * scopes, which no single tenant transaction spans; every project was created and checked in the request.
 */
export async function runImport(
  services: AppServices,
  deps: ImportDeps,
  importId: string,
  context: RunContext,
): Promise<void> {
  deps = await withConfiguredBudget(services, deps);
  const db = importsDb(services.db);
  const job = await db.selectFrom('code_imports').selectAll().where('id', '=', importId).executeTakeFirst();
  if (job === undefined || job.status === 'done' || job.status === 'partial' || job.status === 'failed') return;
  const startedAt = job.started_at === null ? services.now() : new Date(job.started_at);
  await db
    .updateTable('code_imports')
    .set({ status: 'running', started_at: startedAt, updated_at: services.now() })
    .where('id', '=', job.id)
    .execute();
  const budget = parsed(job.budget);
  const remaining = startedAt.getTime() + budget.deadlineSeconds * 1000 - services.now().getTime();
  const deadline = AbortSignal.timeout(Math.max(1, remaining));
  const signal = AbortSignal.any([context.signal, deadline]);

  const items = (await db
    .selectFrom('code_import_items')
    .selectAll()
    .where('import_id', '=', job.id)
    .orderBy('position')
    .execute()) as ItemRow[];
  for (const item of items) {
    if (item.phase === 'done' || item.phase === 'failed') continue;
    starters.set(item, job.created_by);
    await claim(db, services, item, deps.runner.staleMs);
    const beat = setInterval(() => {
      void patch(db, services, item, { heartbeat_at: services.now() }).catch(() => undefined);
    }, deps.runner.heartbeatMs);
    beat.unref();
    try {
      if (deadline.aborted) throw new ImportRefusal('over_budget', 'The import ran past its time budget.');
      await runItem(db, services, { ...deps, budget }, { orgId: job.org_id, createdBy: job.created_by }, item, signal);
    } catch (error) {
      if (deadline.aborted && !context.signal.aborted && !(error instanceof ImportRefusal)) {
        await failItem(db, services, item, 'over_budget', 'The import ran past its time budget.');
      } else if (error instanceof ImportRefusal) {
        await failItem(db, services, item, error.code, error.message, error.licences);
      } else if (!context.signal.aborted && context.attempt >= context.maxAttempts) {
        context.log.error({ err: error, itemId: item.id }, 'imports.run: the project could not be imported');
        await failItem(db, services, item, 'failed', 'The project could not be imported.');
      } else {
        // Stopped or a fault to retry: let the next run take it at once.
        await db.updateTable('code_import_items').set({ heartbeat_at: null }).where('id', '=', item.id).execute();
        throw error;
      }
    } finally {
      clearInterval(beat);
    }
  }

  const final = (await db
    .selectFrom('code_import_items')
    .select(['id', 'phase', 'blocked_licences'])
    .where('import_id', '=', job.id)
    .execute()) as Pick<ItemRow, 'id' | 'phase' | 'blocked_licences'>[];
  const done = final.filter((item) => item.phase === 'done').length;
  const status = done === final.length ? 'done' : done === 0 ? 'failed' : 'partial';
  const now = services.now();
  // A project refused for its licences alone keeps its uploads until it is imported anyway (or deleted: ./module.ts).
  await dropAttachmentRefs(
    services.db,
    REF_KIND,
    final
      .filter((item) => item.blocked_licences === null || item.blocked_licences === undefined)
      .map((item) => item.id),
  );
  await db
    .updateTable('code_imports')
    .set({ status, finished_at: now, updated_at: now })
    .where('id', '=', job.id)
    .execute();
  importChanged(services, job.id, job.created_by, true);
}
