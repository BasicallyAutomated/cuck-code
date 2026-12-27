/**
 * What the hub may reach of this app's projects (L.19): every project but the ones the person hid. The project's
 * name, id and change time only, and its secrets as references (`secret:<name>`), never values: the project-secrets
 * store is not part of local mode yet, so the list is empty until it is (L.7), and a value can never be put there.
 */
import type { Kysely } from 'kysely';
import type { AppLinkProject } from '../../../packages/sdk/src/hub/app-link/wire.ts';
import type { AppLinkProjectEntry } from '../../../src/api/contract/app-link.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound } from '../../core/errors.ts';
import { linkedJobs } from './ops/store.ts';
import { appLinkDb, LINK_ROW_ID } from './repo.ts';
import { appLinkSeams } from './seams.ts';

const toIso = (value: Date | string): string => (value instanceof Date ? value : new Date(value)).toISOString();

/** Every project, with whether the hub may reach it (Settings › Connections › AutoHUB lists these). */
export async function projectEntries(db: Kysely<CoreTables>): Promise<readonly AppLinkProjectEntry[]> {
  const handle = appLinkDb(db);
  const [projects, hidden] = await Promise.all([
    // A person's chats container (../sessions/projectless-runtime.ts) is no project: never offered to the hub.
    handle
      .selectFrom('code_projects')
      .select(['id', 'name'])
      .where('kind', '=', 'project')
      .orderBy('name')
      .orderBy('id')
      .execute(),
    handle.selectFrom('app_link_hidden_projects').select('project_id').execute(),
  ]);
  const hiddenIds = new Set(hidden.map((row) => row.project_id));
  return projects.map((row) => ({ projectId: row.id, name: row.name, visible: !hiddenIds.has(row.id) }));
}

/**
 * The projects the hub of the link `linkId` may reach, as that link sends them: every hub reaches the same projects
 * (hiding is the app's), each sees only the jobs of its own (accounts phase 4b).
 */
export async function visibleProjects(
  db: Kysely<CoreTables>,
  linkId: string = LINK_ROW_ID,
): Promise<readonly AppLinkProject[]> {
  const handle = appLinkDb(db);
  const hideHidden = appLinkSeams.honourHidden();
  const rows = await handle
    .selectFrom('code_projects')
    .select(['id', 'name', 'updated_at'])
    .where('kind', '=', 'project')
    .$if(hideHidden, (q) => q.where('id', 'not in', handle.selectFrom('app_link_hidden_projects').select('project_id')))
    .orderBy('name')
    .orderBy('id')
    .execute();
  const jobs = await linkedJobs(db, linkId);
  return rows.map((row) => {
    const job = jobs.get(row.id);
    return {
      id: row.id,
      name: row.name,
      updatedAt: toIso(row.updated_at),
      secretRefs: [],
      ...(job === undefined ? {} : { job: { launchSiteJobId: job.launchSiteJobId, businessId: job.businessId } }),
    };
  });
}

/** Hides a project from the hub, or shows it again. */
export async function setProjectVisible(db: Kysely<CoreTables>, projectId: string, visible: boolean): Promise<void> {
  const handle = appLinkDb(db);
  const project = await handle.selectFrom('code_projects').select('id').where('id', '=', projectId).executeTakeFirst();
  if (project === undefined) throw notFound('The project');
  if (visible) {
    await handle.deleteFrom('app_link_hidden_projects').where('project_id', '=', projectId).execute();
  } else {
    await handle
      .insertInto('app_link_hidden_projects')
      .values({ project_id: projectId })
      .onConflict((oc) => oc.column('project_id').doNothing())
      .execute();
  }
}
