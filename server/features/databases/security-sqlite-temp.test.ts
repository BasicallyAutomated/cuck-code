/**
 * A SQLite read against the re-review's R4: a sort that spilled to temporary files could fill the host's disk for
 * 15 seconds (the address-space cap does not count files). Temporary storage is now memory, inside the cap.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { sqliteRead } from './sqlite.ts';

const file = path.join(mkdtempSync(path.join(tmpdir(), 'cc-sqlite-temp-')), 'x.db');
const made = new DatabaseSync(file);
made.exec('create table t (id integer primary key)');
made.close();

describe('a SQLite read’s temporary storage', () => {
  it('keeps temporary tables and sorts in memory (temp_store = MEMORY), never on disk', async () => {
    expect((await sqliteRead(file, 'PRAGMA temp_store', { offset: 0, limit: 1 })).rows).toEqual([[2]]);
  });
});
