/**
 * Pinned sessions (2026-11-25;
 * migration 0012, ./pins.ts): `updateCodeSession { pinned }` pins and unpins, the session's read and lists return
 * `pinnedAt`, a project's list and the projectless chats list pinned sessions first (the newest pin first), and
 * `listPinnedCodeSessions` lists them across projects with each project's name. Closing a session unpins it. LOCAL
 * mode (SQLite) through the real routes.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeSession,
  CursorPage,
  ListPinnedCodeSessionsResult,
  ListProjectlessChatsResult,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('pinned sessions (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let alpha: string;
  let beta: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-session-pins-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const create = (name: string) =>
      call<{ id: string }>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } });
    alpha = (await create('Alpha')).id;
    beta = (await create('Beta')).id;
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

  const start = (projectId: string, title: string) =>
    call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
      title,
    });
  const pin = async (id: string, pinned: boolean): Promise<CodeSession> => {
    // Pins a few milliseconds apart, so "the newest pin first" has one answer.
    await delay(5);
    return call<CodeSession>('PATCH', `/v1/code/sessions/${id}`, { pinned });
  };
  const listOf = async (projectId: string): Promise<readonly string[]> =>
    (await call<CursorPage<CodeSession>>('GET', `/v1/code/projects/${projectId}/sessions?limit=50`)).data.map(
      (one) => one.title,
    );
  const pinnedList = () => call<ListPinnedCodeSessionsResult>('GET', '/v1/code/sessions/pinned');

  it('pins and unpins, and returns the pin on the read and the list', async () => {
    const session = await start(alpha, 'one');
    expect(session.pinnedAt).toBeNull();
    const pinned = await pin(session.id, true);
    expect(pinned.pinnedAt).toEqual(expect.any(String));
    // Pinning again keeps the pin's time (it does not jump the others).
    expect((await pin(session.id, true)).pinnedAt).toBe(pinned.pinnedAt);
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`)).pinnedAt).toBe(pinned.pinnedAt);
    const listed = await call<CursorPage<CodeSession>>('GET', `/v1/code/projects/${alpha}/sessions?limit=50`);
    expect(listed.data.find((one) => one.id === session.id)?.pinnedAt).toBe(pinned.pinnedAt);
    expect((await pin(session.id, false)).pinnedAt).toBeNull();
    expect((await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`)).pinnedAt).toBeNull();
    // Not a boolean: refused.
    await call('PATCH', `/v1/code/sessions/${session.id}`, { pinned: 'yes' }, 400);
  });

  it('lists pinned sessions first in a project, the newest pin first', async () => {
    const older = await start(beta, 'older');
    const middle = await start(beta, 'middle');
    await start(beta, 'newest');
    // Unpinned: newest first.
    expect(await listOf(beta)).toEqual(['newest', 'middle', 'older']);
    await pin(older.id, true);
    await pin(middle.id, true);
    // Pinned first (the newest pin: middle), then the rest in the usual order.
    expect(await listOf(beta)).toEqual(['middle', 'older', 'newest']);
    await pin(middle.id, false);
    expect(await listOf(beta)).toEqual(['older', 'newest', 'middle']);
    await pin(older.id, false);
  });

  it('lists pinned sessions across projects and chats, with each project’s name, until they are closed', async () => {
    const before = (await pinnedList()).sessions.length;
    expect(before).toBe(0);
    const inAlpha = await start(alpha, 'alpha work');
    const inBeta = await start(beta, 'beta work');
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'a chat' });
    await start(alpha, 'not pinned');
    await pin(inAlpha.id, true);
    await pin(chat.id, true);
    await pin(inBeta.id, true);
    const listed = await pinnedList();
    expect(listed.sessions.map(({ session, projectName }) => [session.title, projectName])).toEqual([
      ['beta work', 'Beta'],
      ['a chat', null],
      ['alpha work', 'Alpha'],
    ]);
    expect(listed.sessions[1]?.session.projectless).toBe(true);
    expect(listed.sessions.every(({ session }) => typeof session.pinnedAt === 'string')).toBe(true);

    // The chats list puts a pinned chat first too.
    await call<CodeSession>('POST', '/v1/code/chats', { title: 'a newer chat' });
    const chats = await call<ListProjectlessChatsResult>('GET', '/v1/code/chats');
    expect(chats.chats.map((one) => one.title)).toEqual(['a chat', 'a newer chat']);

    // Closing a session is being done with it: it leaves the Pinned section, and its pin goes.
    const closed = await call<CodeSession>('PATCH', `/v1/code/sessions/${inBeta.id}`, { status: 'closed' });
    expect(closed.pinnedAt).toBeNull();
    expect((await pinnedList()).sessions.map(({ session }) => session.title)).toEqual(['a chat', 'alpha work']);
    // Unpinned: gone from it.
    await pin(chat.id, false);
    expect((await pinnedList()).sessions.map(({ session }) => session.title)).toEqual(['alpha work']);
  });
});
