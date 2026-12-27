/**
 * A SQLite read against the security review's finding 4: one query could make the host allocate gigabytes of native
 * memory (printf with a huge width), and any number of reads ran at once. Now a value is capped (SQLite's length
 * limit), the child's address space is capped, and at most SQLITE_AT_ONCE reads run together.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { SQLITE_AT_ONCE, sqliteLoad, sqliteRead } from './sqlite.ts';

const file = path.join(mkdtempSync(path.join(tmpdir(), 'cc-sqlite-sec-')), 'x.db');
const made = new DatabaseSync(file);
made.exec('create table t (id integer primary key)');
made.close();

describe('a SQLite read’s memory and concurrency', () => {
  it('refuses a value past the length limit instead of allocating it', async () => {
    await expect(sqliteRead(file, 'select length(zeroblob(50000000)) as n', { offset: 0, limit: 1 })).rejects.toThrow(
      /too big/i,
    );
    // printf's bomb: SQLite 3.53 answers NULL past the limit, newer ones refuse it; never a 50 MB value either way.
    const bomb = await sqliteRead(file, "select length(printf('%.*c', 50000000, 'x')) as n", {
      offset: 0,
      limit: 1,
    }).catch((error: unknown) => {
      if (error instanceof Error && /too big/i.test(error.message)) return null;
      throw error;
    });
    if (bomb !== null) expect(bomb.rows).toEqual([[null]]);
    const small = await sqliteRead(file, "select length(printf('%.*c', 1000, 'x')) as n", { offset: 0, limit: 1 });
    expect(small.rows).toEqual([[1000]]);
  });

  it('runs at most SQLITE_AT_ONCE reads together; the others wait their turn', async () => {
    sqliteLoad.peak = 0;
    const slow =
      'with recursive c(x) as (select 1 union all select x + 1 from c where x < 300000) select count(*) from c';
    const answers = await Promise.all(
      Array.from({ length: SQLITE_AT_ONCE + 3 }, () => sqliteRead(file, slow, { offset: 0, limit: 1 })),
    );
    expect(answers.every((each) => each.rows[0]?.[0] === 300000)).toBe(true);
    expect(sqliteLoad.peak).toBe(SQLITE_AT_ONCE);
  });
});
