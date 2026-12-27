/**
 * Read-only browsing (./reads.ts) on the real engine: a SQLite file's tables, pages and queries; the guard's refusal;
 * the read-only open as the second wall (a write that skips the guard still fails) and the timeout that stops a
 * runaway read; a PostgreSQL read through a planted machine port: the password only on stdin, never on the command
 * line, the script read-only and rolled back, and every answer and error scrubbed of the connection's secrets.
 */
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseRows, DatabaseTableList, LinkedDatabase } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { forwardedPerson } from '../../core/http/client-ip.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson } from '../../test/people.ts';
import { psqlSeams, type PsqlPort } from './reads.ts';
import { sqliteRead } from './sqlite.ts';

const PASSWORD = 'hunter2-very-secret';

describe('read-only browsing of a linked database', () => {
  let t: TestServer;
  let root: string;
  let file: string;
  let lite: LinkedDatabase;
  let pg: LinkedDatabase;
  const calls: Parameters<PsqlPort['run']>[0][] = [];
  let reply: { exitCode: number | null; output: string; error: string | null } = {
    exitCode: 0,
    output: '',
    error: null,
  };
  const call = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
    t.request(method, url, { headers, ...(body === undefined ? {} : { body }) });

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-databases-reads-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    file = path.join(root, 'shop.db');
    const made = new DatabaseSync(file);
    made.exec(`create table users (id integer primary key, email text not null, note text);
      create view emails as select email from users;`);
    const insert = made.prepare('insert into users (email, note) values (?, ?)');
    for (let i = 1; i <= 5; i += 1) insert.run(`u${String(i)}@example.com`, i === 2 ? null : `n${String(i)}`);
    made.close();
    lite = (await call('POST', '/v1/databases', { name: 'Shop file', engine: 'sqlite', filePath: file })).json();
    await sql`insert into machines (id, owner_id, name, os, arch, tool_host_version, protocol, fingerprint)
      values ('db-box', ${LOCAL_USER_ID}, 'DB box', 'linux', 'x64', '1', '1', 'fp')`.execute(t.handle.db);
    await call('POST', '/v1/credentials', {
      name: 'SHOP_PG',
      type: 'secret',
      fields: { value: `postgresql://shop:${PASSWORD}@db.internal:5433/shop?sslmode=require` },
      rules: { projectIds: null, tools: ['exec'], hosts: [], trusted: false, fillAnywhere: false },
    });
    pg = (
      await call('POST', '/v1/databases', {
        name: 'Shop',
        engine: 'postgres',
        machineId: 'db-box',
        machineFolder: '/srv/work',
        credentialName: 'SHOP_PG',
      })
    ).json();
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

  it('lists a SQLite file’s tables and views with their columns', async () => {
    const answer = await call('GET', `/v1/databases/${lite.id}/tables`);
    expect(answer.statusCode, answer.body).toBe(200);
    const { tables } = answer.json<DatabaseTableList>();
    expect(tables.map((each) => [each.name, each.kind])).toEqual([
      ['emails', 'view'],
      ['users', 'table'],
    ]);
    expect(tables[1]?.columns).toEqual([
      { name: 'id', type: 'INTEGER', nullable: false, primaryKey: true },
      { name: 'email', type: 'TEXT', nullable: false, primaryKey: false },
      { name: 'note', type: 'TEXT', nullable: true, primaryKey: false },
    ]);
  });

  it('pages a table and runs a read query', async () => {
    const page = (await call('GET', `/v1/databases/${lite.id}/rows?table=users&offset=1&limit=2`)).json<DatabaseRows>();
    expect(page).toMatchObject({ columns: ['id', 'email', 'note'], offset: 1, limit: 2, hasMore: true });
    expect(page.rows).toEqual([
      [2, 'u2@example.com', null],
      [3, 'u3@example.com', 'n3'],
    ]);
    const query = await call('POST', `/v1/databases/${lite.id}/query`, { sql: 'select count(*) as n from users;' });
    expect(query.statusCode, query.body).toBe(200);
    expect(query.json<DatabaseRows>()).toMatchObject({ columns: ['n'], rows: [[5]], hasMore: false });
    const missing = await call(
      'GET',
      `/v1/databases/${lite.id}/rows?table=${encodeURIComponent('x"; drop table users; --')}`,
    );
    expect(missing.statusCode).toBe(400);
  });

  it('refuses a write, and the read-only open stops one that skips the guard', async () => {
    const refused = await call('POST', `/v1/databases/${lite.id}/query`, {
      sql: 'with gone as (delete from users returning *) select * from gone',
    });
    expect(refused.statusCode).toBe(400);
    expect(
      (await call('POST', `/v1/databases/${lite.id}/query`, { sql: 'select 1; delete from users' })).statusCode,
    ).toBe(400);
    await expect(sqliteRead(file, 'delete from users', { offset: 0, limit: 10 })).rejects.toThrow(
      /readonly|read-only|query_only/i,
    );
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare('select count(*) as n from users').get()).toEqual({ n: 5 });
    check.close();
  });

  it('stops a runaway read at its time', async () => {
    const forever = 'with recursive c(x) as (select 1 union all select x + 1 from c) select count(*) from c';
    await expect(sqliteRead(file, forever, { offset: 0, limit: 1 }, 500)).rejects.toThrow(/stopped/);
  });

  it('reads PostgreSQL through the machine: the password on stdin only, read-only, rolled back, scrubbed', async () => {
    reply = {
      exitCode: 0,
      output: `id,email,secret\n1,a@example.com,${PASSWORD}\n2,"b, c",__CC_NULL__\n`,
      error: null,
    };
    const answer = await call('POST', `/v1/databases/${pg.id}/query`, { sql: 'select id, email from users', limit: 1 });
    expect(answer.statusCode, answer.body).toBe(200);
    const rows = answer.json<DatabaseRows>();
    expect(rows).toMatchObject({ columns: ['id', 'email', 'secret'], hasMore: true });
    expect(JSON.stringify(rows)).not.toContain(PASSWORD);
    const sent = calls.at(-1);
    if (sent === undefined) throw new Error('no call');
    expect(sent).toMatchObject({ machineId: 'db-box', folder: '/srv/work' });
    expect(sent.command).not.toContain(PASSWORD);
    expect(sent.command).toContain('default_transaction_read_only=on');
    expect(sent.stdin.split('\n').slice(0, 6)).toEqual(['db.internal', '5433', 'shop', 'shop', PASSWORD, 'require']);
    const script = sent.stdin.split('\n').slice(6).join('\n');
    expect(script).toMatch(/BEGIN READ ONLY;[\s\S]*select id, email from users[\s\S]*LIMIT 2 OFFSET 0[\s\S]*ROLLBACK;/);
    expect(script).toContain('SET statement_timeout');
    reply = { exitCode: 1, output: `psql: error: password ${PASSWORD} rejected for user shop`, error: null };
    const failed = await call('GET', `/v1/databases/${pg.id}/tables`);
    expect(failed.statusCode).toBe(400);
    expect(failed.body).not.toContain(PASSWORD);
    const uses = await sql<{ detail: string }>`select detail from credential_uses order by at`.execute(t.handle.db);
    expect(uses.rows.map((each) => each.detail)).toEqual([
      'database Shop: query by You',
      'database Shop: tables by You',
    ]);
    // A backslash would reach psql as a command: refused before anything runs.
    const before = calls.length;
    expect((await call('POST', `/v1/databases/${pg.id}/query`, { sql: 'select 1 \\! id' })).statusCode).toBe(400);
    expect(calls).toHaveLength(before);
  });

  it('is for the organisation’s managers: a member reads nothing', async () => {
    const member = await addPerson(t.handle.db, { name: 'Member', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }] });
    const as = { ...(forwardedPerson(member) as Record<string, string>), 'x-cuck-account': LOCAL_ORG_ID };
    expect((await call('GET', `/v1/databases/${lite.id}/tables`, undefined, as)).statusCode).toBe(403);
    expect((await call('POST', `/v1/databases/${lite.id}/query`, { sql: 'select 1' }, as)).statusCode).toBe(403);
  });
});
