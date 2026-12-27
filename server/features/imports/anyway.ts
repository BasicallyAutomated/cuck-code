/**
 * "Import anyway for this project" (2026-11-30: the licence check is set project by project). When the safety
 * scan refuses a project for its licences ALONE (../safety-scans/service.ts › licenceOnlyBlock), the job keeps the
 * project (empty) and its source (./runner.ts), and names the classes on the item (`error.licences`). Its starter may
 * then import it anyway: the classes that blocked it become `warn` in the project's own licence settings
 * (`CodeProjectSettings.licences`, through the projects service AS THE PERSON, so they must be allowed to change the
 * project) and the item runs again from its source, scanned under the project's policy now. A block by anything else
 * (a secret, an advisory) names no classes, and stays a block.
 *
 * A person's decision: only the import's starter, over the app's own route; no AI tool calls it (an agent reading the
 * job is told to ask the person, IMPORT_ANYWAY_NOTE).
 */
import type { Kysely } from 'kysely';
import type { CodeImportJob, LicenceClass, ScanAction } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { settingsOf, updateProject } from '../code/projects-service.ts';
import { dropAttachmentRefs } from '../uploads/repo.ts';
import { importsDb, parsed } from './repo.ts';
import { getImport, REF_KIND, RUN_ATTEMPTS, RUN_JOB } from './service.ts';

/** Said after the refusal's message when licences alone blocked it (the person and any agent reading the job). */
export const IMPORT_ANYWAY_NOTE =
  'Only licences blocked it: the person who started the import may import it anyway for this project (on the ' +
  'import’s page), which lets those licences through in this project’s own settings. Until then the project is ' +
  'kept, empty. An AI agent cannot decide this for them.';

export async function importAnyway(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  ids: { readonly importId: string; readonly itemId: string },
): Promise<CodeImportJob> {
  if (!isUuid(ids.importId) || !isUuid(ids.itemId)) throw notFound('The import');
  const db = importsDb(base);
  const row = await db
    .selectFrom('code_import_items as i')
    .innerJoin('code_imports as j', 'j.id', 'i.import_id')
    .selectAll('i')
    .select('j.status as job_status')
    .where('i.id', '=', ids.itemId)
    .where('i.import_id', '=', ids.importId)
    .where('j.created_by', '=', principal.userId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The import');
  const licences = row.blocked_licences === null ? [] : parsed(row.blocked_licences);
  if (
    row.phase !== 'failed' ||
    row.error_code !== 'safety_blocked' ||
    licences.length === 0 ||
    row.project_id === null
  ) {
    throw conflict('Only a project refused for its licences alone can be imported anyway.');
  }
  if (row.job_status === 'queued' || row.job_status === 'running') {
    throw conflict('The import is still running: import this project anyway once it has finished.');
  }
  // The project's own licence setting, as the person (updateProject: they must see the project and may change it).
  const project = await db
    .selectFrom('code_projects')
    .select('settings')
    .where('id', '=', row.project_id)
    .executeTakeFirst();
  if (project === undefined) throw conflict('The project was deleted: start a new import.');
  const own: Partial<Record<LicenceClass, ScanAction>> = { ...settingsOf(project.settings).licences };
  for (const licenceClass of licences) own[licenceClass] = 'warn';
  await updateProject(base, services, principal, row.project_id, { settings: { licences: own } });
  // The item runs again from its source (its uploads were kept for it); the job with it, with a fresh time budget.
  const now = services.now();
  await db
    .updateTable('code_import_items')
    .set({
      phase: 'queued',
      error_code: null,
      error_message: null,
      blocked_licences: null,
      heartbeat_at: null,
      files_done: 0,
      bytes_done: 0,
      attempts: 0,
    })
    .where('id', '=', row.id)
    .execute();
  await db
    .updateTable('code_imports')
    .set({ status: 'queued', started_at: null, finished_at: null, updated_at: now })
    .where('id', '=', row.import_id)
    .execute();
  await enqueue(base, RUN_JOB, { importId: row.import_id }, { dedupeKey: row.import_id, maxAttempts: RUN_ATTEMPTS });
  return getImport(base, principal, row.import_id);
}

/**
 * A deleted project's imports that were refused for their licences alone let go of their uploads (the job kept them
 * for "import anyway"; ./module.ts's `releaseProject`). Nothing else of the project is the imports' to remove.
 */
export async function releaseHeldUploads(db: Kysely<CoreTables>, projectId: string): Promise<null> {
  const held = await importsDb(db)
    .selectFrom('code_import_items')
    .select('id')
    .where('project_id', '=', projectId)
    .where('blocked_licences', 'is not', null)
    .execute();
  await dropAttachmentRefs(
    db,
    REF_KIND,
    held.map((item) => item.id),
  );
  return null;
}
