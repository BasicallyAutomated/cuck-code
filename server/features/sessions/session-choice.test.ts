/**
 * A session's model and effort on the server (2026-11-25; migration 0011, ./choice.ts), so every device opens the session with the
 * person's choice: a new session starts with none (null: the defaults), `updateCodeSession` sets them, the session's
 * own read and the project's list return them, and a fork copies them. LOCAL mode (SQLite) through the real routes.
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
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { reply } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');

/** Answers "Done." at once. */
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

describe('a session’s model and effort (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-session-choice-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () => Promise.resolve({ host: createMemoryToolHost({ files: {} }), dispose: () => Promise.resolve() }),
    });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Local', source: { kind: 'empty' } }))
      .id;
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }

  const start = () =>
    call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, { toolHost: 'server', permissionMode: 'ask' });

  it('starts with no pick, keeps what is set, and returns it on the read and the list', async () => {
    const session = await start();
    expect(session).toMatchObject({ modelId: null, effort: null });
    const updated = await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, {
      modelId: 'auto',
      effort: 'high',
    });
    expect(updated).toMatchObject({ modelId: 'auto', effort: 'high' });
    // One field at a time: the other stays.
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { modelId: 'anthropic/claude-opus-5-5' });
    const read = await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`);
    expect(read).toMatchObject({ modelId: 'anthropic/claude-opus-5-5', effort: 'high' });
    const listed = await call<CursorPage<CodeSession>>('GET', `/v1/code/projects/${projectId}/sessions?limit=50`);
    expect(listed.data.find((row) => row.id === session.id)).toMatchObject({
      modelId: 'anthropic/claude-opus-5-5',
      effort: 'high',
    });
    // Back to the defaults.
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { modelId: null, effort: null });
    expect(await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`)).toMatchObject({
      modelId: null,
      effort: null,
    });
    // Extra high is kept and read back (migration 0014: the old column's check held four levels only).
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { effort: 'xhigh' });
    expect(await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`)).toMatchObject({ effort: 'xhigh' });
    // An effort that does not exist is refused.
    await call('PATCH', `/v1/code/sessions/${session.id}`, { effort: 'extreme' }, 400);
  });

  it('keeps effort none (no thinking) and reads it back; another effort clears it', async () => {
    // 2026-12-11 — none is a chat's own choice too.
    const session = await start();
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { effort: 'none' });
    expect(await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`)).toMatchObject({ effort: 'none' });
    const listed = await call<CursorPage<CodeSession>>('GET', `/v1/code/projects/${projectId}/sessions?limit=50`);
    expect(listed.data.find((row) => row.id === session.id)).toMatchObject({ effort: 'none' });
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { effort: 'low' });
    expect(await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`)).toMatchObject({ effort: 'low' });
  });

  it('a new session starts from the defaults, and a fork copies its source’s choice', async () => {
    const source = await start();
    await call<CodeSession>('PATCH', `/v1/code/sessions/${source.id}`, { modelId: 'auto', effort: 'max' });
    const principal = await localPrincipal(t.handle.db, new Date());
    const events: unknown[] = [];
    for await (const event of reply(
      t.built.services,
      principal,
      source.id,
      'r-1',
      'hello',
      new AbortController().signal,
    ))
      events.push(event);
    expect(events.length).toBeGreaterThan(0);
    const history = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${source.id}/messages?limit=50`);
    const turn = history.data.find((message) => message.role === 'assistant');
    expect(turn).toBeDefined();
    const fork = await call<CodeSessionFork>('POST', `/v1/code/sessions/${source.id}/forks`, {
      turnId: turn?.id,
      stepIndex: null,
    });
    expect(await call<CodeSession>('GET', `/v1/code/sessions/${fork.sessionId}`)).toMatchObject({
      modelId: 'auto',
      effort: 'max',
    });
    expect(await start()).toMatchObject({ modelId: null, effort: null });
  });
});
