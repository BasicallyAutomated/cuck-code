/**
 * Proof (backlog `account-picks-follow-fork-and-codex`): forking a chat copies its per-platform API account picks to the
 * fork (the fork answers on the same keys its source did), and changing the fork's picks never changes the source's.
 */
import type { ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, CodeSessionFork, CursorPage, Message } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { sessionAccountPicksOf, writePick } from './account-pick-store.ts';
import { setSessionHosting } from './hosting.ts';
import { reply } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const owner = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID };

const model: ModelPort = {
  // eslint-disable-next-line @typescript-eslint/require-await -- the port is an async generator; this one never waits
  async *stream() {
    yield { type: 'text.delta', text: 'Done.' };
    yield {
      type: 'done',
      stopReason: 'end_turn',
      modelId: 'scripted',
      tier: 'standard',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      hops: [],
    };
  },
};

describe('a fork keeps its source’s account picks', () => {
  let t: TestServer;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-picks-fork-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  }

  it('copies every harness’s picks, and the two chats’ picks are then separate', async () => {
    const project = (
      await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Forks', source: { kind: 'empty' } })
    ).id;
    const source = await call<CodeSession>('POST', `/v1/code/projects/${project}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const services = t.built.services;
    await writePick(services, owner, source.id, { harness: 'cuck-code', vendor: 'fireworks', accountId: 'acc-a' });
    await writePick(services, owner, source.id, {
      harness: 'opencode',
      vendor: 'openai-compatible',
      accountId: 'acc-b',
    });
    await writePick(services, owner, source.id, { harness: 'codex', vendor: 'openai-compatible', accountId: 'acc-c' });
    const principal = await localPrincipal(t.handle.db, new Date());
    const events: unknown[] = [];
    for await (const event of reply(services, principal, source.id, 'r-1', 'hello', new AbortController().signal))
      events.push(event);
    const history = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${source.id}/messages?limit=50`);
    const turn = history.data.find((message) => message.role === 'assistant');
    const fork = await call<CodeSessionFork>('POST', `/v1/code/sessions/${source.id}/forks`, {
      turnId: turn?.id,
      stepIndex: null,
    });
    const expected = {
      'cuck-code': { fireworks: 'acc-a' },
      opencode: { 'openai-compatible': 'acc-b' },
      codex: { 'openai-compatible': 'acc-c' },
    };
    expect(await sessionAccountPicksOf(services, owner, fork.sessionId)).toEqual(expected);
    await writePick(services, owner, fork.sessionId, { harness: 'cuck-code', vendor: 'fireworks', accountId: null });
    expect((await sessionAccountPicksOf(services, owner, source.id))['cuck-code']).toEqual({ fireworks: 'acc-a' });
  });
});
