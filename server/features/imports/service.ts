/**
 * The import requests (A2d.1): start a job, read it back, list them. What can be refused at once is refused here, in
 * the request, so a person hears it while they are still on the form:
 *
 *  - every project is created in its scope NOW (the scope's own rules: `projects.create` for an organisation's,
 *    the server's `server.projects.manage` for a server-wide one), so the job fills a project that already exists and
 *    a resumed job can never create a second one;
 *  - a folder's and a zip's uploads must be the caller's own, finished, and in the current organisation (row-level
 *    security answers nothing else); they are referenced by the job until it ends, so they are not collected under it;
 *  - a git URL passes safe-fetch's refusals (https, no credentials, no private, link-local or own address) here and
 *    again when the job clones it;
 *  - a server path needs the server's `server.manage` and must resolve inside IMPORT_SERVER_ROOTS;
 *  - the blocks chosen on the form (A2d.3) are kept on the item, and the job saves them as the project's own before
 *    it fetches a file (./blocks.ts), so they are in force before any AI step.
 *
 * Only the person who started an import reads it (row-level security, and the explicit `created_by` below for the
 * system handle's sake).
 */
import type { Kysely } from 'kysely';
import type {
  CodeImportJob,
  CodeImportSource,
  CreateCodeImportRequest,
  CursorPage,
  PageQuery,
} from '../../../src/api/contract/index.ts';
import { type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { keysetPage } from '../../core/db/paging.ts';
import { forbidden, HttpError, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { prepareProject, type PreparedProject } from '../code/projects-service.ts';
import { projectsRoot } from '../storage/module.ts';
import { addAttachmentRef, uploadsDb } from '../uploads/repo.ts';
import { checkGitUrl } from './git-source.ts';
import { withConfiguredBudget } from './budget.ts';
import { machinesOf } from '../machines/module.ts';
import { actorFor } from '../machines/service.ts';
import { atLeast } from '../machines/rules.ts';
import { checkWorkerPath } from './worker-source.ts';
import { NOT_ASKED } from './analysis/gate.ts';
import { chosenBlocks } from './blocks.ts';
import { jsonb } from './pipeline.ts';
import { harnessFolderOf, waitingHarness } from './harness-source.ts';
import { ImportRefusal } from './refusal.ts';
import { importsDb, jobView, type ImportRow, type ItemRow } from './repo.ts';
import { checkFolderPaths, resolveServerPath, selfHosts, sourceLabel, type SourceDeps } from './sources.ts';

export const RUN_JOB = 'imports.run';
/** The owner kind of the job's references to its uploads (server/features/uploads `attachment_refs`). */
export const REF_KIND = 'code_import';
/** Attempts before the queue gives up (enough for a crashed run's heartbeat to go stale between them). */
export const RUN_ATTEMPTS = 10;

/** An import refused at the request: the person reads why, nothing was created. */
function refusedAtRequest(error: unknown): never {
  if (error instanceof ImportRefusal) {
    throw new HttpError(error.code === 'quota_exceeded' ? 'quota_exceeded' : 'validation', error.message);
  }
  throw error;
}

/** The caller's own finished uploads among `ids` in the current organisation, by id (row-level security). */
async function ownUploads(
  db: Kysely<CoreTables>,
  principal: Principal,
  ids: readonly string[],
): Promise<Map<string, { readonly name: string; readonly orgId: string }>> {
  const unique = [...new Set(ids)];
  if (unique.some((id) => !isUuid(id))) throw validation('An upload id is not valid.');
  const rows =
    unique.length === 0
      ? []
      : await uploadsDb(db)
          .selectFrom('attachments')
          .select(['id', 'name', 'org_id', 'status'])
          .where('id', 'in', unique)
          .where('user_id', '=', principal.userId)
          .execute();
  const found = new Map(rows.filter((row) => row.status === 'complete').map((row) => [row.id, row]));
  for (const id of unique) {
    if (!found.has(id)) throw validation('An upload is missing, unfinished, or not yours.');
  }
  return new Map([...found].map(([id, row]) => [id, { name: row.name, orgId: row.org_id }]));
}

/** Checks one project's source at the request; answers its uploads (to reference) and the label it shows. */
export async function checkSource(
  db: Kysely<CoreTables>,
  services: AppServices,
  deps: SourceDeps,
  principal: Principal,
  source: CodeImportSource,
): Promise<{ readonly uploads: Map<string, { readonly orgId: string }>; readonly label: string }> {
  switch (source.kind) {
    case 'folder': {
      try {
        checkFolderPaths(source);
      } catch (error) {
        refusedAtRequest(error);
      }
      const uploads = await ownUploads(
        db,
        principal,
        source.files.map((file) => file.uploadId),
      );
      return { uploads, label: sourceLabel(source, null) };
    }
    case 'zip': {
      const uploads = await ownUploads(db, principal, [source.uploadId]);
      return { uploads, label: sourceLabel(source, uploads.get(source.uploadId)?.name ?? null) };
    }
    case 'git':
      await checkGitUrl(source.url, {
        resolve: deps.resolve,
        selfHosts: selfHosts(services),
        selfAddresses: deps.selfAddresses(),
      }).catch(refusedAtRequest);
      return { uploads: new Map(), label: sourceLabel(source, null) };
    case 'serverPath':
      // The person's own machine is the "server", so its folders under IMPORT_SERVER_ROOTS are theirs.
      await resolveServerPath(services.config.IMPORT_SERVER_ROOTS, source.path, await projectsRoot(services)).catch(
        refusedAtRequest,
      );
      return { uploads: new Map(), label: sourceLabel(source, null) };
    case 'workerPath': {
      // Refused here what the worker would refuse anyway, so a person hears it on the form: a path that is not
      // absolute, a machine they may not use up to Direct, one that is off or not connected. The worker still decides
      // the folder itself (its roots) when the lease opens.
      try {
        checkWorkerPath(source.path);
      } catch (error) {
        refusedAtRequest(error);
      }
      const machines = machinesOf(services);
      if (machines === undefined) throw validation('Importing from a machine is off on this server.');
      const resolution = await machines.levelOf(source.machineId, actorFor(principal)).catch(() => null);
      if (resolution === null || !atLeast(resolution.level, 'direct'))
        throw forbidden('You may not read folders on that machine (it needs Direct access).');
      if (!machines.isConnected(source.machineId)) throw validation('That machine is not connected.');
      return { uploads: new Map(), label: sourceLabel(source, null) };
    }
    case 'hub':
      // Made only by the app link (../app-link/transfers/import-start.ts), never by a request: the hub's import id is
      // the whole source, and the fetch checks it against the link when the job runs.
      return { uploads: new Map(), label: sourceLabel(source, null) };
    case 'harness':
      // Another coding app's project on this machine (./harness-source.ts): its folder is the one that app names for
      // it (never a path the request gives), refused here when the app or the folder is not there.
      await harnessFolderOf(services, source, await projectsRoot(services)).catch(refusedAtRequest);
      return { uploads: new Map(), label: sourceLabel(source, null) };
  }
}

/**
 * Starts an import: checks every source, creates every project, queues the job (every row in the request's
 * transaction). Each project's folder is made first, before anything is written: the transaction begins at the first
 * write and holds SQLite's one writer, so no file IO may come after it (2026-11-25). A failure removes the folders.
 */
export async function createImport(
  base: Kysely<CoreTables>,
  services: AppServices,
  deps: SourceDeps & { readonly budget: CodeImportJob['budget'] },
  principal: Principal,
  request: CreateCodeImportRequest,
): Promise<CodeImportJob> {
  deps = await withConfiguredBudget(services, deps);
  const now = services.now();
  const checked = [];
  for (const project of request.projects) {
    checked.push({
      project,
      blocks: chosenBlocks(project.blocks),
      ...(await checkSource(base, services, deps, principal, project.source)),
    });
  }
  const prepared: PreparedProject[] = [];
  try {
    for (const entry of checked) {
      prepared.push(
        await prepareProject(base, services, principal, {
          name: entry.project.name,
          ...(entry.project.scope === undefined ? {} : { scope: entry.project.scope }),
          source: { kind: 'empty' },
        }),
      );
    }
    return await insertImport(base, principal, deps, checked, prepared, now);
  } catch (error) {
    for (const project of prepared) await project.discard();
    throw error;
  }
}

async function insertImport(
  base: Kysely<CoreTables>,
  principal: Principal,
  deps: { readonly budget: CodeImportJob['budget'] },
  checked: readonly (Awaited<ReturnType<typeof checkSource>> & {
    readonly project: CreateCodeImportRequest['projects'][number];
    readonly blocks: ReturnType<typeof chosenBlocks>;
  })[],
  prepared: readonly PreparedProject[],
  now: Date,
): Promise<CodeImportJob> {
  const db = importsDb(base);
  const job = await db
    .insertInto('code_imports')
    .values({
      created_by: principal.userId,
      org_id: principal.org?.id ?? null,
      status: 'queued',
      budget: deps.budget,
      created_at: now,
      updated_at: now,
      started_at: null,
      finished_at: null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const items: ItemRow[] = [];
  for (const [position, entry] of checked.entries()) {
    const project = prepared[position];
    if (project === undefined) throw new Error('internal: an import project was not prepared');
    const created = await project.insert(base);
    const item = await db
      .insertInto('code_import_items')
      .values({
        import_id: job.id,
        position,
        name: created.name,
        scope: created.scope,
        source: entry.project.source,
        source_label: entry.label,
        project_id: created.id,
        phase: 'queued',
        files_total: null,
        bytes_total: null,
        history: null,
        history_note: null,
        error_code: null,
        error_message: null,
        inventory: null,
        secrets: null,
        analysis: entry.project.analysis === false ? jsonb(NOT_ASKED, base) : null,
        analysis_outputs: null,
        report: null,
        reimport_of: null,
        heartbeat_at: null,
        blocks: entry.blocks === null ? null : jsonb(entry.blocks, base),
        blocks_saved_at: null,
        harness: entry.project.source.kind === 'harness' ? jsonb(waitingHarness(entry.project.source), base) : null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    items.push(item);
    for (const [attachmentId, upload] of entry.uploads) {
      await addAttachmentRef(base, { attachmentId, orgId: upload.orgId, ownerKind: REF_KIND, ownerId: item.id });
    }
  }
  await enqueue(base, RUN_JOB, { importId: job.id }, { dedupeKey: job.id, maxAttempts: RUN_ATTEMPTS });
  return jobView(job, items);
}

/** The caller's import, or `not_found` (another person's is not confirmed to exist). */
export async function getImport(
  base: Kysely<CoreTables>,
  principal: Pick<Principal, 'userId'>,
  importId: string,
): Promise<CodeImportJob> {
  if (!isUuid(importId)) throw notFound('The import');
  const db = importsDb(base);
  const job = await db
    .selectFrom('code_imports')
    .selectAll()
    .where('id', '=', importId)
    .where('created_by', '=', principal.userId)
    .executeTakeFirst();
  if (job === undefined) throw notFound('The import');
  const items = await db.selectFrom('code_import_items').selectAll().where('import_id', '=', job.id).execute();
  return jobView(job, items);
}

/** The caller's imports, the most recently changed first. */
export async function listImports(
  base: Kysely<CoreTables>,
  principal: Pick<Principal, 'userId'>,
  query: PageQuery,
): Promise<CursorPage<CodeImportJob>> {
  const db = importsDb(base);
  const page = await keysetPage(
    query,
    [
      { ref: 'j.updated_at', kind: 'timestamp' },
      { ref: 'j.id', kind: 'uuid' },
    ],
    async (slice) =>
      (await db
        .selectFrom('code_imports as j')
        .selectAll('j')
        .where('j.created_by', '=', principal.userId)
        .where(slice.where)
        .orderBy(slice.order)
        .limit(slice.limit)
        .execute()) as ImportRow[],
    (row) => [row.updated_at, row.id],
    (row) => row,
  );
  const ids = page.data.map((row) => row.id);
  const items =
    ids.length === 0
      ? []
      : ((await db.selectFrom('code_import_items').selectAll().where('import_id', 'in', ids).execute()) as ItemRow[]);
  return {
    ...page,
    data: page.data.map((row) =>
      jobView(
        row,
        items.filter((item) => item.import_id === row.id),
      ),
    ),
  };
}
