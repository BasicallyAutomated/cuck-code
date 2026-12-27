/** The project row an import item fills: its place under the storage root, and dropping it when the import is refused. */
import { rm } from 'node:fs/promises';
import type { AppServices } from '../../core/module.ts';
import { folderOfPlace } from '../project-folders/folder.ts';
import type { ProjectPlace } from '../storage/root.ts';
import type { ImportsDb, ItemRow } from './repo.ts';

/** A project row's place under the storage root (server/features/storage). */
export const placeFrom = (row: {
  readonly id: string;
  readonly scope: ProjectPlace['scope'];
  readonly org_id: string | null;
  readonly owner_id: string | null;
}): ProjectPlace => ({ id: row.id, scope: row.scope, orgId: row.org_id, ownerId: row.owner_id });

/** Drops the project a refused item would have filled: its row and its folder. */
export async function dropProject(db: ImportsDb, services: AppServices, item: ItemRow): Promise<void> {
  if (item.project_id === null) return;
  const row = await db.selectFrom('code_projects').selectAll().where('id', '=', item.project_id).executeTakeFirst();
  if (row !== undefined) {
    await rm(await folderOfPlace(services, db, placeFrom(row)), { recursive: true, force: true });
    await db.deleteFrom('code_projects').where('id', '=', row.id).execute();
  }
}
