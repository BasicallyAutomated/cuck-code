/**
 * Chat context and control (step 5): the `resources` start slot tells a session its project's linked databases and
 * deployments with their notes (never a secret); the `databases` tools read only what is linked to the session's
 * project; a deployment's stop or restart goes to the deploy desk's runner only after the person's press.
 */
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { AgentToolContext, ToolSetContext } from '../../../packages/agent-runtime/src/tools/types.ts';
import type {
  CodeProject,
  DeploymentControlProposal,
  LinkedDatabase,
  LinkedDeployment,
} from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, type Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { personPrincipal } from '../../test/people.ts';
import { approvalsDb } from '../approvals/repo.ts';
import { getApproval, respondToApproval, viewerOf } from '../approvals/service.ts';
import { startContextSections } from '../sessions/start-context.ts';
import { cardSeams, cardsIdle } from './cards.ts';
import { controlSeams } from './control.ts';
import { RESOURCES_LABEL } from './start-slot.ts';
import { createDatabasesToolSet } from './tools.ts';
import { deskSeams } from './views.ts';

describe('linked resources in a chat: context, tools and control', () => {
  let t: TestServer;
  let me: Principal;
  let project: CodeProject;
  let other: CodeProject;
  let hub: LinkedDeployment;
  const asked: { targetId: string; action: string }[] = [];
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await t.request(method, url, body === undefined ? {} : { body });
    expect(answer.statusCode, answer.body).toBe(200);
    return answer.json<T>();
  };
  const session = (projectId: string) => ({ id: 'session-1', projectId }) as unknown as AgentSession;
  const tool = (name: string) => {
    const found = createDatabasesToolSet(t.built.services, me)
      .create({} as unknown as ToolSetContext)
      .find((each) => each.name === name);
    if (found === undefined) throw new Error(`no ${name}`);
    return (projectId: string, input: unknown) =>
      found.execute(
        { session: session(projectId), signal: new AbortController().signal } as unknown as AgentToolContext,
        input,
      );
  };
  const decide = async (approvalId: string, actionId: 'approve' | 'reject') => {
    const db = approvalsDb(t.handle.db);
    const card = await getApproval(db, viewerOf(me), approvalId);
    await respondToApproval(
      db,
      t.built.services,
      viewerOf(me),
      approvalId,
      { actionId, argsHash: card.argsHash },
      '127.0.0.1',
      { personPress: true },
    );
    await cardsIdle(t.built.services);
    return getApproval(db, viewerOf(me), approvalId);
  };

  beforeAll(async () => {
    cardSeams.pollMs = 10;
    deskSeams.targets = () => [{ id: 'shophub', name: 'shop.example' }];
    controlSeams.runner = () => ({
      control: (targetId, action) => {
        asked.push({ targetId, action });
        return Promise.resolve(`${action}ed`);
      },
    });
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-databases-tools-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    me = await personPrincipal(t.handle.db, LOCAL_USER_ID, new Date(), LOCAL_ORG_ID);
    const file = path.join(root, 'app.db');
    const made = new DatabaseSync(file);
    made.exec(
      "create table users (id integer primary key, email text); insert into users (email) values ('a@example.com');",
    );
    made.close();
    project = await ok<CodeProject>('POST', '/v1/code/projects', { name: 'autohub', source: { kind: 'empty' } });
    other = await ok<CodeProject>('POST', '/v1/code/projects', { name: 'other', source: { kind: 'empty' } });
    const db = await ok<LinkedDatabase>('POST', '/v1/databases', {
      name: 'App data',
      engine: 'sqlite',
      filePath: file,
      notes: 'Users are soft-deleted: never delete a row.',
    });
    await ok('PUT', `/v1/databases/${db.id}/projects/${project.id}`);
    hub = await ok<LinkedDeployment>('POST', '/v1/deployments', {
      targetId: 'shophub',
      url: 'https://shop.example',
      notes: 'Restart the queue worker after a restart.',
    });
    await ok('PUT', `/v1/deployments/${hub.id}/projects/${project.id}`);
  });
  afterAll(async () => {
    cardSeams.pollMs = 500;
    deskSeams.targets = null;
    controlSeams.runner = null;
    await t.close();
  });

  it('tells a session its project’s linked databases and deployments with their notes', async () => {
    const sections = await startContextSections(t.built.services, me)(
      session(project.id),
      new AbortController().signal,
    );
    const part = sections.find((section) => section.label === RESOURCES_LABEL);
    expect(part?.text).toContain('- App data (SQLite)\n  Notes: Users are soft-deleted: never delete a row.');
    expect(part?.text).toContain(
      '- shop.example [shophub] https://shop.example\n  Notes: Restart the queue worker',
    );
    expect(part?.text).not.toContain('app.db');
    // A project with nothing linked is told nothing about it.
    const bare = await startContextSections(t.built.services, me)(session(other.id), new AbortController().signal);
    expect(bare.map((section) => section.label)).not.toContain(RESOURCES_LABEL);
  });

  it('reads only what is linked to the session’s project', async () => {
    const listed = await tool('list_linked_resources')(project.id, {});
    expect(JSON.stringify(listed)).toContain('App data');
    const rows = await tool('query_database')(project.id, { database: 'App data', sql: 'select email from users' });
    expect(rows).toMatchObject({ ok: true, value: { rowCount: 1 } });
    expect(JSON.stringify(rows)).toContain('a@example.com');
    expect(await tool('query_database')(other.id, { database: 'App data', sql: 'select 1' })).toMatchObject({
      ok: false,
    });
    expect(await tool('query_database')(project.id, { database: 'App data', sql: 'delete from users' })).toMatchObject({
      ok: false,
    });
  });

  it('stops or restarts a deployment only on the person’s press', async () => {
    const filed = await ok<DeploymentControlProposal>('POST', `/v1/deployments/${hub.id}/control`, {
      action: 'restart',
      reason: 'Stuck worker',
    });
    expect(filed).toMatchObject({ action: 'restart', targetId: 'shophub' });
    expect(asked).toEqual([]);
    const done = await decide(filed.approvalId, 'approve');
    expect(done.execution).toMatchObject({ status: 'done', result: 'restarted' });
    expect(asked).toEqual([{ targetId: 'shophub', action: 'restart' }]);
    const viaTool = await tool('control_deployment')(project.id, {
      deployment: 'shophub',
      action: 'stop',
      reason: 'Maintenance',
    });
    expect(viaTool).toMatchObject({ ok: true });
    const id = (viaTool as { value: { approvalId: string } }).value.approvalId;
    expect((await decide(id, 'reject')).status).toBe('rejected');
    expect(asked).toHaveLength(1);
    // A deployment the desk does not list cannot be controlled from here.
    const gone = await ok<LinkedDeployment>('POST', '/v1/deployments', { targetId: 'old-site' });
    expect(
      (await t.request('POST', `/v1/deployments/${gone.id}/control`, { body: { action: 'stop' } })).statusCode,
    ).toBe(400);
  });
});
