/**
 * Deleting a code session (`deleteCodeSession`, backlog D-permissions-13): the session and its turns go; it is
 * refused while it is answering; another project's sessions stay.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeSession, CursorPage } from '../../../src/api/contract/index.ts';
import { chatDb } from '../chat/repo.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('deleting a code session', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-delete-session-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Del', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }

  it('removes the session, keeps the others, and a second delete is not found', async () => {
    const start = (title: string) =>
      call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
        title,
        toolHost: 'server',
        permissionMode: 'ask',
      });
    const a = await start('Gone');
    const b = await start('Stays');
    await call('DELETE', `/v1/code/sessions/${a.id}`, undefined, 204);
    await call('GET', `/v1/code/sessions/${a.id}`, undefined, 404);
    await call('DELETE', `/v1/code/sessions/${a.id}`, undefined, 404);
    const listed = await call<CursorPage<CodeSession>>('GET', `/v1/code/projects/${projectId}/sessions?limit=50`);
    expect(listed.data.map((s) => s.id)).toContain(b.id);
    expect(listed.data.map((s) => s.id)).not.toContain(a.id);
  });

  it('is refused while a chat conversation uses the session, naming the chat, and the session stays', async () => {
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      title: 'Chat agent',
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const chat = await call<{ id: string }>('POST', '/v1/conversations', { title: 'My dangling chat' });
    await chatDb(t.handle.db)
      .updateTable('chat_conversations')
      .set({ agent_session_id: session.id })
      .where('id', '=', chat.id)
      .execute();
    const refused = await t.request('DELETE', `/v1/code/sessions/${session.id}`, { token: TOKEN });
    expect(refused.statusCode, refused.body).toBe(400);
    expect(refused.body).toContain('My dangling chat');
    await call('GET', `/v1/code/sessions/${session.id}`, undefined, 200);
    // Once the chat is gone (or no longer points at it) the session can be deleted.
    await chatDb(t.handle.db)
      .updateTable('chat_conversations')
      .set({ agent_session_id: null })
      .where('id', '=', chat.id)
      .execute();
    await call('DELETE', `/v1/code/sessions/${session.id}`, undefined, 204);
  });
});
