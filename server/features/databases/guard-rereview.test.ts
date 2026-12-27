/**
 * The read guard against the re-review's inputs (phase6/6l-security-review.md › Re-review, R1 and R2):
 *  R1. non-ASCII whitespace (NBSP, U+3000, U+FEFF…) is an identifier character to PostgreSQL, so ` $$` hid a denied
 *      call from the guard; for PostgreSQL only ASCII whitespace counts, and no non-ASCII character is accepted
 *      outside a quoted string or name. A `--` comment ends at \r too, as in PostgreSQL;
 *  R2. built-in and extension functions that run a SQL string (ts_stat, ts_rewrite, crosstab, pg_background…) and
 *      the whole-database XML dumps are refused.
 */
import { describe, expect, it } from 'vitest';
import { guardRead } from './guard.ts';

const refused = (sql: string): void => {
  expect(guardRead(sql, 'postgres').ok, JSON.stringify(sql)).toBe(false);
};
const passes = (sql: string): void => {
  expect(guardRead(sql, 'postgres').ok, JSON.stringify(sql)).toBe(true);
};

describe('the read guard against the re-review', () => {
  it('refuses calls hidden behind non-ASCII whitespace (R1)', () => {
    refused('SELECT 1 AS \u00a0$$, pg_terminate_backend(pid) AS \u00a0$$ FROM pg_stat_activity');
    refused("SELECT 1 AS \u3000$$, lo_export(16401, '/tmp/x') AS \u3000$$");
    refused('SELECT 1 AS \u2003$$, pg_sleep(14) AS \u2003$$');
    refused("SELECT 1 AS \ufeff$$, set_config('statement_timeout','0',false) AS \ufeff$$");
  });

  it('accepts non-ASCII only inside quoted strings and names (R1)', () => {
    refused('select 1 as é');
    refused('select 1 -- é\n');
    passes('select \'é ☃\', "é" from t');
    passes('select $$ é $$');
  });

  it('ends a -- comment at a carriage return, as PostgreSQL does', () => {
    refused('select 1 -- x\rSELECT pg_sleep(30)');
    refused('select 1 -- x\r, pg_terminate_backend(1)');
  });

  it('refuses functions that run a SQL string or dump the database (R2)', () => {
    for (const call of [
      "ts_stat('SELECT to_tsvector(pg_terminate_backend(pid)::text) FROM pg_stat_activity')",
      "ts_rewrite('a'::tsquery, 'SELECT pg_sleep(30)::text::tsquery, ''b''::tsquery')",
      "database_to_xml(true, true, '')",
      "database_to_xml_and_xmlschema(true, true, '')",
      "schema_to_xml('public', true, true, '')",
      "table_to_xml('users', true, true, '')",
      "pg_background_launch('DELETE FROM users')",
      'pg_stat_statements_reset()',
      "crosstab('select 1')",
      "connectby('t', 'id', 'parent', '1', 0)",
      "pgr_dijkstra('select 1', 1, 2)",
      "http_get('http://x')",
    ]) {
      refused(`select ${call}`);
    }
    refused("SELECT * FROM ts_stat('SELECT to_tsvector(''simple'', pg_read_file(''/etc/passwd''))')");
  });
});
