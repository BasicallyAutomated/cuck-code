/**
 * A card runs what was previewed, or nothing (security review finding 6): at Apply the database is read again, and a
 * card whose database was removed, re-pointed (another file, machine, folder or credential), whose credential's value
 * changed, or (an agent's card) that was unlinked from the session's project since filing, writes nothing.
 */
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeProject,
  Credential,
  DatabaseChangeProposal,
  LinkedDatabase,
} from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, type Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { personPrincipal } from '../../test/people.ts';
import { approvalsDb } from '../approvals/repo.ts';
import { getApproval, respondToApproval, viewerOf } from '../approvals/service.ts';
import { cardSeams, cardsIdle } from './cards.ts';
import { proposeChange } from './changes.ts';
import { psqlSeams, type PsqlPort } from './reads.ts';

describe('a card runs what was previewed, or nothing', () => {
  let t: TestServer;
  let root: string;
  let me: Principal;
  const newFile = (name: string) => {
    const file = path.join(root, name);
    const db = new DatabaseSync(file);
    db.exec("create table t (id integer primary key, v text); insert into t (v) values ('before');");
    db.close();
    return file;
  };
  const valueIn = (file: string) => {
    const db = new DatabaseSync(file, { readOnly: true });
    const row = db.prepare('select v from t where id = 1').get() as { v: string };
    db.close();
    return row.v;
  };
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await t.request(method, url, body === undefined ? {} : { body });
    expect(answer.statusCode, answer.body).toBe(200);
    return answer.json<T>();
  };
  const apply = async (approvalId: string) => {
    const db = approvalsDb(t.handle.db);
    const card = await getApproval(db, viewerOf(me), approvalId);
    await respondToApproval(
      db,
      t.built.services,
      viewerOf(me),
      approvalId,
      { actionId: 'approve', argsHash: card.argsHash },
      '127.0.0.1',
      { personPress: true },
    );
    await cardsIdle(t.built.services);
    return (await getApproval(db, viewerOf(me), approvalId)).execution;
  };
  const update = { table: 't', operation: 'update', key: { id: 1 }, values: { v: 'after' } } as const;

  beforeAll(async () => {
    cardSeams.pollMs = 10;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-databases-apply-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    me = await personPrincipal(t.handle.db, LOCAL_USER_ID, new Date(), LOCAL_ORG_ID);
  });
  afterAll(async () => {
    cardSeams.pollMs = 500;
    psqlSeams.port = null;
    await t.close();
  });

  it('writes nothing when the database was re-pointed at another file since filing', async () => {
    const [first, second] = [newFile('a.db'), newFile('b.db')];
    const db = await ok<LinkedDatabase>('POST', '/v1/databases', {
      name: 'Repointed',
      engine: 'sqlite',
      filePath: first,
    });
    const filed = await ok<DatabaseChangeProposal>('POST', `/v1/databases/${db.id}/changes`, update);
    await ok('PATCH', `/v1/databases/${db.id}`, { filePath: second });
    expect(await apply(filed.approvalId)).toMatchObject({ status: 'failed' });
    expect([valueIn(first), valueIn(second)]).toEqual(['before', 'before']);
  });

  it('writes nothing when the database was removed since filing', async () => {
    const file = newFile('c.db');
    const db = await ok<LinkedDatabase>('POST', '/v1/databases', { name: 'Removed', engine: 'sqlite', filePath: file });
    const filed = await ok<DatabaseChangeProposal>('POST', `/v1/databases/${db.id}/changes`, update);
    await ok('DELETE', `/v1/databases/${db.id}`);
    expect(await apply(filed.approvalId)).toMatchObject({ status: 'failed' });
    expect(valueIn(file)).toBe('before');
  });

  it('writes nothing when an agent’s card was unlinked from its project since filing', async () => {
    const file = newFile('d.db');
    const project = await ok<CodeProject>('POST', '/v1/code/projects', { name: 'p', source: { kind: 'empty' } });
    const db = await ok<LinkedDatabase>('POST', '/v1/databases', {
      name: 'Unlinked',
      engine: 'sqlite',
      filePath: file,
    });
    await ok('PUT', `/v1/databases/${db.id}/projects/${project.id}`);
    const filed = await proposeChange({ db: t.handle.db, services: t.built.services }, me, db.id, update, undefined, {
      projectId: project.id,
    });
    await ok('DELETE', `/v1/databases/${db.id}/projects/${project.id}`);
    expect(await apply(filed.approvalId)).toMatchObject({ status: 'failed' });
    expect(valueIn(file)).toBe('before');
  });

  it('writes nothing when the PostgreSQL credential’s value changed since filing', async () => {
    await sql`insert into machines (id, owner_id, name, os, arch, tool_host_version, protocol, fingerprint)
      values ('db-box', ${LOCAL_USER_ID}, 'DB box', 'linux', 'x64', '1', '1', 'fp')`.execute(t.handle.db);
    const credential = await ok<Credential>('POST', '/v1/credentials', {
      name: 'STAGING_PG',
      type: 'secret',
      fields: { value: 'postgresql://app:staging-secret@staging.internal/app' },
      rules: { projectIds: null, tools: ['exec'], hosts: [], trusted: false, fillAnywhere: false },
    });
    const db = await ok<LinkedDatabase>('POST', '/v1/databases', {
      name: 'PG',
      engine: 'postgres',
      machineId: 'db-box',
      machineFolder: '/srv',
      credentialName: 'STAGING_PG',
    });
    const calls: Parameters<PsqlPort['run']>[0][] = [];
    psqlSeams.port = {
      run: (input) => {
        calls.push(input);
        if (input.stdin.includes('information_schema'))
          return Promise.resolve({
            exitCode: 0,
            output:
              'table_schema,table_name,table_type,column_name,data_type,is_nullable,pk\npublic,t,BASE TABLE,id,integer,NO,t\npublic,t,BASE TABLE,v,text,YES,f\n',
            error: null,
          });
        return Promise.resolve({ exitCode: 0, output: 'id,v\n1,before\n', error: null });
      },
    };
    const filed = await ok<DatabaseChangeProposal>('POST', `/v1/databases/${db.id}/changes`, {
      ...update,
      schema: 'public',
    });
    // The owner points the same credential at production.
    await ok('PUT', `/v1/credentials/${credential.id}/value`, {
      fields: { value: 'postgresql://app:prod-secret@prod.internal/app' },
    });
    expect(await apply(filed.approvalId)).toMatchObject({ status: 'failed' });
    expect(calls.some((call) => call.stdin.includes('cc_change'))).toBe(false);
  });
});
