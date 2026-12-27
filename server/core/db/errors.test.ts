import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { isUniqueViolation } from './errors.ts';

/** The error `node:sqlite` really throws for `sql` (null when it does not throw). */
function thrown(sql: string): unknown {
  const db = new DatabaseSync(':memory:');
  db.exec('create table t (id integer primary key, a text, b text, unique (a, b))');
  db.exec("insert into t (id, a, b) values (1, 'x', 'y')");
  try {
    db.exec(sql);
    return null;
  } catch (error) {
    return error;
  } finally {
    db.close();
  }
}

describe('isUniqueViolation (SQLite only, L.13)', () => {
  it("recognises SQLite's unique and primary-key violations", () => {
    expect(isUniqueViolation(thrown("insert into t (id, a, b) values (2, 'x', 'y')"))).toBe(true);
    expect(isUniqueViolation(thrown("insert into t (id, a, b) values (1, 'p', 'q')"))).toBe(true);
  });

  it('matches a column list only when it is exactly the index named', () => {
    const error = thrown("insert into t (id, a, b) values (2, 'x', 'y')");
    expect(isUniqueViolation(error, ['t.a', 't.b'])).toBe(true);
    expect(isUniqueViolation(error, ['t.a'])).toBe(false);
    expect(isUniqueViolation(error, ['t.b', 't.a'])).toBe(false);
  });

  it("refuses everything else, Postgres's 23505 included", () => {
    expect(isUniqueViolation(thrown('insert into missing values (1)'))).toBe(false);
    expect(isUniqueViolation({ code: '23505', constraint: 'x' })).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation('UNIQUE constraint failed: t.a')).toBe(false);
  });
});
