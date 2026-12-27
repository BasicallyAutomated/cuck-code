/**
 * Archive, the 30-day Trash and its purge (design notes 2026-12-02 § C; ./lifecycle.ts, ./purge.ts), through
 * the real server: Delete moves a session to the Trash (hidden, restorable), Restore brings it back, the purge takes it
 * only once 30 days have passed on the server's clock (or at once after "Delete forever" / "Empty trash"), Archive
 * hides it from the lists without deleting anything, and the Chat tab's delete puts its chat's session in the Trash.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeSession,
  CursorPage,
  ListCodeShelfResult,
  ListProjectlessChatsResult,
} from '../../../src/api/contract/index.ts';
import { chatDb } from '../chat/repo.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { purgeDueSessions } from './purge.ts';

const TOKEN = randomBytes(24).toString('hex');
const DAY_MS = 24 * 60 * 60_000;

describe('archive, the Trash and the purge', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-lifecycle-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Life', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }
  const start = (title: string) =>
    call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      title,
      toolHost: 'server',
      permissionMode: 'ask',
    });
  const listed = async () =>
    (await call<CursorPage<CodeSession>>('GET', `/v1/code/projects/${projectId}/sessions?limit=50`)).data;
  const shelf = async (which: 'archived' | 'trash') =>
    (await call<ListCodeShelfResult>('GET', `/v1/code/shelf?shelf=${which}`)).entries;
  const exists = async (id: string) =>
    (await t.handle.db
      .selectFrom('agent_sessions' as never)
      .select('id' as never)
      .where('id' as never, '=', id as never)
      .executeTakeFirst()) !== undefined;

  it('Delete moves a session to the Trash for 30 days; Restore brings it back as it was', async () => {
    const session = await start('Trashed');
    await call('DELETE', `/v1/code/sessions/${session.id}`, undefined, 204);
    // Hidden at once: not listed, not readable, a second delete finds nothing.
    expect((await listed()).map((one) => one.id)).not.toContain(session.id);
    await call('GET', `/v1/code/sessions/${session.id}`, undefined, 404);
    await call('DELETE', `/v1/code/sessions/${session.id}`, undefined, 404);
    // In the Trash, to be purged 30 days on; kept in the database.
    const entry = (await shelf('trash')).find((one) => one.session.id === session.id);
    expect(entry?.projectName).toBe('Life');
    expect(Date.parse(entry?.purgeAt ?? '') - t.now().getTime()).toBeGreaterThan(30 * DAY_MS - 60_000);
    expect(await exists(session.id)).toBe(true);

    const back = await call<CodeSession>('POST', `/v1/code/trash/${session.id}/restore`);
    expect(back).toMatchObject({ id: session.id, status: 'idle', title: 'Trashed' });
    expect((await listed()).map((one) => one.id)).toContain(session.id);
    expect((await shelf('trash')).map((one) => one.session.id)).not.toContain(session.id);
    // Only a session in the Trash is restored or deleted forever.
    await call('POST', `/v1/code/trash/${session.id}/restore`, undefined, 404);
    await call('DELETE', `/v1/code/trash/${session.id}`, undefined, 404);
  });

  it('the purge takes a session only once its 30 days in the Trash are over', async () => {
    const session = await start('Purged later');
    await call('DELETE', `/v1/code/sessions/${session.id}`, undefined, 204);
    t.advance(29 * DAY_MS);
    await purgeDueSessions(t.built.services);
    expect(await exists(session.id)).toBe(true);
    t.advance(2 * DAY_MS);
    // Past its time it is off the Trash list and can no longer be restored, even before the purge ran.
    expect((await shelf('trash')).map((one) => one.session.id)).not.toContain(session.id);
    await call('POST', `/v1/code/trash/${session.id}/restore`, undefined, 404);
    expect(await purgeDueSessions(t.built.services)).toBeGreaterThanOrEqual(1);
    expect(await exists(session.id)).toBe(false);
  });

  it('Delete forever and Empty trash purge at once; a session outside the Trash is never purged', async () => {
    const kept = await start('Kept');
    const one = await start('Forever');
    const two = await start('Emptied');
    for (const session of [one, two]) await call('DELETE', `/v1/code/sessions/${session.id}`, undefined, 204);
    expect(await call<{ purged: number }>('DELETE', `/v1/code/trash/${one.id}`)).toEqual({ purged: 1 });
    expect((await shelf('trash')).map((entry) => entry.session.id)).not.toContain(one.id);
    await t.runJobs();
    expect(await exists(one.id)).toBe(false);
    expect(await exists(two.id)).toBe(true);
    expect((await call<{ purged: number }>('DELETE', '/v1/code/trash')).purged).toBeGreaterThanOrEqual(1);
    await t.runJobs();
    expect(await exists(two.id)).toBe(false);
    expect(await shelf('trash')).toEqual([]);
    expect(await exists(kept.id)).toBe(true);
  });

  it('Archive hides a session from the lists without deleting it; Unarchive brings it back', async () => {
    const session = await start('Archived');
    const archived = await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { archived: true });
    expect(archived.status).toBe('closed');
    expect(archived.archivedAt).not.toBeNull();
    expect((await shelf('archived')).map((one) => one.session.id)).toContain(session.id);
    expect((await shelf('trash')).map((one) => one.session.id)).not.toContain(session.id);
    // Still readable (it is kept), but closed: the lists leave it out.
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`)).status).toBe('closed');
    const back = await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { archived: false });
    expect(back).toMatchObject({ status: 'idle', archivedAt: null });
    expect((await shelf('archived')).map((one) => one.session.id)).not.toContain(session.id);
    // An archived session deleted and restored is archived again.
    await call('PATCH', `/v1/code/sessions/${session.id}`, { archived: true });
    await call('DELETE', `/v1/code/sessions/${session.id}`, undefined, 204);
    expect((await shelf('archived')).map((one) => one.session.id)).not.toContain(session.id);
    expect((await call<CodeSession>('POST', `/v1/code/trash/${session.id}/restore`)).status).toBe('closed');
    expect((await shelf('archived')).map((one) => one.session.id)).toContain(session.id);
  });

  it('deleting a Chat-tab chat puts its session in the Trash instead of leaving it open under Code › Chats', async () => {
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'From the Chat tab' });
    const conversation = await call<{ id: string }>('POST', '/v1/conversations', { title: 'Chat' });
    await chatDb(t.handle.db)
      .updateTable('chat_conversations')
      .set({ agent_session_id: chat.id })
      .where('id', '=', conversation.id)
      .execute();
    const chats = async () =>
      (await call<ListProjectlessChatsResult>('GET', '/v1/code/chats')).chats.map((one) => one.id);
    expect(await chats()).toContain(chat.id);
    await call('DELETE', `/v1/conversations/${conversation.id}`);
    expect(await chats()).not.toContain(chat.id);
    expect((await shelf('trash')).map((entry) => entry.session.id)).toContain(chat.id);
  });
});
