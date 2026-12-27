/**
 * The least-privilege wall and the password file, against the re-review (phase6/6l-security-review.md › Re-review):
 *  R2. a PostgreSQL connection whose role can do more than read (superuser, REPLICATION, BYPASSRLS, pg_signal_backend,
 *      the server-file and server-program roles…) is refused when it is linked and before every read and write, with
 *      the SQL that makes a SELECT-only role; the deny-list is a second line;
 *  R3. the one-row check of an approved write depends on the count (a constant `1 / 0` is folded at planning);
 *  R5. a password shorter than 8 characters is refused at link time, and a password folder a killed run left behind
 *      is removed by the next run.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LinkedDatabase, LinkedDatabaseList } from '../../../src/api/contract/index.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { HttpError } from '../../core/errors.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { postgresWriteScript } from './changes.ts';
import { PSQL_COMMAND, PSQL_PATHS, readScript, ROLE_CHECK_SQL, stdinOf } from './postgres.ts';
import { psqlSeams, type PsqlPort } from './reads.ts';

const REFUSED_ROLE = {
  exitCode: 3,
  output: 'psql:<stdin>:5: ERROR:  invalid input syntax for type integer: "app cc_role_refused"\n',
  error: null,
};

describe('the role a PostgreSQL database is linked with', () => {
  it('checks the role before every read and write, with a check the planner cannot fold (R2, R3)', () => {
    const read = readScript('select 1', { offset: 0, limit: 1 });
    expect(read.indexOf(ROLE_CHECK_SQL)).toBeGreaterThan(-1);
    expect(read.indexOf(ROLE_CHECK_SQL)).toBeLessThan(read.indexOf('BEGIN READ ONLY'));
    expect(ROLE_CHECK_SQL).toMatch(/rolsuper OR r\.rolreplication OR r\.rolbypassrls/);
    expect(ROLE_CHECK_SQL).toMatch(
      /'pg_signal_backend', 'pg_read_server_files', 'pg_write_server_files', 'pg_execute_server_program'/,
    );
    // The failing arm depends on the row (the role's name), never a constant.
    expect(ROLE_CHECK_SQL).toContain("(r.rolname || ' cc_role_refused')::int");
    const write = postgresWriteScript('UPDATE ONLY "t" SET "a" = 1 WHERE "id" = 1');
    expect(write.indexOf(ROLE_CHECK_SQL)).toBeLessThan(write.indexOf('BEGIN;'));
    expect(write).toContain('SELECT 1 / (CASE WHEN count(*) = 1 THEN 1 ELSE 0 END) AS changed FROM cc_change');
    expect(write).not.toContain('ELSE 1 / 0');
  });

  it('removes a password folder a killed run left behind, and keeps a fresh one (R5)', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'cc-psql-stale-'));
    const stale = path.join(root, 'cc-pg.stale123');
    const fresh = path.join(root, 'cc-pg.fresh123');
    for (const dir of [stale, fresh]) {
      mkdirSync(dir);
      writeFileSync(path.join(dir, 'pgpass'), '*:*:*:*:old');
    }
    const old = new Date(Date.now() - 10 * 60_000);
    utimesSync(stale, old, old);
    const fake = path.join(root, 'psql');
    writeFileSync(fake, '#!/bin/sh\ncat > /dev/null\n');
    chmodSync(fake, 0o755);
    const run = spawnSync('sh', ['-c', PSQL_COMMAND.replace(PSQL_PATHS[0], fake)], {
      input: stdinOf({ PGHOST: 'h', PGPASSWORD: 'long-enough-pw' }, 'select 1;\n'),
      env: { PATH: '/usr/bin:/bin', TMPDIR: root },
    });
    expect(run.status, run.stderr.toString()).toBe(0);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });

  describe('through the engine', () => {
    let t: TestServer;
    let reply: { exitCode: number | null; output: string; error: string | null } = {
      exitCode: 0,
      output: '',
      error: null,
    };
    let offline = false;
    const calls: Parameters<PsqlPort['run']>[0][] = [];
    const credential = (name: string, password: string) =>
      t.request('POST', '/v1/credentials', {
        body: {
          name,
          type: 'secret',
          fields: { value: `postgresql://app:${password}@db.internal/app` },
          rules: { projectIds: null, tools: ['exec'], hosts: [], trusted: false, fillAnywhere: false },
        },
      });
    const link = (name: string, credentialName: string) =>
      t.request('POST', '/v1/databases', {
        body: { name, engine: 'postgres', machineId: 'db-box', machineFolder: '/srv', credentialName },
      });
    const names = async () =>
      (await t.request('GET', '/v1/databases')).json<LinkedDatabaseList>().databases.map((each) => each.name);

    beforeAll(async () => {
      t = await testServer();
      await sql`insert into machines (id, owner_id, name, os, arch, tool_host_version, protocol, fingerprint)
        values ('db-box', ${LOCAL_USER_ID}, 'DB box', 'linux', 'x64', '1', '1', 'fp')`.execute(t.handle.db);
      psqlSeams.port = {
        run: (input) => {
          calls.push(input);
          if (offline) return Promise.reject(new HttpError('unavailable', 'The machine is not connected.'));
          return Promise.resolve(reply);
        },
      };
      await credential('SHORT_PG', 'abc12');
      await credential('ADMIN_PG', 'superuser-password');
      await credential('READER_PG', 'reader-password');
    });
    afterAll(async () => {
      psqlSeams.port = null;
      await t.close();
    });

    it('refuses to link a connection whose password is shorter than 8 characters (R5)', async () => {
      const answer = await link('Short', 'SHORT_PG');
      expect(answer.statusCode).toBe(400);
      expect(answer.body).toMatch(/shorter than 8 characters/);
      expect(await names()).not.toContain('Short');
    });

    it('refuses to link a role that can do more than read, saying how to make a SELECT-only one (R2)', async () => {
      reply = REFUSED_ROLE;
      const answer = await link('Admin', 'ADMIN_PG');
      expect(answer.statusCode).toBe(400);
      expect(answer.body).toMatch(/CREATE ROLE cuck_reader LOGIN/);
      expect(answer.body).toMatch(/GRANT SELECT ON ALL TABLES/);
      expect(await names()).not.toContain('Admin');
    });

    it('links a reader, links an offline machine’s database, and checks the role again before a read', async () => {
      reply = { exitCode: 0, output: '?column?\n1\n', error: null };
      expect((await link('Reader', 'READER_PG')).statusCode).toBe(200);
      offline = true;
      const later = await link('Offline', 'READER_PG');
      expect(later.statusCode, later.body).toBe(200);
      offline = false;
      // Its role gained superuser since: the next read is refused.
      reply = REFUSED_ROLE;
      const read = await t.request('POST', `/v1/databases/${later.json<LinkedDatabase>().id}/query`, {
        body: { sql: 'select 1' },
      });
      expect(read.statusCode).toBe(400);
      expect(read.body).toMatch(/SELECT-only|may only SELECT/);
      expect(calls.at(-1)?.stdin).toContain('cc_role_refused');
    });
  });
});
