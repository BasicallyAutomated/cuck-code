/**
 * Removing a deleted project's previews: its published pages with every stored version's bundle on disk (the page's
 * folder under the builds root and the manifests beside it), their saved viewer data, choices, share lists and the
 * live preview's row. `releaseProject` (module.ts) runs it before the project's rows go; the boot repair runs it for
 * pages whose project no longer exists. Another project's pages are never touched.
 */
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { sql, type Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { orphanedProjectIds, removeProjectRows } from '../code/project-rows.ts';
import { projectsRoot } from '../storage/module.ts';
import type { AppServices } from '../../core/module.ts';
import { BUILDS_FOLDER } from './bundle.ts';

const TABLES = [
  ['preview_choices', 'project_id'],
  ['preview_live', 'project_id'],
] as const;

/** Every table that names a project (directly), for finding orphans. */
const NAMING = [...TABLES, ['preview_pages', 'project_id']] as const;

/** Deletes the previews of `projectIds`; answers a count per kind of thing removed (empty: it held none). */
export async function purgeProjectPreviews(
  services: AppServices,
  projectIds: readonly string[],
): Promise<Record<string, number>> {
  const db: Kysely<CoreTables> = services.db;
  const removed: Record<string, number> = {};
  if (projectIds.length === 0) return removed;
  const pages = await sql<{
    id: string;
  }>`select id from preview_pages where project_id in (${sql.join(projectIds)})`.execute(db);
  const ids = pages.rows.map((row) => row.id);
  if (ids.length > 0) {
    const root = path.join(await projectsRoot(services), BUILDS_FOLDER);
    for (const id of ids) await rm(path.join(root, id), { recursive: true, force: true });
    const people =
      await sql`delete from preview_people where target_kind = 'page' and target_id in (${sql.join(ids)})`.execute(db);
    const pageTables = [
      ['preview_storage', 'page_id'],
      ['preview_versions', 'page_id'],
      ['preview_pages', 'id'],
    ] as const;
    Object.assign(removed, await removeProjectRows(db, pageTables, ids));
    if (Number(people.numAffectedRows ?? 0) > 0) removed['preview_people'] = Number(people.numAffectedRows);
  }
  await sql`delete from preview_people where target_kind = 'live' and target_id in (${sql.join(projectIds)})`.execute(
    db,
  );
  Object.assign(removed, await removeProjectRows(db, TABLES, projectIds));
  return removed;
}

/** Boot repair: the previews of projects that no longer exist. Idempotent. */
export async function purgeOrphanPreviews(services: AppServices): Promise<void> {
  const orphans = await orphanedProjectIds(services.db, NAMING);
  if (orphans.length === 0) return;
  const removed = await purgeProjectPreviews(services, orphans);
  services.log.info({ module: 'previews', projects: orphans.length, removed }, 'removed rows of deleted projects');
}
