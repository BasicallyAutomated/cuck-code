/**
 * The backfill's work (./thinking-squash-backfill.ts is its command): every FINISHED run saved before replies were
 * squashed at their end (./thinking-squash-live.ts) gets the same squash (./thinking-squash.ts), on a `node:sqlite`
 * handle of its own beside the live app.
 *
 *  - Dry run unless `apply`: nothing is written (the command opens the file read-only); the report says the rows and
 *    bytes it would remove (`rowBytesRemoved` adds each row's other columns and its two index keys to its event text).
 *  - Batched: at most `batchRows` rows removed per transaction (`begin immediate`, its writes, `commit`), then
 *    `pause`, so the app's own writer gets the lock (it waits up to 5 s for one: ../../core/db/sqlite.ts).
 *  - Only a finished run: its saved events end it and its turn row is not `running` (a running turn is never touched).
 *    Each stretch is guarded (its first row still as read, its other rows still deltas), else rolled back and skipped.
 *  - Idempotent and resumable: a squashed run has nothing left to do; runs go in run_key order and `lastRunKey` (logged
 *    as it goes) is where `after` picks up.
 */
import type { DatabaseSync } from 'node:sqlite';
import { MAX_PIECES, runFinished, squashPlan, type SquashChunk } from './thinking-squash.ts';

export interface BackfillOptions {
  /** False: a dry run (open `db` read-only). */
  readonly apply: boolean;
  /** At most this many rows removed per transaction. */
  readonly batchRows: number;
  /** Only runs after this run_key (the cursor a stopped run reported). */
  readonly after: string | null;
  /** Between two batches: the app's writer gets its turn. */
  readonly pause: () => Promise<void>;
  readonly log: (line: string) => void;
  /** Stop after this many runs (a trial on a few). */
  readonly stopAfterRuns?: number;
  /** Told each batch's size (the proof's probe). */
  readonly onBatch?: (rows: number) => void;
}

export interface BackfillReport {
  readonly apply: boolean;
  readonly runsScanned: number;
  /** Runs that are not over (no end saved, or their turn row still running): left as they are. */
  readonly runsNotFinished: number;
  readonly runsSquashed: number;
  readonly rowsRemoved: number;
  /** Bytes of event text (UTF-8) removed. */
  readonly eventBytesRemoved: number;
  /** The same with each removed row's other columns and its two index keys: about what the file frees. */
  readonly rowBytesRemoved: number;
  readonly batches: number;
  /** Stretches whose rows changed between the read and the write (skipped). */
  readonly staleChunks: number;
  /** The last run fully done: `--after` resumes there. */
  readonly lastRunKey: string | null;
  readonly pages: { readonly pageSize: number; readonly before: Pages; readonly after: Pages };
}

export interface Pages {
  readonly total: number;
  readonly free: number;
}

interface EventRow {
  readonly seq: number;
  readonly event: string;
  readonly session_id: string;
  readonly user_id: string;
  readonly created_at: string;
}

interface Pending {
  readonly runKey: string;
  readonly chunk: SquashChunk;
  readonly overhead: number;
}

const RUN_PAGE = 200;
const utf8 = new TextEncoder();
const bytes = (text: string): number => utf8.encode(text).length;

export function pagesOf(db: DatabaseSync): Pages {
  const total = db.prepare('pragma page_count').get() as { page_count: number };
  const free = db.prepare('pragma freelist_count').get() as { freelist_count: number };
  return { total: total.page_count, free: free.freelist_count };
}

export const mb = (count: number): string => `${(count / 1_048_576).toFixed(1)} MB`;

export async function backfill(db: DatabaseSync, options: BackfillOptions): Promise<BackfillReport> {
  const pageSize = (db.prepare('pragma page_size').get() as { page_size: number }).page_size;
  const before = pagesOf(db);
  const runKeys = db.prepare(
    'select distinct run_key from agent_turn_events where run_key > ? order by run_key limit ?',
  );
  const eventsOf = db.prepare(
    'select seq, event, session_id, user_id, created_at from agent_turn_events where run_key = ? order by seq',
  );
  const turnStatus = db.prepare('select status from agent_turns where id = ?');
  const update = options.apply
    ? db.prepare('update agent_turn_events set event = ? where run_key = ? and seq = ? and event = ?')
    : null;
  const remove = options.apply
    ? db.prepare(
        `delete from agent_turn_events where run_key = ? and seq in (select value from json_each(?))
           and event like '{"type":"thinking.delta"%'`,
      )
    : null;
  // A stretch never removes more rows than a batch holds (its rows go in one transaction).
  const maxPieces = Math.max(2, Math.min(MAX_PIECES, options.batchRows + 1));

  let runsScanned = 0;
  let runsNotFinished = 0;
  let runsSquashed = 0;
  let rowsRemoved = 0;
  let eventBytesRemoved = 0;
  let rowBytesRemoved = 0;
  let batches = 0;
  let staleChunks = 0;
  let lastRunKey: string | null = options.after;
  let doneThrough: string | null = options.after;
  let pending: Pending[] = [];
  let pendingRows = 0;

  const flush = async (): Promise<void> => {
    if (pending.length === 0) return;
    let removed = 0;
    if (update !== null && remove !== null) {
      db.exec('begin immediate');
      try {
        for (const { runKey, chunk, overhead } of pending) {
          db.exec('savepoint chunk');
          const ok =
            Number(update.run(chunk.after, runKey, chunk.seq, chunk.before).changes) === 1 &&
            Number(remove.run(runKey, JSON.stringify(chunk.removed)).changes) === chunk.removed.length;
          if (ok) {
            db.exec('release chunk');
            removed += chunk.removed.length;
            eventBytesRemoved += chunk.bytes;
            rowBytesRemoved += chunk.bytes + overhead;
          } else {
            db.exec('rollback to chunk');
            db.exec('release chunk');
            staleChunks += 1;
          }
        }
        db.exec('commit');
      } catch (error) {
        db.exec('rollback');
        throw error;
      }
    } else {
      for (const { chunk, overhead } of pending) {
        removed += chunk.removed.length;
        eventBytesRemoved += chunk.bytes;
        rowBytesRemoved += chunk.bytes + overhead;
      }
    }
    rowsRemoved += removed;
    batches += 1;
    options.onBatch?.(removed);
    pending = [];
    pendingRows = 0;
    lastRunKey = doneThrough;
    if (batches % 20 === 0)
      options.log(
        `batch ${String(batches)}: ${String(rowsRemoved)} rows (${mb(rowBytesRemoved)}) ${options.apply ? 'removed' : 'removable'}, ` +
          `${String(runsScanned)} runs read; resume with --after ${lastRunKey ?? '""'}`,
      );
    if (options.apply && batches % 10 === 0) db.exec('pragma wal_checkpoint(passive)');
    await options.pause();
  };

  let cursor = options.after ?? '';
  for (let done = false; !done;) {
    const page = runKeys.all(cursor, RUN_PAGE) as unknown as { run_key: string }[];
    if (page.length === 0) break;
    for (const { run_key: runKey } of page) {
      cursor = runKey;
      runsScanned += 1;
      const rows = eventsOf.all(runKey) as unknown as EventRow[];
      const { finished, turnId } = runFinished(rows);
      const row = turnId === null ? undefined : (turnStatus.get(turnId) as { status: string } | undefined);
      if (!finished || row?.status === 'running') runsNotFinished += 1;
      else {
        const bySeq = new Map(rows.map((entry) => [entry.seq, entry]));
        const chunks = squashPlan(rows, maxPieces);
        if (chunks.length > 0) runsSquashed += 1;
        for (const chunk of chunks) {
          if (pendingRows + chunk.removed.length > options.batchRows) await flush();
          // Each removed row's other columns, and its keys in the primary key and the session index.
          const overhead = chunk.removed.reduce((sum, seq) => {
            const entry = bySeq.get(seq);
            if (entry === undefined) return sum;
            const key = bytes(runKey);
            return sum + key * 3 + bytes(entry.session_id) * 2 + bytes(entry.user_id) + bytes(entry.created_at) + 24;
          }, 0);
          pending.push({ runKey, chunk, overhead });
          pendingRows += chunk.removed.length;
        }
      }
      doneThrough = runKey;
      if (pending.length === 0) lastRunKey = runKey;
      if (options.stopAfterRuns !== undefined && runsScanned >= options.stopAfterRuns) {
        done = true;
        break;
      }
    }
  }
  await flush();
  lastRunKey = doneThrough;

  return {
    apply: options.apply,
    runsScanned,
    runsNotFinished,
    runsSquashed,
    rowsRemoved,
    eventBytesRemoved,
    rowBytesRemoved,
    batches,
    staleChunks,
    lastRunKey,
    pages: { pageSize, before, after: pagesOf(db) },
  };
}
