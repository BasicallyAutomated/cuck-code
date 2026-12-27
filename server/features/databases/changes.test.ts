/**
 * Row changes (./changes.ts, ./cards.ts) on the real engine: a change is filed as a person-only card showing the
 * exact statement and the row; nothing is written until a manager's own press in the app; Decline writes nothing;
 * a press without the person's key cannot decide; a key that names no row, or not the whole primary key, files no
 * card; values never become SQL; PostgreSQL's write goes through psql with the password on stdin only.
 */
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseChangeProposal, LinkedDatabase } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { personPrincipal } from '../../test/people.ts';
import { approvalsDb } from '../approvals/repo.ts';
import { getApproval, respondToApproval, viewerOf } from '../approvals/service.ts';
import { buildChange } from './changes.ts';
import { cardSeams, cardsIdle } from './cards.ts';
import { psqlSeams, type PsqlPort } from './reads.ts';

describe('row changes behind an approval card', () => {
  let t: TestServer;
  let file: string;
  let lite: LinkedDatabase;
  const rowsOf = () => {
    const db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare('select id, email, note from users order by id').all();
    db.close();
    return rows;
  };
  const propose = (body: unknown, id = lite.id) => t.request('POST', `/v1/databases/${id}/changes`, { body });
  const decide = async (approvalId: string, actionId: 'approve' | 'reject', personPress = true) => {
    const me = await personPrincipal(t.handle.db, LOCAL_USER_ID, new Date(), LOCAL_ORG_ID);
    const db = approvalsDb(t.handle.db);
    const card = await getApproval(db, viewerOf(me), approvalId);
    await respondToApproval(
      db,
      t.built.services,
      viewerOf(me),
      approvalId,
      { actionId, argsHash: card.argsHash },
      '127.0.0.1',
      { personPress },
    );
    await cardsIdle(t.built.services);
    return getApproval(db, viewerOf(me), approvalId);
  };

  beforeAll(async () => {
    cardSeams.pollMs = 10;
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-databases-changes-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    file = path.join(root, 'shop.db');
    const made = new DatabaseSync(file);
    made.exec(`create table users (id integer primary key, email text not null, note text);
      insert into users (email, note) values ('a@example.com', 'first'), ('b@example.com', null);`);
    made.close();
    lite = (
      await t.request('POST', '/v1/databases', { body: { name: 'Shop', engine: 'sqlite', filePath: file } })
    ).json();
  });
  afterAll(async () => {
    cardSeams.pollMs = 500;
    psqlSeams.port = null;
    await t.close();
  });

  it('files an update as a card with the exact statement and the row; Apply writes it once', async () => {
    const before = rowsOf();
    const filed = await propose({
      table: 'users',
      operation: 'update',
      key: { id: 2 },
      values: { note: "it's me" },
      reason: 'Asked by Bob',
    });
    expect(filed.statusCode, filed.body).toBe(200);
    const proposal = filed.json<DatabaseChangeProposal>();
    expect(proposal.preview).toMatchObject({
      statement: `UPDATE "users" SET "note" = 'it''s me' WHERE "id" = 2`,
      before: { columns: ['id', 'email', 'note'], rows: [[2, 'b@example.com', null]] },
      operation: 'update',
    });
    // Filed, not written.
    expect(rowsOf()).toEqual(before);
    const card = await getApproval(
      approvalsDb(t.handle.db),
      viewerOf(await personPrincipal(t.handle.db, LOCAL_USER_ID, new Date(), LOCAL_ORG_ID)),
      proposal.approvalId,
    );
    expect(card).toMatchObject({ tool: 'database_change', status: 'pending', preview: { kind: 'database_change' } });
    // The launch token alone (a session's Bash) cannot decide it.
    await expect(decide(proposal.approvalId, 'approve', false)).rejects.toThrow(/window|signed-in page/);
    expect(rowsOf()).toEqual(before);
    const done = await decide(proposal.approvalId, 'approve');
    expect(done.execution).toMatchObject({ status: 'done', result: 'One row changed.' });
    expect(rowsOf()).toEqual([before[0], { id: 2, email: 'b@example.com', note: "it's me" }]);
  });

  it('writes nothing when the person declines', async () => {
    const before = rowsOf();
    const proposal = (
      await propose({ table: 'users', operation: 'delete', key: { id: 1 } })
    ).json<DatabaseChangeProposal>();
    expect(proposal.preview.statement).toBe('DELETE FROM "users" WHERE "id" = 1');
    const declined = await decide(proposal.approvalId, 'reject');
    expect(declined.status).toBe('rejected');
    expect(declined.execution).toBeNull();
    expect(rowsOf()).toEqual(before);
  });

  it('inserts with values as parameters, never SQL', async () => {
    const proposal = (
      await propose({ table: 'users', operation: 'insert', values: { email: "x'); drop table users; --", note: null } })
    ).json<DatabaseChangeProposal>();
    expect(proposal.preview.before).toBeNull();
    await decide(proposal.approvalId, 'approve');
    expect(rowsOf().at(-1)).toEqual({ id: 3, email: "x'); drop table users; --", note: null });
  });

  it('files no card for a key that names no row or is not the primary key, or an unknown column', async () => {
    const count = async () =>
      Number((await sql<{ n: number }>`select count(*) as n from approval_requests`.execute(t.handle.db)).rows[0]?.n);
    const cards = await count();
    expect((await propose({ table: 'users', operation: 'delete', key: { id: 99 } })).statusCode).toBe(400);
    expect((await propose({ table: 'users', operation: 'delete', key: { email: 'a@example.com' } })).statusCode).toBe(
      400,
    );
    expect(
      (await propose({ table: 'users', operation: 'update', key: { id: 1 }, values: { 'note" = 1 --': 'x' } }))
        .statusCode,
    ).toBe(400);
    expect((await propose({ table: 'nope', operation: 'insert', values: { a: 1 } })).statusCode).toBe(400);
    expect(await count()).toBe(cards);
  });

  it('builds PostgreSQL statements with quoted names and literals', () => {
    const table = {
      schema: 'public',
      name: 'users',
      columns: [
        { name: 'id', primaryKey: true },
        { name: 'name', primaryKey: false },
      ],
    };
    const built = buildChange('postgres', table, {
      operation: 'update',
      key: { id: 7 },
      values: { name: "O'Brien \\ x" },
    });
    expect(built.sql).toBe(`UPDATE ONLY "public"."users" SET "name" = 'O''Brien \\ x' WHERE "id" = 7`);
    expect(built.params).toEqual([]);
    expect(built.before).toBe(`SELECT * FROM ONLY "public"."users" WHERE "id" = 7`);
  });

  it('runs an approved PostgreSQL change through psql, the password on stdin only', async () => {
    await sql`insert into machines (id, owner_id, name, os, arch, tool_host_version, protocol, fingerprint)
      values ('db-box', ${LOCAL_USER_ID}, 'DB box', 'linux', 'x64', '1', '1', 'fp')`.execute(t.handle.db);
    await t.request('POST', '/v1/credentials', {
      body: {
        name: 'SHOP_PG',
        type: 'env_set',
        fields: {
          PGHOST: 'db.internal',
          PGUSER: 'shop_owner',
          PGPASSWORD: 'hunter2-very-secret',
          PGDATABASE: 'shop_main',
        },
        rules: { projectIds: null, tools: ['exec'], hosts: [], trusted: false, fillAnywhere: false },
      },
    });
    const pg = (
      await t.request('POST', '/v1/databases', {
        body: { name: 'PG', engine: 'postgres', machineId: 'db-box', machineFolder: '/srv', credentialName: 'SHOP_PG' },
      })
    ).json<LinkedDatabase>();
    const calls: Parameters<PsqlPort['run']>[0][] = [];
    psqlSeams.port = {
      run: (input) => {
        calls.push(input);
        if (input.stdin.includes('information_schema'))
          return Promise.resolve({
            exitCode: 0,
            output:
              'table_schema,table_name,table_type,column_name,data_type,is_nullable,pk\npublic,users,BASE TABLE,id,integer,NO,t\npublic,users,BASE TABLE,name,text,YES,f\n',
            error: null,
          });
        if (input.stdin.includes('BEGIN READ ONLY'))
          return Promise.resolve({ exitCode: 0, output: 'id,name\n7,Old\n', error: null });
        return Promise.resolve({ exitCode: 0, output: '?column?\n1\n', error: null });
      },
    };
    const proposal = (
      await propose(
        { table: 'users', schema: 'public', operation: 'update', key: { id: 7 }, values: { name: 'New' } },
        pg.id,
      )
    ).json<DatabaseChangeProposal>();
    expect(calls.some((call) => call.stdin.includes('UPDATE'))).toBe(false);
    const done = await decide(proposal.approvalId, 'approve');
    expect(done.execution).toMatchObject({ status: 'done', result: 'One row changed.' });
    const write = calls.at(-1);
    expect(write?.stdin).toMatch(
      /BEGIN;\nWITH cc_change AS \(\nUPDATE ONLY "public"\."users" SET "name" = 'New' WHERE "id" = 7 RETURNING 1\n\)[^;]*;\nCOMMIT;/,
    );
    expect(write?.command).toContain('default_transaction_read_only=off');
    for (const call of calls) expect(call.command).not.toContain('hunter2');
  });
});
