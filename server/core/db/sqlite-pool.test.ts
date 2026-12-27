/**
 * One writer, several readers (2026-11-25: one action hung the whole engine). On a FILE database (readers cannot share
 * `:memory:`): reads never wait on a write in progress, writes queue behind it in order, a request's handle begins its
 * transaction at its first write, a long hold fails in strict mode, and a snapshot is consistent. The negative
 * control: the same "reads never wait" check on `:memory:` (one connection, the old behaviour) does wait.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HttpError } from '../errors.ts';
import type { GuardKind } from './connection-guard.ts';
import type { CoreTables } from './database.ts';
import { openSqlite, requestScope, type SqliteHandle } from './sqlite.ts';
import { transaction } from './tenancy.ts';

const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const count = async (db: Kysely<CoreTables>) =>
  (await sql<{ n: number }>`select count(*) as n from t`.execute(db)).rows[0]?.n ?? -1;
const insert = (db: Kysely<CoreTables>, n: number) => sql`insert into t (n) values (${n})`.execute(db);

/** Resolves within `ms`, or says it did not (a hang is an assertion, never a stuck test). */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | 'waited'> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'waited'>((resolve) => {
    timer = setTimeout(() => {
      resolve('waited');
    }, ms);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

describe('the SQLite pool: one writer, several readers', () => {
  let dir: string;
  let handle: SqliteHandle;
  let reported: GuardKind[];
  let release: () => void;
  let gate: Promise<void>;

  const open = async (file: string, warnMs?: number) => {
    handle = openSqlite(file, warnMs === undefined ? {} : { warnMs, strict: true });
    reported = [];
    handle.guard.report = (_error, kind) => reported.push(kind);
    await sql`create table t (n integer)`.execute(handle.db);
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'sqlite-pool-'));
    gate = new Promise<void>((resolve) => (release = resolve));
  });
  afterEach(async () => {
    release();
    await handle.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('a read never waits on a write transaction in progress, and sees what was committed', async () => {
    await open(join(dir, 'a.db'));
    const db = handle.db;
    await insert(db, 1);
    const holder = db.transaction().execute(async (trx) => {
      await insert(trx, 2);
      await gate;
    });
    await tick();
    expect(await within(count(db), 200)).toBe(1);
    release();
    await holder;
    expect(await count(db)).toBe(2);
  });

  it('the negative control: on :memory: (one connection) the same read waits for the transaction', async () => {
    await open(':memory:');
    const db = handle.db;
    const holder = db.transaction().execute(async (trx) => {
      await insert(trx, 2);
      await gate;
    });
    await tick();
    expect(await within(count(db), 200)).toBe('waited');
    release();
    await holder;
  });

  it('writes queue behind the transaction, first come first served', async () => {
    await open(join(dir, 'b.db'));
    const db = handle.db;
    const order: string[] = [];
    const holder = db.transaction().execute(async (trx) => {
      await insert(trx, 1);
      order.push('held');
      await gate;
      order.push('commit');
    });
    await tick();
    const first = insert(db, 2).then(() => order.push('first'));
    const second = db
      .transaction()
      .execute((trx) => insert(trx, 3))
      .then(() => order.push('second'));
    await tick();
    expect(order).toEqual(['held']);
    release();
    await Promise.all([holder, first, second]);
    expect(order).toEqual(['held', 'commit', 'first', 'second']);
  });

  it('a root write on the chain holding the writer is refused at once; a root read there is answered and reported', async () => {
    await open(join(dir, 'c.db'));
    const db = handle.db;
    const outcome = await transaction(db, async (trx) => {
      await insert(trx, 1);
      expect(await count(db)).toBe(0);
      return insert(db, 2).then(
        () => 'answered',
        (error: unknown) => error,
      );
    });
    expect(outcome).toBeInstanceOf(HttpError);
    expect((outcome as HttpError).message).toMatch(/would wait on its own transaction/);
    expect(reported).toEqual(['stale-read', 'self-wait']);
    expect(await count(db)).toBe(1);
  });

  it("a request's handle holds nothing until its first write, then commits at its end (or rolls back on a throw)", async () => {
    await open(join(dir, 'd.db'));
    const db = handle.db;
    let wrote!: () => void;
    const written = new Promise<void>((resolve) => (wrote = resolve));
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const done = requestScope(db, async (trx) => {
      expect(await count(trx)).toBe(0);
      await gate;
      // Meanwhile another chain wrote and committed: the writer was free.
      expect(await count(trx)).toBe(1);
      await insert(trx, 2);
      wrote();
      await finished;
      return 'ok';
    });
    await tick();
    expect(await within(insert(db, 1), 200)).not.toBe('waited');
    release();
    await written;
    // Now the request holds the writer until it ends: another chain's write waits.
    const other = insert(db, 9);
    expect(await within(other, 100)).toBe('waited');
    finish();
    expect(await done).toBe('ok');
    await other;
    expect(await count(db)).toBe(3);
    const failed = await requestScope(db, async (trx) => {
      await insert(trx, 4);
      throw new Error('boom');
    }).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(Error);
    expect(await count(db)).toBe(3);
    expect(reported).toEqual([]);
  });

  it("transaction(ctx.db, …) begins the request's write transaction there (its reads are then inside it)", async () => {
    await open(join(dir, 'e.db'));
    const db = handle.db;
    const done = requestScope(db, async (trx: Kysely<CoreTables>) => {
      await transaction(trx, async (inner: Kysely<CoreTables>) => {
        expect(await count(inner)).toBe(0);
        await gate;
      });
    });
    await tick();
    expect(await within(insert(db, 1), 100)).toBe('waited');
    release();
    await done;
    await tick();
    expect(await count(db)).toBe(1);
  });

  it('strict mode: a write transaction held past the limit is rolled back and its commit throws', async () => {
    await open(join(dir, 'f.db'), 50);
    const db = handle.db;
    const outcome = await db
      .transaction()
      .execute(async (trx) => {
        await insert(trx, 1);
        await tick(120);
      })
      .catch((error: unknown) => error);
    expect(outcome).toBeInstanceOf(HttpError);
    expect((outcome as HttpError).message).toMatch(/a write transaction was held \d+ ms/);
    expect((outcome as HttpError).stack).toMatch(/it began at/);
    expect(reported).toEqual(['long-hold']);
    expect(await count(db)).toBe(0);
    // A short one still commits.
    await db.transaction().execute((trx) => insert(trx, 2));
    expect(await count(db)).toBe(1);
  });

  it('a snapshot sees one moment while writes commit, and a write in it fails loudly (read-only)', async () => {
    await open(join(dir, 'g.db'));
    const db = handle.db;
    await insert(db, 1);
    const seen = await handle.read(async (snapshot) => {
      const before = await count(snapshot);
      await insert(db, 2);
      const after = await count(snapshot);
      const write = await insert(snapshot, 3).then(
        () => 'wrote',
        (error: unknown) => (error as Error).message,
      );
      return { before, after, write };
    });
    expect(seen.before).toBe(1);
    expect(seen.after).toBe(1);
    expect(seen.write).toMatch(/readonly|read-only/i);
    expect(await count(db)).toBe(2);
  });

  it('a backup under WAL is consistent: every committed row (the WAL’s too), nothing of an open transaction', async () => {
    await open(join(dir, 'i.db'));
    const db = handle.db;
    for (let n = 0; n < 50; n += 1) await insert(db, n);
    // Committed rows that live only in the WAL so far (no checkpoint ran), then a transaction left open meanwhile.
    const holder = db.transaction().execute(async (trx) => {
      await insert(trx, 999);
      await gate;
    });
    await tick();
    const copy = join(dir, 'copy.db');
    const started = Date.now();
    const pages = await within(handle.backup(copy), 5_000);
    expect(pages).not.toBe('waited');
    expect(Date.now() - started).toBeLessThan(5_000);
    release();
    await holder;
    const restored = openSqlite(copy);
    try {
      expect(await count(restored.db)).toBe(50);
      expect(await count(db)).toBe(51);
    } finally {
      await restored.close();
    }
  });

  it('a wait for the writer past the timeout fails instead of hanging', async () => {
    handle = openSqlite(join(dir, 'h.db'), { acquireTimeoutMs: 100 });
    reported = [];
    handle.guard.report = (_error, kind) => reported.push(kind);
    const db = handle.db;
    await sql`create table t (n integer)`.execute(db);
    const holder = db.transaction().execute(() => gate);
    await tick(10);
    const waited = await insert(db, 1).catch((error: unknown) => error);
    expect(waited).toBeInstanceOf(HttpError);
    expect(reported).toEqual(['timeout']);
    release();
    await holder;
    await insert(db, 2);
    expect(await count(db)).toBe(1);
  });
});
