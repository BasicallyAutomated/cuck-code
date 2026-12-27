/**
 * What a module needs to let go of a deleted coding project's rows (`releaseProject`) and to repair, at boot, the rows
 * an earlier delete left behind: delete by project id from the module's OWN tables (counts per table), and find the
 * project ids those tables name that no project has any more. Each module calls these on its own tables; none reaches
 * into another module's.
 */
import { sql, type Kysely } from 'kysely';
import type { ProjectRelease } from '../../core/events.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { projectsDb } from './projects-repo.ts';

/** `[table, project-id column]`, in an order that deletes children before parents. */
export type ProjectTable = readonly [table: string, column: string];

/** Deletes the rows naming any of `projectIds` from each table; answers a count per table that lost any. */
export async function removeProjectRows(
  db: Kysely<CoreTables>,
  tables: readonly ProjectTable[],
  projectIds: readonly string[],
): Promise<Record<string, number>> {
  const removed: Record<string, number> = {};
  if (projectIds.length === 0) return removed;
  for (const [table, column] of tables) {
    const result =
      await sql`delete from ${sql.table(table)} where ${sql.ref(column)} in (${sql.join(projectIds)})`.execute(db);
    const count = Number(result.numAffectedRows ?? 0);
    if (count > 0) removed[table] = count;
  }
  return removed;
}

/** The distinct project ids the tables name that no project has (a project deleted before its rows were let go of). */
export async function orphanedProjectIds(
  db: Kysely<CoreTables>,
  tables: readonly ProjectTable[],
): Promise<readonly string[]> {
  const named = new Set<string>();
  for (const [table, column] of tables) {
    const rows = await sql<{
      id: string | null;
    }>`select distinct ${sql.ref(column)} as id from ${sql.table(table)}`.execute(db);
    for (const row of rows.rows) if (row.id !== null && row.id !== '') named.add(row.id);
  }
  if (named.size === 0) return [];
  const live = new Set((await projectsDb(db).selectFrom('code_projects').select('id').execute()).map((row) => row.id));
  return [...named].filter((id) => !live.has(id));
}

/** The hook's answer for a module that removed something (null: it held nothing of the project). */
export function removedAnswer(module: string, removed: Readonly<Record<string, number>>): ProjectRelease | null {
  return Object.keys(removed).length === 0 ? null : { kind: 'removed', module, removed };
}

/**
 * A module's two halves of letting go of deleted projects, over its own tables: `release` for its `releaseProject`
 * hook, `sweep` for its `afterMigrate` (rows an earlier delete left behind; 2026-11-26: nine modules kept a deleted
 * project's runs, settings and findings for good). A sweep that cannot run is logged, never a failed boot.
 */
export function projectRowsCleanup(module: string, tables: readonly ProjectTable[]) {
  return {
    release: async (projectId: string, services: AppServices): Promise<ProjectRelease | null> =>
      removedAnswer(module, await removeProjectRows(services.db, tables, [projectId])),
    sweep: async (services: AppServices): Promise<void> => {
      try {
        const orphans = await orphanedProjectIds(services.db, tables);
        if (orphans.length === 0) return;
        const removed = await removeProjectRows(services.db, tables, orphans);
        services.log.info({ module, projects: orphans.length, removed }, 'removed rows of deleted projects');
      } catch (error) {
        services.log.warn({ err: error, module }, 'the rows of deleted projects could not be swept');
      }
    },
  };
}
