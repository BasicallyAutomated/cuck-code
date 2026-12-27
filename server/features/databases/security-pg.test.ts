/**
 * The PostgreSQL path against the security review (phase6/6l-security-review.md):
 *  5. the password never in psql's environment: a password file 0600 in a fresh 0700 folder, gone when psql ends;
 *     psql from an absolute path, never PATH (the real script, run by sh with a stand-in psql);
 *  7. an approved write changes ONLY the named table and rolls back unless exactly one row changed;
 *  8. answers scrubbed after decoding (a secret with a `"` in the data), and short passwords scrubbed too;
 * 10. control and bidi characters in a card's values shown escaped.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseChangeProposal, DatabaseRows, LinkedDatabase } from '../../../src/api/contract/index.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { buildChange, postgresWriteScript } from './changes.ts';
import { PSQL_COMMAND, PSQL_PATHS, stdinOf } from './postgres.ts';
import { psqlSeams, type PsqlPort } from './reads.ts';

describe('the PostgreSQL connection’s secrets and writes', () => {
  it('hands psql a 0600 password file in a 0700 folder, never PGPASSWORD, and removes it after', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'cc-psql-'));
    const report = path.join(root, 'report.txt');
    const fake = path.join(root, 'psql');
    writeFileSync(
      fake,
      [
        '#!/bin/sh',
        `{ env | grep -c '^PGPASSWORD=' ; echo "file=$PGPASSFILE"; stat -c '%a' "$PGPASSFILE" "$(dirname "$PGPASSFILE")";`,
        `  cat "$PGPASSFILE"; echo "host=$PGHOST"; echo '--stdin--'; cat; } > ${JSON.stringify(report)}`,
      ].join('\n'),
    );
    chmodSync(fake, 0o755);
    // The real script, with psql's first absolute path pointed at the stand-in (the rest is unchanged).
    const command = PSQL_COMMAND.replace(PSQL_PATHS[0], fake);
    expect(command).not.toMatch(/(^|[;\s])psql\s/);
    const run = spawnSync('sh', ['-c', command], {
      input: stdinOf({ PGHOST: 'db.internal', PGPASSWORD: 'p:a\\ss' }, 'select 1;\n'),
      env: { PATH: '/usr/bin:/bin', PGPASSWORD: 'from-outside' },
    });
    expect(run.status, run.stderr.toString()).toBe(0);
    const lines = readFileSync(report, 'utf8').split('\n');
    expect(lines[0]).toBe('0');
    const file = (lines[1] ?? '').slice('file='.length);
    expect(lines.slice(2, 5)).toEqual(['600', '700', '*:*:*:*:p\\:a\\\\ss']);
    expect(lines).toContain('host=db.internal');
    expect(lines.slice(lines.indexOf('--stdin--') + 1).join('\n')).toBe('select 1;\n');
    expect(existsSync(file)).toBe(false);
  });

  it('writes ONLY the named table, and rolls back unless exactly one row changed', () => {
    const table = {
      schema: 'public',
      name: 'users',
      columns: [
        { name: 'id', primaryKey: true },
        { name: 'a', primaryKey: false },
      ],
    };
    const update = buildChange('postgres', table, { operation: 'update', key: { id: 1 }, values: { a: 2 } });
    expect(update.sql).toBe('UPDATE ONLY "public"."users" SET "a" = 2 WHERE "id" = 1');
    expect(update.before).toBe('SELECT * FROM ONLY "public"."users" WHERE "id" = 1');
    expect(buildChange('postgres', table, { operation: 'delete', key: { id: 1 } }).sql).toBe(
      'DELETE FROM ONLY "public"."users" WHERE "id" = 1',
    );
    expect(postgresWriteScript(update.sql)).toMatch(
      /BEGIN;\nWITH cc_change AS \(\nUPDATE ONLY .* RETURNING 1\n\) SELECT 1 \/ \(CASE WHEN count\(\*\) = 1 THEN 1 ELSE 0 END\) AS changed FROM cc_change\n;\nCOMMIT;/,
    );
  });

  describe('through the engine', () => {
    let t: TestServer;
    let pg: LinkedDatabase;
    let reply = { exitCode: 0 as number | null, output: '', error: null as string | null };
    const calls: Parameters<PsqlPort['run']>[0][] = [];

    beforeAll(async () => {
      t = await testServer();
      await sql`insert into machines (id, owner_id, name, os, arch, tool_host_version, protocol, fingerprint)
        values ('db-box', ${LOCAL_USER_ID}, 'DB box', 'linux', 'x64', '1', '1', 'fp')`.execute(t.handle.db);
      // Linked with a long password (a short one is refused at link time, re-review R5), then changed to a short one.
      const credential = await t.request('POST', '/v1/credentials', {
        body: {
          name: 'SHORT_PG',
          type: 'secret',
          fields: { value: 'postgresql://shop:long-enough-pw@db.internal/shop' },
          rules: { projectIds: null, tools: ['exec'], hosts: [], trusted: false, fillAnywhere: false },
        },
      });
      pg = (
        await t.request('POST', '/v1/databases', {
          body: {
            name: 'PG',
            engine: 'postgres',
            machineId: 'db-box',
            machineFolder: '/srv',
            credentialName: 'SHORT_PG',
          },
        })
      ).json<LinkedDatabase>();
      await t.request('PUT', `/v1/credentials/${credential.json<{ id: string }>().id}/value`, {
        body: { fields: { value: 'postgresql://shop:q"7@db.internal/shop' } },
      });
      psqlSeams.port = {
        run: (input) => {
          calls.push(input);
          return Promise.resolve(reply);
        },
      };
    });
    afterAll(async () => {
      psqlSeams.port = null;
      await t.close();
    });

    it('scrubs a short password, and a secret whose quotes psql doubled, after decoding', async () => {
      reply = { exitCode: 0, output: 'value,"q""7"\n"q""7",x q"7 y\n', error: null };
      const answer = await t.request('POST', `/v1/databases/${pg.id}/query`, { body: { sql: 'select 1' } });
      expect(answer.statusCode, answer.body).toBe(200);
      const rows = answer.json<DatabaseRows>();
      expect(JSON.stringify(rows)).not.toContain('q\\"7');
      expect(rows.rows[0]?.[0]).toBe('[secret:SHORT_PG]');
    });

    it('shows control and bidi characters in a card’s statement and values escaped', async () => {
      reply = {
        exitCode: 0,
        output:
          'table_schema,table_name,table_type,column_name,data_type,is_nullable,pk\npublic,notes,BASE TABLE,id,integer,NO,t\npublic,notes,BASE TABLE,body,text,YES,f\n',
        error: null,
      };
      const filed = await t.request('POST', `/v1/databases/${pg.id}/changes`, {
        body: { table: 'notes', operation: 'insert', values: { body: "ok'\n; DROP\u202etxt" } },
      });
      expect(filed.statusCode, filed.body).toBe(200);
      const preview = filed.json<DatabaseChangeProposal>().preview;
      expect(preview.statement).toBe(`INSERT INTO "public"."notes" ("body") VALUES ('ok''\\u{a}; DROP\\u{202e}txt')`);
      expect(preview.values).toEqual({ body: "ok'\\u{a}; DROP\\u{202e}txt" });
    });
  });
});
