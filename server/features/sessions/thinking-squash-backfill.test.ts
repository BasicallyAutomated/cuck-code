/**
 * The backfill's command (./thinking-squash-backfill.ts) as the lead runs it, on a database file of its own:
 *
 *  C1  with no `--apply` it reports what it would remove and the file is byte for byte the same;
 *  C2  it refuses `--vacuum` without `--apply`, and a missing `--db`;
 *  C3  `--apply --vacuum full` squashes and gives the space back (the file has fewer pages); run again, nothing.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('./thinking-squash-backfill.ts', import.meta.url));
const DELTAS = 3_000;

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'cc-squash-command-'));
  file = path.join(dir, 'app.db');
  const db = new DatabaseSync(file);
  db.exec('pragma journal_mode = wal');
  db.exec(`create table agent_turns (id text primary key, status text not null);
    create table agent_turn_events (run_key text not null, session_id text not null, seq integer not null,
      user_id text not null, event text not null, created_at text not null, primary key (run_key, seq))`);
  db.prepare('insert into agent_turns values (?, ?)').run('turn-1', 'done');
  const insert = db.prepare('insert into agent_turn_events values (?, ?, ?, ?, ?, ?)');
  const events: unknown[] = [{ type: 'turn.started', turnId: 'turn-1', sessionId: 's' }];
  for (let index = 0; index < DELTAS; index += 1)
    events.push({ type: 'thinking.delta', turnId: 'run', text: `token${String(index)} `, at: 1000 + index });
  events.push({ type: 'turn.ended', turn: { id: 'turn-1', status: 'done' } });
  for (const [index, event] of events.entries())
    insert.run('run', 's', index + 1, 'u', JSON.stringify(event), '2026-12-09T00:00:00.000Z');
  db.exec('pragma wal_checkpoint(truncate)');
  db.close();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const run = (...args: string[]) => {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { code: result.status, out: result.stdout, err: result.stderr };
};
const hashOf = (): string => createHash('sha256').update(readFileSync(file)).digest('hex');
const report = (out: string) =>
  JSON.parse(out) as {
    rowsRemoved: number;
    pages: { before: { total: number } };
    afterVacuum?: { total: number; free: number };
  };

describe('the backfill command', () => {
  it('C1: a dry run says what it would remove and writes nothing', () => {
    const before = hashOf();
    const { code, out, err } = run('--db', file);
    expect(code, err).toBe(0);
    expect(report(out).rowsRemoved).toBe(DELTAS - 1);
    expect(err).toContain(`would remove ${String(DELTAS - 1)} rows`);
    expect(hashOf()).toBe(before);
  });

  it('C2: refuses --vacuum without --apply, and a missing --db', () => {
    const before = hashOf();
    const vacuum = run('--db', file, '--vacuum', 'full');
    expect(vacuum.code).toBe(1);
    expect(vacuum.err).toContain('needs --apply');
    expect(run().err).toContain('--db');
    expect(hashOf()).toBe(before);
  });

  it('C3: --apply --vacuum full squashes and gives the space back; run again, nothing', () => {
    const { code, out, err } = run('--db', file, '--apply', '--vacuum', 'full');
    expect(code, err).toBe(0);
    const applied = report(out);
    expect(applied.rowsRemoved).toBe(DELTAS - 1);
    expect(applied.afterVacuum?.free).toBe(0);
    expect(applied.afterVacuum?.total ?? Infinity).toBeLessThan(applied.pages.before.total / 2);
    const again = run('--db', file, '--apply');
    expect(report(again.out).rowsRemoved).toBe(0);
  });
});
