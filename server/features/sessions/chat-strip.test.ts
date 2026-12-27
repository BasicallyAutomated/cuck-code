/**
 * The chat strip (./chat-strip.ts, migration 0020) through the real routes, in LOCAL mode (SQLite): a reply that ends
 * lights the session's dot, `markCodeSessionSeen` clears it and only a later reply lights it again; a rename does not;
 * running chats lead, then chats waiting on the person, then the newest activity; chats across projects and
 * projectless ones are listed, closed ones are not; pages continue by cursor; the list reads no turn.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeChatStripEntry,
  CodeSession,
  ListCodeChatStripResult,
  MarkCodeSessionSeenResult,
} from '../../../src/api/contract/index.ts';
import { localPrincipal } from '../auth/local.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { ownerOf } from './service.ts';
import { pgSessionStore } from './store.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('the chat strip (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let alpha: string;
  let beta: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-chat-strip-'));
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
  const strip = (query = '') => call<ListCodeChatStripResult>('GET', `/v1/code/chat-strip${query}`);
  const entry = async (id: string): Promise<CodeChatStripEntry | undefined> =>
    (await strip('?limit=100')).chats.find((one) => one.sessionId === id);
  const seen = (id: string) => call<MarkCodeSessionSeenResult>('POST', `/v1/code/sessions/${id}/seen`);
  const store = async () =>
    pgSessionStore({
      services: t.built.services,
      owner: ownerOf(await localPrincipal(t.handle.db, t.now())),
      newId: randomUUID,
    });
  /** A reply of the session ends now (the clock moves first, so every step has its own instant). */
  const replyEnds = async (sessionId: string, status: 'done' | 'failed' = 'done'): Promise<void> => {
    t.advance(1000);
    await (
      await store()
    ).saveTurn({
      id: randomUUID(),
      sessionId,
      status,
      input: 'hello',
      steps: [],
      startedAt: t.now().getTime() - 500,
      endedAt: t.now().getTime(),
      error: null,
    });
  };

  it('a new session has no dot; a reply that ends lights it; seen clears it until the next reply', async () => {
    const session = await start(alpha, 'dot');
    expect(await entry(session.id)).toMatchObject({ unseen: false, status: 'idle', projectName: 'Alpha' });

    await replyEnds(session.id);
    expect((await entry(session.id))?.unseen).toBe(true);

    t.advance(1000);
    const marked = await seen(session.id);
    expect(marked.sessionId).toBe(session.id);
    expect((await entry(session.id))?.unseen).toBe(false);
    // Seen twice is still seen.
    await seen(session.id);
    expect((await entry(session.id))?.unseen).toBe(false);

    // A rename is no reply: no dot.
    t.advance(1000);
    await call('PATCH', `/v1/code/sessions/${session.id}`, { title: 'dot renamed' });
    expect(await entry(session.id)).toMatchObject({ unseen: false, title: 'dot renamed' });

    // The next reply (a failed one too) lights it again.
    await replyEnds(session.id, 'failed');
    expect((await entry(session.id))?.unseen).toBe(true);
  });

  it('a running turn is no news until it ends', async () => {
    const session = await start(alpha, 'still running');
    t.advance(1000);
    await seen(session.id);
    t.advance(1000);
    const turnId = randomUUID();
    const turn = {
      id: turnId,
      sessionId: session.id,
      status: 'running' as const,
      input: 'go',
      steps: [],
      startedAt: t.now().getTime(),
      endedAt: null,
      error: null,
    };
    await (await store()).saveTurn(turn);
    expect((await entry(session.id))?.unseen).toBe(false);
    t.advance(1000);
    await (await store()).saveTurn({ ...turn, status: 'done', endedAt: t.now().getTime() });
    expect((await entry(session.id))?.unseen).toBe(true);
  });

  it('orders running chats first, then those waiting on the person, then the newest activity', async () => {
    const old = await start(beta, 'old idle');
    await replyEnds(old.id);
    const waiting = await start(beta, 'waits on me');
    const running = await start(alpha, 'working');
    const newest = await start(alpha, 'newest idle');
    await replyEnds(newest.id);
    const chat = await call<CodeSession>('POST', '/v1/code/chats', { title: 'a projectless chat' });
    await replyEnds(chat.id);
    const sessions = await store();
    await sessions.updateSession(running.id, { status: 'running' });
    await sessions.updateSession(waiting.id, { status: 'waiting' });

    const listed = await strip('?limit=100');
    const titles = listed.chats.map((one) => one.title);
    expect(titles[0]).toBe('working');
    expect(titles[1]).toBe('waits on me');
    expect(listed.chats.slice(0, 2).map((one) => one.status)).toEqual(['running', 'waiting']);
    // Then the newest activity first: the chat's reply ended last, then "newest idle", and "old idle" after them.
    const rest = titles.slice(2);
    expect(rest.indexOf('a projectless chat')).toBeLessThan(rest.indexOf('newest idle'));
    expect(rest.indexOf('newest idle')).toBeLessThan(rest.indexOf('old idle'));
    const projectless = listed.chats.find((one) => one.sessionId === chat.id);
    expect(projectless).toMatchObject({ projectless: true, projectName: null });
    expect(listed.total).toBe(listed.chats.length);

    // A closed chat leaves the strip.
    await call('PATCH', `/v1/code/sessions/${old.id}`, { status: 'closed' });
    expect(await entry(old.id)).toBeUndefined();
    await sessions.updateSession(running.id, { status: 'idle' });
    await sessions.updateSession(waiting.id, { status: 'idle' });
  });

  it('pages by cursor: every open chat exactly once, the newest first, live ones on the first page', async () => {
    const all = await strip('?limit=100');
    const seenIds: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: ListCodeChatStripResult = await strip(
        `?limit=2${cursor === null ? '' : `&before=${encodeURIComponent(cursor)}`}`,
      );
      expect(page.chats.length).toBeLessThanOrEqual(2);
      seenIds.push(...page.chats.map((one) => one.sessionId));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null && pages < 50);
    expect(seenIds).toEqual(all.chats.map((one) => one.sessionId));
    expect(new Set(seenIds).size).toBe(all.total);
    await call('GET', '/v1/code/chat-strip?limit=0', undefined, 400);
    await call('GET', '/v1/code/chat-strip?before=nope', undefined, 400);
  });

  it('keeps every live chat on the first page, even past the limit, and pages the rest after them', async () => {
    const sessions = await store();
    const live = [await start(beta, 'live one'), await start(beta, 'live two'), await start(beta, 'live three')];
    for (const one of live) await sessions.updateSession(one.id, { status: 'running' });
    const first = await strip('?limit=2');
    expect(first.chats.slice(0, 3).map((one) => one.status)).toEqual(['running', 'running', 'running']);
    expect(first.chats).toHaveLength(3);
    expect(first.nextCursor).not.toBeNull();
    const second = await strip(`?limit=2&before=${encodeURIComponent(first.nextCursor ?? '')}`);
    expect(second.chats).toHaveLength(2);
    expect(second.chats.every((one) => one.status === 'idle')).toBe(true);
    for (const one of live) await sessions.updateSession(one.id, { status: 'idle' });
  });

  it('marks only a session of the person’s own', async () => {
    await call('POST', `/v1/code/sessions/${randomUUID()}/seen`, undefined, 404);
    await call('POST', '/v1/code/sessions/not-a-uuid/seen', undefined, 404);
  });
});
