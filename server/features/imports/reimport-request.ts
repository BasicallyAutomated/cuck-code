/**
 * The re-import request (A2d.8): a new job with one item that imports an updated source into the project an earlier
 * item of the caller's made. Only that import's starter may, while they may still change the project; the new
 * source is checked like any other (./service.ts › checkSource), and the earlier item must have finished.
 */
import type { Kysely } from 'kysely';
import type { CodeImportJob, ReimportCodeProjectRequest } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { addAttachmentRef } from '../uploads/repo.ts';
import { importsDb, jobView } from './repo.ts';
import { withConfiguredBudget } from './budget.ts';
import { checkSource, REF_KIND, RUN_ATTEMPTS, RUN_JOB } from './service.ts';
import type { SourceDeps } from './sources.ts';

export async function reimport(
  base: Kysely<CoreTables>,
  services: AppServices,
  deps: SourceDeps & { readonly budget: CodeImportJob['budget'] },
  principal: Principal,
  ids: { readonly importId: string; readonly itemId: string },
  request: ReimportCodeProjectRequest,
): Promise<CodeImportJob> {
  deps = await withConfiguredBudget(services, deps);
  if (!isUuid(ids.importId) || !isUuid(ids.itemId)) throw notFound('The import');
  const db = importsDb(base);
  const before = await db
    .selectFrom('code_import_items as i')
    .innerJoin('code_imports as j', 'j.id', 'i.import_id')
    .selectAll('i')
    .where('i.id', '=', ids.itemId)
    .where('i.import_id', '=', ids.importId)
    .where('j.created_by', '=', principal.userId)
    .executeTakeFirst();
  if (before === undefined) throw notFound('The import');
  if (before.phase !== 'done' || before.project_id === null) {
    throw conflict('Only a project whose import finished can be imported again.');
  }
  const running = await db
    .selectFrom('code_import_items')
    .select('id')
    .where('project_id', '=', before.project_id)
    .where('phase', 'not in', ['done', 'failed'])
    .executeTakeFirst();
  if (running !== undefined) throw conflict('This project is being imported already.');
  const project = await openForCode(base, services, principal, before.project_id, 'work');
  const checked = await checkSource(base, services, deps, principal, request.source);
  const now = services.now();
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
  const item = await db
    .insertInto('code_import_items')
    .values({
      import_id: job.id,
      position: 0,
      name: project.name.slice(0, 120),
      scope: before.scope,
      source: request.source,
      source_label: checked.label,
      project_id: project.id,
      phase: 'queued',
      files_total: null,
      bytes_total: null,
      history: null,
      history_note: null,
      error_code: null,
      error_message: null,
      inventory: null,
      secrets: null,
      analysis: null,
      analysis_outputs: null,
      report: null,
      reimport_of: before.id,
      heartbeat_at: null,
      // A re-import keeps the project's blocks as they are now (its Data trail); the form asks for none.
      blocks: null,
      blocks_saved_at: null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  for (const [attachmentId, upload] of checked.uploads) {
    await addAttachmentRef(base, { attachmentId, orgId: upload.orgId, ownerKind: REF_KIND, ownerId: item.id });
  }
  await enqueue(base, RUN_JOB, { importId: job.id }, { dedupeKey: job.id, maxAttempts: RUN_ATTEMPTS });
  return jobView(job, [item]);
}
