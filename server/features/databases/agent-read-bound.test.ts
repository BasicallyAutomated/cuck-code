/**
 * An agent's read (the `query_database` tool) is stopped sooner than a person's (15 s), so an agent cannot hold a
 * database's locks for long.
 */
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { AgentToolContext, ToolSetContext } from '../../../packages/agent-runtime/src/tools/types.ts';
import type { CodeProject, LinkedDatabase } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, type Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { personPrincipal } from '../../test/people.ts';
import { AGENT_READ_TIMEOUT_MS, PG_STATEMENT_TIMEOUT_MS, readScript } from './postgres.ts';
import { SQLITE_READ_TIMEOUT_MS } from './sqlite.ts';
import { createDatabasesToolSet } from './tools.ts';

describe('an agent’s database read has a shorter bound than a person’s', () => {
  let t: TestServer;
  let me: Principal;
  let project: CodeProject;

  beforeAll(async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-databases-agent-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    me = await personPrincipal(t.handle.db, LOCAL_USER_ID, new Date(), LOCAL_ORG_ID);
    const file = path.join(root, 'app.db');
    const made = new DatabaseSync(file);
    made.exec('create table t (id integer primary key)');
    made.close();
    const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
      const answer = await t.request(method, url, body === undefined ? {} : { body });
      expect(answer.statusCode, answer.body).toBe(200);
      return answer.json<T>();
    };
    project = await ok<CodeProject>('POST', '/v1/code/projects', { name: 'agent-bound', source: { kind: 'empty' } });
    const db = await ok<LinkedDatabase>('POST', '/v1/databases', {
      name: 'App data',
      engine: 'sqlite',
      filePath: file,
    });
    await ok('PUT', `/v1/databases/${db.id}/projects/${project.id}`);
  });
  afterAll(async () => {
    await t.close();
  });

  it('is shorter than the person’s bound', () => {
    expect(AGENT_READ_TIMEOUT_MS).toBe(5_000);
    expect(AGENT_READ_TIMEOUT_MS).toBeLessThan(PG_STATEMENT_TIMEOUT_MS);
    expect(PG_STATEMENT_TIMEOUT_MS).toBe(15_000);
    expect(SQLITE_READ_TIMEOUT_MS).toBe(15_000);
  });

  it('puts the given timeout in a PostgreSQL read script, the person’s by default', () => {
    const page = { offset: 0, limit: 10 };
    expect(readScript('select 1', page)).toContain('SET statement_timeout = 15000;');
    expect(readScript('select 1', page, AGENT_READ_TIMEOUT_MS)).toContain('SET statement_timeout = 5000;');
  });

  it('stops a long SQLite query from the tool after 5 s', async () => {
    const found = createDatabasesToolSet(t.built.services, me)
      .create({} as unknown as ToolSetContext)
      .find((each) => each.name === 'query_database');
    if (found === undefined) throw new Error('no query_database');
    const slow =
      'with recursive c(x) as (select 1 union all select x + 1 from c where x < 2000000000) select count(*) from c';
    const answer = await found.execute(
      {
        session: { id: 's', projectId: project.id } as unknown as AgentSession,
        signal: new AbortController().signal,
      } as unknown as AgentToolContext,
      { database: 'App data', sql: slow },
    );
    expect(answer).toMatchObject({ ok: false });
    expect(JSON.stringify(answer)).toContain('ran past 5 s');
  }, 20_000);
});
