/**
 * Several sessions in one project (2026-11-24): each keeps its own title, mode and history; the project lists
 * them all; closing one leaves the other open.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, CursorPage, Message } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('several sessions in one project', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-several-sessions-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Two', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  }

  it('keeps two sessions apart: own title, own mode, own history; both listed; closing one keeps the other', async () => {
    const start = (title: string, permissionMode: string) =>
      call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
        title,
        toolHost: 'server',
        permissionMode,
      });
    const a = await start('First', 'ask');
    const b = await start('Second', 'plan');
    expect(a.id).not.toBe(b.id);
    expect(a.projectId).toBe(projectId);
    expect(b.projectId).toBe(projectId);

    await call<CodeSession>('PATCH', `/v1/code/sessions/${a.id}`, { permissionMode: 'auto' });
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${a.id}`)).permissionMode).toBe('auto');
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${b.id}`)).permissionMode).toBe('plan');

    const listed = await call<CursorPage<CodeSession>>('GET', `/v1/code/projects/${projectId}/sessions?limit=50`);
    expect(listed.data.map((s) => s.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(listed.data.find((s) => s.id === a.id)?.title).toBe('First');
    expect(listed.data.find((s) => s.id === b.id)?.title).toBe('Second');

    const historyOf = async (id: string) =>
      (await call<CursorPage<Message>>('GET', `/v1/code/sessions/${id}/messages?limit=50`)).data;
    expect(await historyOf(a.id)).toEqual([]);
    expect(await historyOf(b.id)).toEqual([]);

    await call<CodeSession>('PATCH', `/v1/code/sessions/${a.id}`, { status: 'closed' });
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${a.id}`)).status).toBe('closed');
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${b.id}`)).status).not.toBe('closed');
  });
});
