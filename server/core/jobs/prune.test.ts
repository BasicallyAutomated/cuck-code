/**
 * Old rows go a window at a time (./prune.ts; 2026-12-01: 116,000 jobs rows and 75,000 outbox rows on the live
 * database, each delete one statement over the whole table). On a real SQLite file:
 *
 *  - jobs     done more than 7 days ago and failed more than 30 days ago go; pending ones, failed ones of 10 days
 *             and recent ones stay;
 *  - windows  no statement deletes more than its window, the event loop gets turns between windows, and the walk
 *             stops at the first recent row (the recent end of the table is never read);
 *  - outbox   rows delivered more than 7 days ago go; undelivered ones (however old) and recent ones stay; without
 *             the table (no app-link module) nothing happens.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CORE_MIGRATIONS } from '../app.ts';
import { createDb, type DbHandle } from '../db/port.ts';
import { pruneDeliveredLinkRows } from '../link/outbox.ts';
import { pruneFinishedJobs } from './prune.ts';

const DAY = 86_400_000;
const now = new Date();
const ago = (days: number) => new Date(now.getTime() - days * DAY).toISOString();

describe('pruning old rows a window at a time', () => {
  let dir: string;
  let handle: DbHandle;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'prune-test-'));
    handle = createDb({ url: join(dir, 'local.db') });
    await handle.migrate([CORE_MIGRATIONS]);
  });
  afterAll(async () => {
    await handle.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** `n` jobs inserted now (rowids in insertion order, as the queue makes them), created and finished `days` ago. */
  const jobs = async (n: number, type: string, status: string, days: number) => {
    await handle.db.transaction().execute(async (trx) => {
      for (let i = 0; i < n; i += 1) {
        await sql`insert into jobs (type, payload, status, run_at, created_at, finished_at)
          values (${type}, '{}', ${status}, ${ago(days)}, ${ago(days)},
            ${status === 'pending' ? null : ago(days)})`.execute(trx);
      }
    });
  };
  const count = async (table: string) =>
    (await sql<{ n: number }>`select count(*) as n from ${sql.table(table)}`.execute(handle.db)).rows[0]?.n ?? 0;
  /** Counts the event loop's turns while `work` runs. */
  const turnsDuring = async <T>(work: () => Promise<T>): Promise<{ result: T; turns: number }> => {
    let turns = 0;
    let running = true;
    const tick = () => {
      if (!running) return;
      turns += 1;
      setImmediate(tick);
    };
    setImmediate(tick);
    const result = await work();
    running = false;
    return { result, turns };
  };

  it('jobs: old finished rows go, the rest stay, a window at a time with turns between', async () => {
    await sql`delete from jobs`.execute(handle.db);
    await jobs(20, 'old.failed', 'failed', 40);
    await jobs(1_000, 'old.done', 'done', 10);
    await jobs(5, 'old.pending', 'pending', 10);
    await jobs(10, 'kept.failed', 'failed', 10);
    await jobs(300, 'recent.done', 'done', 1);
    const { result, turns } = await turnsDuring(() => pruneFinishedJobs(handle.db, now, 100));
    expect(result.deleted).toBe(1_020);
    // 1,035 old rows: 11 windows of 100; the 300 recent ones are never walked
    expect(result.windows).toBe(11);
    expect(turns).toBeGreaterThanOrEqual(result.windows - 1);
    const left = await sql<{ type: string; n: number }>`
      select type, count(*) as n from jobs group by type order by type`.execute(handle.db);
    expect(left.rows.map((row) => `${row.type}:${String(row.n)}`)).toEqual([
      'kept.failed:10',
      'old.pending:5',
      'recent.done:300',
    ]);
    // a second run deletes nothing and stops as soon as it meets a recent row
    const again = await pruneFinishedJobs(handle.db, now, 100);
    expect(again.deleted).toBe(0);
    expect(again.windows).toBe(1);
  });

  it('outbox: delivered rows of more than 7 days go; undelivered and recent ones stay', async () => {
    expect(await pruneDeliveredLinkRows(handle.db, now)).toEqual({ deleted: 0, windows: 0 }); // no table: nothing
    await sql`create table link_outbox (
      id uuid primary key, link_id text not null, kind text not null, occurred_at timestamptz not null,
      payload text not null, dedupe_key text not null, created_at timestamptz not null default (now()),
      attempts integer not null default 0, last_error text, claim_token text, claimed_until timestamptz,
      delivered_at timestamptz, unique (link_id, dedupe_key))`.execute(handle.db);
    let key = 0;
    const rows = async (n: number, days: number, delivered: boolean) => {
      await handle.db.transaction().execute(async (trx) => {
        for (let i = 0; i < n; i += 1) {
          key += 1;
          await sql`insert into link_outbox (id, link_id, kind, occurred_at, payload, dedupe_key, created_at, delivered_at)
            values (gen_random_uuid(), 'link', 'spend', ${ago(days)}, '{}', ${`k${String(key)}`}, ${ago(days)},
              ${delivered ? ago(days) : null})`.execute(trx);
        }
      });
    };
    await rows(300, 12, true);
    await rows(7, 12, false);
    await rows(50, 2, true);
    const result = await pruneDeliveredLinkRows(handle.db, now, 50);
    expect(result.deleted).toBe(300);
    expect(result.windows).toBeLessThanOrEqual(8);
    expect(await count('link_outbox')).toBe(57);
    const undelivered = await sql<{ n: number }>`
      select count(*) as n from link_outbox where delivered_at is null`.execute(handle.db);
    expect(Number(undelivered.rows[0]?.n)).toBe(7);
  });
});
