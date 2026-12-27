/**
 * Deleting old rows without stopping the app (the `core.housekeeping` job). One `delete … where finished_at < …` over
 * a large table reads every row in one synchronous statement and holds the one writer for it (the jobs table had
 * 116,000 rows), so old rows go a window at a time instead:
 *
 *  - The table is walked in rowid order, PRUNE_WINDOW_ROWS rowids per statement (a range of the rowid itself: no
 *    index needed, never more than a window's rows read or deleted at once), each its own short transaction, with a
 *    turn of the event loop between windows.
 *  - The walk stops at the first row created at or after `createdBefore`. Rows are numbered in the order they are
 *    inserted (one writer, a rowid above the largest), so every row after it is newer still, and a row created after
 *    the cutoff cannot have finished (or been delivered) before it: the recent end of the table is never read.
 */
import { sql, type Kysely, type RawBuilder } from 'kysely';
import type { Db } from '../db/database.ts';
import { yieldToEventLoop } from './yield.ts';

/** Rowids per delete statement (a few milliseconds of work each on a 6.5 GB database). */
export const PRUNE_WINDOW_ROWS = 2_000;
/** Finished jobs are kept this long … */
export const JOBS_DONE_KEEP_DAYS = 7;
/** … and failed ones this long (kept for inspection). */
export const JOBS_FAILED_KEEP_DAYS = 30;

const DAY_MS = 86_400_000;

export interface PruneWindows {
  /** The table (its rows need a rowid and a `created_at`). */
  readonly table: string;
  /** Which rows of a window go: a condition on the row's own columns. */
  readonly deletable: RawBuilder<unknown>;
  /** No row created at or after this is deletable: the walk ends at the first one. */
  readonly createdBefore: Date;
  readonly windowRows?: number;
}

/** Deletes the deletable rows of `options.table` a window at a time; answers how many, and how many windows. */
export async function pruneInWindows<T>(
  db: Kysely<T>,
  options: PruneWindows,
): Promise<{ readonly deleted: number; readonly windows: number }> {
  const table = sql.table(options.table);
  const size = options.windowRows ?? PRUNE_WINDOW_ROWS;
  const first = await sql<{ r: number }>`select rowid as r from ${table} order by rowid limit 1`.execute(db);
  let from = first.rows[0]?.r;
  let deleted = 0;
  let windows = 0;
  while (from !== undefined) {
    const to = from + size;
    const result = await sql`
      delete from ${table} where rowid >= ${from} and rowid < ${to} and (${options.deletable})`.execute(db);
    deleted += Number(result.numAffectedRows ?? 0n);
    windows += 1;
    const next = await sql<{ r: number; fresh: number }>`
      select rowid as r, created_at >= ${options.createdBefore} as fresh from ${table}
      where rowid >= ${to} order by rowid limit 1`.execute(db);
    const row = next.rows[0];
    if (row === undefined || row.fresh === 1) break;
    from = row.r;
    await yieldToEventLoop();
  }
  return { deleted, windows };
}

/** Jobs done more than JOBS_DONE_KEEP_DAYS ago, and failed more than JOBS_FAILED_KEEP_DAYS ago. */
export async function pruneFinishedJobs(
  db: Db,
  now = new Date(),
  windowRows?: number,
): Promise<{ readonly deleted: number; readonly windows: number }> {
  const done = new Date(now.getTime() - JOBS_DONE_KEEP_DAYS * DAY_MS);
  const failed = new Date(now.getTime() - JOBS_FAILED_KEEP_DAYS * DAY_MS);
  return pruneInWindows(db, {
    table: 'jobs',
    deletable: sql`(status = 'done' and finished_at < ${done}) or (status = 'failed' and finished_at < ${failed})`,
    // the later cutoff: no row created after it finished before either
    createdBefore: done,
    ...(windowRows === undefined ? {} : { windowRows }),
  });
}
