import { sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpError } from '../errors.ts';
import { holdsConnection } from './connection-guard.ts';
import { openSqlite, type SqliteHandle } from './sqlite.ts';
import { transaction } from './tenancy.ts';

const one = (db: SqliteHandle['db']) => sql<{ n: number }>`select 1 as n`.execute(db);

describe('the single connection guard (2026-11-25 publish_build freeze)', () => {
  let handle: SqliteHandle | undefined;
  afterEach(async () => {
    await handle?.close();
    handle = undefined;
  });

  it('refuses AT ONCE a root-handle query inside a transaction on the same chain, and reports it', async () => {
    handle = openSqlite(':memory:');
    const reported: string[] = [];
    handle.guard.report = (_error, kind) => reported.push(kind);
    const db = handle.db;
    const started = Date.now();
    const outcome = await transaction(db, async (trx) => {
      await one(trx);
      expect(holdsConnection()).toBe(true);
      return one(db).then(
        () => 'answered',
        (error: unknown) => error,
      );
    });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(outcome).toBeInstanceOf(HttpError);
    expect((outcome as HttpError).code).toBe('server');
    expect((outcome as HttpError).message).toMatch(/^internal: this query would wait on its own transaction/);
    expect(reported).toEqual(['self-wait']);
    // The connection is free again: the engine keeps answering.
    expect((await one(db)).rows).toEqual([{ n: 1 }]);
  });

  it('refuses a nested transaction on the root handle the same way', async () => {
    handle = openSqlite(':memory:');
    const db = handle.db;
    const nested = await db
      .transaction()
      .execute(() => db.transaction().execute(() => Promise.resolve('inner')))
      .catch((error: unknown) => error);
    expect(nested).toBeInstanceOf(HttpError);
  });

  it('lets other chains wait their turn (parallel requests queue, in order)', async () => {
    handle = openSqlite(':memory:');
    const db = handle.db;
    await sql`create table t (n integer)`.execute(db);
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const holder = db.transaction().execute(async (trx) => {
      await sql`insert into t (n) values (1)`.execute(trx);
      order.push('held');
      await gate;
      order.push('commit');
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const other = one(db).then(() => order.push('other'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order).toEqual(['held']);
    release();
    await Promise.all([holder, other]);
    expect(order).toEqual(['held', 'commit', 'other']);
  });

  it('a chain that started inside a transaction may use the root handle once that transaction ended', async () => {
    handle = openSqlite(':memory:');
    const db = handle.db;
    let later: Promise<unknown> = Promise.resolve();
    await transaction(db, (trx) => {
      later = new Promise((resolve) => setTimeout(resolve, 20)).then(() => one(db));
      return one(trx);
    });
    await expect(later).resolves.toMatchObject({ rows: [{ n: 1 }] });
  });

  it('fails a pathological wait after the acquire timeout instead of waiting forever', async () => {
    handle = openSqlite(':memory:', { acquireTimeoutMs: 100 });
    const reported: string[] = [];
    handle.guard.report = (_error, kind) => reported.push(kind);
    const db = handle.db;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const holder = db.transaction().execute(() => gate);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const started = Date.now();
    const waited = await one(db).catch((error: unknown) => error);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(waited).toBeInstanceOf(HttpError);
    expect((waited as HttpError).message).toMatch(/waited 0\.1 s for the database connection/);
    expect(reported).toEqual(['timeout']);
    release();
    await holder;
    // The timed-out waiter left the queue: the next query gets the connection.
    expect((await one(db)).rows).toEqual([{ n: 1 }]);
  });
});
