/**
 * The read guard against the security review's exploit inputs (phase6/6l-security-review.md, findings 1, 3 and 10):
 * a dollar tag with a digit or a non-ASCII identifier that made the guard and psql disagree on where a literal
 * starts (so a `;` hid a COMMIT and a write), Unicode-escape names that hid a denied function, the functions the
 * deny-list missed, and SQLite PRAGMA setters written as `PRAGMA x(value)`.
 */
import { describe, expect, it } from 'vitest';
import { guardRead } from './guard.ts';

const refused = (sql: string, engine: 'sqlite' | 'postgres' = 'postgres'): void => {
  expect(guardRead(sql, engine).ok, sql).toBe(false);
};
const passes = (sql: string, engine: 'sqlite' | 'postgres' = 'postgres'): void => {
  expect(guardRead(sql, engine).ok, sql).toBe(true);
};

describe('the read guard against the review’s exploits', () => {
  it('refuses the PostgreSQL bypasses that hid a second statement', () => {
    refused(
      "EXPLAIN SELECT $a1$'$a1$; COMMIT; SET default_transaction_read_only = off; DROP TABLE users; SELECT $a1$'$a1$",
    );
    refused(
      'EXPLAIN SELECT 1 AS é$$; COMMIT; SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE; DELETE FROM users; SELECT 1 AS é$$',
    );
    refused(
      "SELECT $a1$'$a1$) x; COMMIT; SET default_transaction_read_only = off; DROP TABLE users; SELECT * FROM (SELECT $a1$'$a1$",
    );
    // Any `;` but a trailing one is refused for PostgreSQL, quoted or not.
    refused("select 'a;b'");
    refused('select $$;$$');
    passes('select 1;  ');
  });

  it('reads dollar tags and identifiers as PostgreSQL does', () => {
    passes("select $a1$ it's fine $a1$");
    // Quoted: outside quotes a non-ASCII character is refused for PostgreSQL (re-review R1).
    passes('select 1 as "é$x"');
    refused("select $é1$ ' $é1$ , 'unclosed");
  });

  it('refuses Unicode-escape names and strings', () => {
    refused('SELECT U&"pg!005fterminate!005fbackend" UESCAPE \'!\'(pid) FROM pg_stat_activity');
    refused("SELECT U&\"pg!005fread!005ffile\" UESCAPE '!'('/etc/passwd')");
    refused("select u&'d!0061t!+000061' uescape '!'");
  });

  it('refuses the functions the deny-list missed', () => {
    for (const call of [
      "pg_drop_replication_slot('s')",
      "pg_create_physical_replication_slot('s')",
      "pg_logical_slot_get_changes('s', null, null)",
      "pg_replication_slot_advance('s', '0/0')",
      "dblink_connect_u('c', 'dbname=x')",
      "dblink_open('c', 'cur', 'select 1')",
      "pg_file_rename('a', 'b')",
      "pg_file_unlink('a')",
      'pg_stat_reset()',
      'pg_stat_reset_shared(null)',
      'pg_advisory_lock_shared(1)',
      'pg_advisory_xact_lock_shared(1)',
      'pg_try_advisory_lock_shared(1)',
      'pg_ls_logdir()',
      'pg_ls_waldir()',
      'pg_ls_tmpdir()',
      "pg_replication_origin_create('o')",
    ]) {
      refused(`select ${call}`);
    }
  });

  it('allows only read PRAGMAs on SQLite, never a setter in either form', () => {
    refused('PRAGMA query_only(0)', 'sqlite');
    refused('PRAGMA writable_schema(1)', 'sqlite');
    refused('PRAGMA journal_mode(DELETE)', 'sqlite');
    passes('PRAGMA table_info(users)', 'sqlite');
    passes('PRAGMA main.index_list("users")', 'sqlite');
    passes('PRAGMA table_list', 'sqlite');
  });
});
