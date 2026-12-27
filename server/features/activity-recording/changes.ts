/**
 * Lead time for changes (C4d.2, the app part; DORA): a deploy's insight row carries the change times of what it
 * shipped, from this app's own record of the project (./migrations/0001_activity_change_marks.sql):
 *
 *   commit   every `commit_changes` the agent made (its sha), at the turn's end
 *   merge    every lane the merge queue merged (its branch), when it merged (read from the lanes this app has open)
 *   deploy   every deploy job the agent read to its end
 *
 * A deploy's changes are the commits and merges since the project's previous deploy (a different job): the first
 * and last commit, the last merge, the count, and the deploy's own end. Never guessed: a time this app did not see is
 * null (a deploy with no commit seen says `commits: 0`), so the hub can tell "no lead time" from "an instant one".
 */
import type { Turn } from '@cuckcode/agent-runtime';
import { sql, type Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import type { CuckLane } from '../lanes/store.ts';
import type { DeployChanges } from './payloads.ts';

export type ChangeKind = 'commit' | 'merge' | 'deploy';

export interface ChangeMark {
  readonly id: string;
  readonly kind: ChangeKind;
  readonly ref: string | null;
  /** ISO time. */
  readonly at: string;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type ChangeTables = {
  activity_change_marks: { id: string; project_id: string; kind: ChangeKind; ref: string | null; at: string };
};

const marksDb = (db: Kysely<CoreTables>) => db.$extendTables<ChangeTables>();

const SHA = /^[0-9a-f]{7,64}$/i;

/** Whether this database holds the marks table (the activity-recording module's, local mode). */
export async function hasChangeMarks(db: Kysely<CoreTables>): Promise<boolean> {
  const { rows } = await sql<{ n: number }>`
    select count(*) as n from sqlite_master where type = 'table' and name = 'activity_change_marks'`.execute(db);
  return (rows[0]?.n ?? 0) > 0;
}

/** The commits the agent made in `turn` (a successful `commit_changes`, its sha), at the turn's end. */
export function commitMarks(turn: Turn): readonly ChangeMark[] {
  const at = new Date(turn.endedAt ?? turn.startedAt).toISOString();
  const out: ChangeMark[] = [];
  for (const step of turn.steps) {
    if (step.kind !== 'tool' || step.call.name !== 'commit_changes' || !step.outcome.ok) continue;
    const value = step.outcome.value as { sha?: unknown } | null;
    const sha = typeof value?.sha === 'string' && SHA.test(value.sha) ? value.sha : null;
    if (sha !== null) out.push({ id: `commit:${sha}`, kind: 'commit', ref: sha, at });
  }
  return out;
}

/**
 * The lanes of `projectId` the merge queue merged, from the lanes this app has opened (records only, no git). A
 * relaunch starts with none open, so a merge before it is not seen (its deploy then says `mergedAt: null`).
 */
export async function laneMergeMarks(services: AppServices, projectId: string): Promise<readonly ChangeMark[]> {
  const opened = laneWorkspacesOf(services).opened(projectId);
  if (opened === undefined) return [];
  try {
    const lanes = await (await opened).store.listByProject(projectId);
    return lanes
      .filter((lane) => lane.status === 'merged' && lane.endedAt !== null)
      .map((lane) => ({
        id: `merge:${lane.id}`,
        kind: 'merge' as const,
        ref: lane.branch.slice(0, 300),
        at: new Date(lane.endedAt ?? 0).toISOString(),
      }));
  } catch {
    return []; // the project's lanes could not be opened: no merge is seen
  }
}

/** The mark of a merged lane (its id is the lane's, so the turn-end read and this one keep one row). */
export const mergeMarkOf = (lane: Pick<CuckLane, 'id' | 'branch' | 'endedAt'>, now: Date): ChangeMark => ({
  id: `merge:${lane.id}`,
  kind: 'merge',
  ref: lane.branch.slice(0, 300),
  at: new Date(lane.endedAt ?? now.getTime()).toISOString(),
});

/** Keeps `marks` for `projectId` (once each: a mark already kept is left as it was). */
export async function keepChangeMarks(
  db: Kysely<CoreTables>,
  projectId: string,
  marks: readonly ChangeMark[],
): Promise<void> {
  for (const mark of marks) {
    await marksDb(db)
      .insertInto('activity_change_marks')
      .values({ id: mark.id.slice(0, 300), project_id: projectId, kind: mark.kind, ref: mark.ref, at: mark.at })
      .onConflict((oc) => oc.columns(['project_id', 'id']).doNothing())
      .execute();
  }
}

/**
 * The change times of deploy job `jobId` of `projectId`, ended at `deployedAt`: the commits and merges after the
 * project's previous deploy (another job, kept before this one ended) up to this end. Keeps the deploy's own mark,
 * so the next deploy starts from it. Read again for the same job (a relaunch's sweep), it answers the same.
 */
export async function deployChanges(
  db: Kysely<CoreTables>,
  projectId: string,
  jobId: string,
  deployedAt: string,
): Promise<DeployChanges> {
  const handle = marksDb(db);
  const own = `deploy:${jobId}`;
  const kept = await handle
    .selectFrom('activity_change_marks')
    .select('at')
    .where('project_id', '=', projectId)
    .where('id', '=', own)
    .executeTakeFirst();
  // The deploy's end is its FIRST recorded end: a later read of the same job (succeeded after deployed) moves nothing.
  const end = kept?.at ?? deployedAt;
  const previous = await handle
    .selectFrom('activity_change_marks')
    .select('at')
    .where('project_id', '=', projectId)
    .where('kind', '=', 'deploy')
    .where('id', '<>', own)
    .where('at', '<', end)
    .orderBy('at', 'desc')
    .limit(1)
    .executeTakeFirst();
  const since = previous?.at ?? '';
  const between = await handle
    .selectFrom('activity_change_marks')
    .select(['kind', 'at'])
    .where('project_id', '=', projectId)
    .where('kind', 'in', ['commit', 'merge'])
    .where('at', '>', since)
    .where('at', '<=', end)
    .orderBy('at')
    .execute();
  const commits = between.filter((mark) => mark.kind === 'commit').map((mark) => mark.at);
  const merges = between.filter((mark) => mark.kind === 'merge').map((mark) => mark.at);
  await keepChangeMarks(db, projectId, [{ id: own, kind: 'deploy', ref: jobId, at: end }]);
  return {
    firstChangeAt: commits[0] ?? null,
    lastChangeAt: commits.at(-1) ?? null,
    mergedAt: merges.at(-1) ?? null,
    deployedAt: end,
    commits: commits.length,
  };
}
