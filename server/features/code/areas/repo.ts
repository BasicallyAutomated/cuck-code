/**
 * A project's areas (`code_project_areas`, ../projects-migrations/0002; src/api/contract/areas.ts): the rows, their
 * contract view, and the reads every other module shares: a project's confirmed areas (what scopes memory and focus)
 * and the area a path belongs to. The project itself is always found first through the scope predicate
 * (../workspace.ts › openForCode), so a read here never decides who may see a project.
 */
import type { Kysely, Selectable } from 'kysely';
import { areaForPath } from '@cuckcode/agent-runtime/areas';
import type { ProjectArea } from '../../../../src/api/contract/index.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import { projectsDb, type CodeProjectTables } from '../projects-repo.ts';

export type AreaRow = Selectable<CodeProjectTables['code_project_areas']>;

export const areaView = (row: AreaRow): ProjectArea => ({
  id: row.id,
  projectId: row.project_id,
  path: row.path,
  name: row.name,
  kind: row.kind,
  status: row.status,
  source: row.source,
  promotedProjectId: row.promoted_project_id,
  createdAt: new Date(row.created_at).toISOString(),
});

/** Every area of the project, sorted by path. */
export async function areaRowsOf(db: Kysely<CoreTables>, projectId: string): Promise<readonly AreaRow[]> {
  return projectsDb(db)
    .selectFrom('code_project_areas')
    .selectAll()
    .where('project_id', '=', projectId)
    .orderBy('path')
    .execute();
}

export async function areaRow(db: Kysely<CoreTables>, projectId: string, areaId: string): Promise<AreaRow | null> {
  return (
    (await projectsDb(db)
      .selectFrom('code_project_areas')
      .selectAll()
      .where('project_id', '=', projectId)
      .where('id', '=', areaId)
      .executeTakeFirst()) ?? null
  );
}

/** A confirmed area as memory and focus read it: its folder and whether it became a project of its own. */
export interface ScopingArea {
  readonly id: string;
  readonly path: string;
  readonly status: 'confirmed';
  readonly promoted: boolean;
  readonly promotedProjectId: string | null;
}

/** The project's confirmed areas (a project with no areas table yet, or none confirmed, has none). */
export async function confirmedAreasOf(db: Kysely<CoreTables>, projectId: string): Promise<readonly ScopingArea[]> {
  try {
    const rows = await projectsDb(db)
      .selectFrom('code_project_areas')
      .select(['id', 'path', 'promoted_project_id'])
      .where('project_id', '=', projectId)
      .where('status', '=', 'confirmed')
      .orderBy('path')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      path: row.path,
      status: 'confirmed' as const,
      promoted: row.promoted_project_id !== null,
      promotedProjectId: row.promoted_project_id,
    }));
  } catch {
    // An app without the code-projects module has no table: nothing is an area.
    return [];
  }
}

/** The confirmed area `relPath` lies in (the innermost; `areaForPath`), or null. */
export function scopingAreaFor(areas: readonly ScopingArea[], relPath: string): ScopingArea | null {
  return areaForPath(areas, relPath);
}
