/**
 * The value-length limit is a security property, so a Node whose DatabaseSync has no `limits` (older 24.x) must
 * refuse the read with a clear message instead of running without the limit.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { sqliteRead, sqliteTables, sqliteTestHooks } from './sqlite.ts';

const file = path.join(mkdtempSync(path.join(tmpdir(), 'cc-sqlite-lim-')), 'x.db');
const made = new DatabaseSync(file);
made.exec('create table t (id integer primary key)');
made.close();

afterEach(() => {
  sqliteTestHooks.hideLimits = false;
});

describe('a SQLite read on a Node without the length limit', () => {
  it('is refused, naming the Node version needed', async () => {
    sqliteTestHooks.hideLimits = true;
    await expect(sqliteRead(file, 'select 1', { offset: 0, limit: 1 })).rejects.toThrow(/Node 24\.21/);
    await expect(sqliteTables(file)).rejects.toThrow(/cannot cap the size/);
  });

  it('runs normally where the limit exists', async () => {
    const answer = await sqliteRead(file, 'select 1 as n', { offset: 0, limit: 1 });
    expect(answer.rows).toEqual([[1]]);
  });
});
