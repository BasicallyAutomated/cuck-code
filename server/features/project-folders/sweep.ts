/**
 * The scratch sweep (A1.23): every project's scratch folders older than its retention (`project_folder_settings`,
 * default 7 days) are removed, except a live session's (a session not closed, in both modes: local mode keeps its
 * sessions on SQLite since L.4). A session's own scratch
 * goes when it ends (./wiring.ts › endSessionFolders); this catches the ones a crash or a lost process left.
 */
import type { AppServices } from '../../core/module.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { projectsRoot } from '../storage/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { projectFolderOf } from './folder.ts';
import { sweepOldScratch } from '../../../packages/cli/src/local/project-folder-node.ts';
import { DEFAULT_RETENTION_DAYS, foldersDb } from './repo.ts';
import { layoutOf } from './service.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type SessionTables = { agent_sessions: { id: string; status: string } };

/** The ids of sessions still open (none when the sessions module does not run in this app). */
export async function liveSessionIds(services: AppServices): Promise<ReadonlySet<string>> {
  if (!moduleRuns(services, 'sessions')) return new Set();
  const rows = await services.db
    .$extendTables<SessionTables>()
    .selectFrom('agent_sessions')
    .select('id')
    .where('status', '!=', 'closed')
    .execute();
  return new Set(rows.map((row) => row.id));
}

export interface SweepSummary {
  readonly projects: number;
  readonly removed: number;
}

export async function sweepScratch(
  services: AppServices,
  live: ReadonlySet<string> | null = null,
): Promise<SweepSummary> {
  const sessions = live ?? (await liveSessionIds(services));
  const root = await projectsRoot(services);
  const layout = layoutOf(services);
  const rows = await projectsDb(services.db)
    .selectFrom('code_projects')
    .select(['id', 'scope', 'org_id', 'owner_id'])
    // A chats container has no folder (../sessions/projectless-runtime.ts).
    .where('kind', '=', 'project')
    .execute();
  const settings = new Map(
    (
      await foldersDb(services.db)
        .selectFrom('project_folder_settings')
        .select(['project_id', 'scratch_retention_days'])
        .execute()
    ).map((row) => [row.project_id, row.scratch_retention_days]),
  );
  let removed = 0;
  for (const row of rows) {
    const place = { id: row.id, scope: row.scope, orgId: row.org_id, ownerId: row.owner_id };
    const done = await sweepOldScratch(await projectFolderOf(services.db, root, place), layout, {
      retentionDays: settings.get(row.id) ?? DEFAULT_RETENTION_DAYS,
      now: services.now(),
      isLive: (sessionId) => sessions.has(sessionId),
    });
    removed += done.length;
  }
  return { projects: rows.length, removed };
}
