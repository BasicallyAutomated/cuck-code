/**
 * The coordination room in LOCAL mode (L.7, A2.41: rooms per project), on SQLite with the local app's modules and its
 * one person: posts get a growing `seq` (SQLite's autoincrement key, ./migrations/0002_local_room_posts.sql), each
 * project has its own room and the app one of its own, a claim holds in its room until it is released,
 * a lead must be an agent in the room, and older posts page by cursor. The room's rules on
 * The old hosted database (row-level security, other people) are ./room.test.ts.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RoomPostResult, RoomView } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';

const TOKEN = 'local-room-token-0123456789abcdef0123456789';

describe('coordination room (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let a = '';
  let b = '';
  const call = async <T>(method: string, url: string, body?: unknown, status = 200): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  };
  const project = async (name: string) =>
    (await call<{ id: string }>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).id;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-room-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    a = await project('Room A');
    b = await project('Room B');
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('keeps one room per project, and the app room apart from both', async () => {
    await call('POST', `/v1/code/projects/${a}/room/posts`, { scope: 'project', kind: 'text', text: 'in A' });
    await call('POST', `/v1/code/projects/${a}/room/posts`, { scope: 'org', kind: 'text', text: 'for everyone' });
    const roomA = await call<RoomView>('GET', `/v1/code/projects/${a}/room`);
    const roomB = await call<RoomView>('GET', `/v1/code/projects/${b}/room`);
    const app = await call<RoomView>('GET', `/v1/code/projects/${b}/room?scope=org`);
    expect(roomA.posts.map((post) => post.text)).toEqual(['in A']);
    expect(roomB.posts).toEqual([]);
    expect(app.posts.map((post) => post.text)).toEqual(['for everyone']);
  });

  it('a claim holds its machine in its room until released', async () => {
    const machine = { kind: 'machine', name: 'vega' } as const;
    const first = await call<RoomPostResult>('POST', `/v1/code/projects/${a}/room/posts`, {
      scope: 'project',
      kind: 'claim',
      resource: machine,
      minutes: 30,
    });
    expect(first.post?.state).toBe('active');
    const claimId = first.post?.id ?? '';
    expect((await call<RoomView>('GET', `/v1/code/projects/${a}/room`)).holding.map((post) => post.id)).toEqual([
      claimId,
    ]);
    expect((await call<RoomView>('GET', `/v1/code/projects/${b}/room`)).holding).toEqual([]);
    await call('POST', `/v1/code/projects/${a}/room/claims/${claimId}/release`, { scope: 'project' });
    const after = await call<RoomView>('GET', `/v1/code/projects/${a}/room`);
    expect(after.holding).toEqual([]);
    expect(after.posts.find((post) => post.id === claimId)?.state).toBe('released');
  });

  it('pages older posts by cursor in seq order', async () => {
    for (let index = 0; index < 5; index += 1)
      await call('POST', `/v1/code/projects/${b}/room/posts`, {
        scope: 'project',
        kind: 'text',
        text: `n${String(index)}`,
      });
    const page = await call<RoomView>('GET', `/v1/code/projects/${b}/room?limit=3`);
    expect(page.posts.map((post) => post.text)).toEqual(['n2', 'n3', 'n4']);
    expect(page.olderCursor).not.toBeNull();
    const older = await call<RoomView>(
      'GET',
      `/v1/code/projects/${b}/room?limit=3&before=${encodeURIComponent(page.olderCursor ?? '')}`,
    );
    expect(older.posts.map((post) => post.text).slice(-2)).toEqual(['n0', 'n1']);
  });

  it('a lead must be an agent in the room; clearing it always works', async () => {
    const session = await call<{ id: string }>('POST', `/v1/code/projects/${a}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    // A session that never replied has not joined the room: it cannot lead it.
    await call('PUT', `/v1/code/projects/${a}/room/lead`, { scope: 'project', sessionId: session.id }, 404);
    const cleared = await call<RoomView>('PUT', `/v1/code/projects/${a}/room/lead`, {
      scope: 'project',
      sessionId: null,
    });
    expect(cleared.lead).toBeNull();
  });
});
