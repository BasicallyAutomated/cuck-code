/**
 * The one-time backfill of finished turns' reasoning (./thinking-squash-batches.ts), on a database file of its own:
 *
 *  B1  a dry run (the default) reports the rows and bytes it would remove and writes nothing: on a read-only handle
 *      (as the command opens it), the file's bytes the same after;
 *  B2  with `apply` it squashes every finished run as the dry run said, and leaves a running run (no end, or a turn row
 *      that still runs) as it was;
 *  B3  run again it does nothing;
 *  B4  it works in batches of at most `batchRows` rows, each its own transaction, and between two batches the
 *      database is free: another connection writes there at once (what keeps the live app responsive);
 *  B5  stopped and started again after the cursor it reported (`after`), it finishes the job, as a full run would.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backfill, type BackfillOptions } from './thinking-squash-batches.ts';

let dir: string;
let file: string;

const quiet: Pick<BackfillOptions, 'log'> = { log: () => undefined };

/** The tables the backfill reads, as the sessions migrations make them (the columns it touches). */
function seed(runs: readonly { runKey: string; turnId: string; deltas: number; end: string | null; row: string }[]) {
  const db = new DatabaseSync(file);
  db.exec('pragma journal_mode = wal');
  db.exec(`create table agent_turns (id text primary key, status text not null);
    create table agent_turn_events (run_key text not null, session_id text not null, seq integer not null,
      user_id text not null, event text not null, created_at text not null, primary key (run_key, seq));
    create index agent_turn_events_session on agent_turn_events (session_id, run_key);
    create table other (n integer)`);
  const insert = db.prepare('insert into agent_turn_events values (?, ?, ?, ?, ?, ?)');
  for (const run of runs) {
    db.prepare('insert into agent_turns values (?, ?)').run(run.turnId, run.row);
    const events: unknown[] = [{ type: 'turn.started', turnId: run.turnId, sessionId: 's' }];
    for (let index = 0; index < run.deltas; index += 1)
      events.push({ type: 'thinking.delta', turnId: run.runKey, text: `w${String(index)} `, at: 1000 + index });
    events.push({ type: 'text.delta', turnId: run.runKey, text: 'Done.' });
    if (run.end !== null) events.push({ type: 'turn.ended', turn: { id: run.turnId, status: run.end } });
    for (const [index, event] of events.entries())
      insert.run(run.runKey, 's', index + 1, 'u', JSON.stringify(event), '2026-12-09T00:00:00.000Z');
  }
  db.close();
}

const RUNS = [
  { runKey: 'run-a', turnId: 'turn-a', deltas: 40, end: 'done', row: 'done' },
  { runKey: 'run-b', turnId: 'turn-b', deltas: 25, end: 'stopped', row: 'stopped' },
  { runKey: 'run-c', turnId: 'turn-c', deltas: 30, end: null, row: 'running' },
  { runKey: 'run-d', turnId: 'turn-d', deltas: 30, end: 'done', row: 'running' },
  { runKey: 'run-e', turnId: 'turn-e', deltas: 12, end: 'interrupted', row: 'interrupted' },
];
/** Rows the finished runs (a, b, e) hold that a squash leaves out: all their deltas but one each. */
const REMOVABLE = 39 + 24 + 11;

const options = (more: Partial<BackfillOptions> = {}): BackfillOptions => ({
  apply: false,
  batchRows: 5_000,
  after: null,
  pause: () => Promise.resolve(),
  ...quiet,
  ...more,
});

const hashOf = (): string => createHash('sha256').update(readFileSync(file)).digest('hex');
const rowsOf = (runKey: string): { seq: number; event: string }[] => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db
      .prepare('select seq, event from agent_turn_events where run_key = ? order by seq')
      .all(runKey) as unknown as { seq: number; event: string }[];
  } finally {
    db.close();
  }
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'cc-squash-backfill-'));
  file = path.join(dir, 'app.db');
  seed(RUNS);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the reasoning backfill', () => {
  it('B1: a dry run reports what it would remove and writes nothing', async () => {
    const before = hashOf();
    const report = await backfill(new DatabaseSync(file, { readOnly: true }), options());
    expect(report).toMatchObject({ apply: false, rowsRemoved: REMOVABLE, runsScanned: 5, runsNotFinished: 2 });
    expect(report.eventBytesRemoved).toBeGreaterThan(REMOVABLE * 40);
    expect(report.rowBytesRemoved).toBeGreaterThan(report.eventBytesRemoved);
    expect(hashOf()).toBe(before);
    expect(rowsOf('run-a')).toHaveLength(43);
  });

  it('B2, B3: applied, it squashes the finished runs only; run again it does nothing', async () => {
    const running = { c: rowsOf('run-c'), d: rowsOf('run-d') };
    const report = await backfill(new DatabaseSync(file), options({ apply: true }));
    expect(report).toMatchObject({ apply: true, rowsRemoved: REMOVABLE, staleChunks: 0 });
    expect(rowsOf('run-a')).toHaveLength(4);
    expect(rowsOf('run-b')).toHaveLength(4);
    expect(rowsOf('run-e')).toHaveLength(4);
    expect(rowsOf('run-c')).toEqual(running.c);
    expect(rowsOf('run-d')).toEqual(running.d);
    const merged = JSON.parse(rowsOf('run-a')[1]?.event ?? '{}') as { text: string; pieces: unknown[] };
    expect(merged.text.startsWith('w0 w1 ')).toBe(true);
    expect(merged.pieces).toHaveLength(40);

    const before = hashOf();
    const again = await backfill(new DatabaseSync(file), options({ apply: true }));
    expect(again).toMatchObject({ rowsRemoved: 0, batches: 0 });
    expect(hashOf()).toBe(before);
  });

  it('B4: works in batches of at most batchRows rows, and leaves the database free between them', async () => {
    const sizes: number[] = [];
    const report = await backfill(
      new DatabaseSync(file),
      options({
        apply: true,
        batchRows: 30,
        pause: () => {
          // Another writer gets in at once (no wait at all): the batch's transaction is over.
          const other = new DatabaseSync(file, { timeout: 0 });
          other.prepare('insert into other values (?)').run(sizes.length);
          other.close();
          return Promise.resolve();
        },
        log: () => undefined,
        onBatch: (rows) => sizes.push(rows),
      }),
    );
    // At this size run-a's 40 deltas are two rows (a stretch is never bigger than a batch): one row fewer removed.
    expect(report.rowsRemoved).toBe(REMOVABLE - 1);
    expect(sizes.length).toBeGreaterThanOrEqual(3);
    for (const size of sizes) expect(size).toBeLessThanOrEqual(30);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(report.rowsRemoved);
    expect(report.batches).toBe(sizes.length);
  });

  it('B5: started again after the cursor it reported, it finishes the job', async () => {
    const first = await backfill(new DatabaseSync(file), options({ apply: true, stopAfterRuns: 1 }));
    expect(first.lastRunKey).toBe('run-a');
    expect(rowsOf('run-b')).toHaveLength(28);
    const rest = await backfill(new DatabaseSync(file), options({ apply: true, after: first.lastRunKey }));
    expect(first.rowsRemoved + rest.rowsRemoved).toBe(REMOVABLE);
    expect(rowsOf('run-b')).toHaveLength(4);
  });
});
