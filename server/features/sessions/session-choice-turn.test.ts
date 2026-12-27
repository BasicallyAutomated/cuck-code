/**
 * A turn runs on the model the person saved on the session (apphost, 2026-11-25, one session: the session
 * held `openai/qwen3.8-27b`, but local mode's send carried no model, so every step ran the chain's
 * `fireworks/glm-5p3`). The message's own model wins; a field it leaves out is the session's saved one (./choice.ts ›
 * savedChoiceOver); with neither, the defaults as before. LOCAL mode (SQLite), the real turn engine, a stand-in model
 * that records what each call asked for.
 *
 * Negative control: a session with no saved pick and a message with none runs on the defaults (no model named), which
 * is what every turn got before the fallback (mutant run by hand: without `savedChoiceOver` the first case fails).
 */
import type { EffortRequest, ModelPort } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession, CursorPage, Message } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { reply } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const QWEN = 'openai/qwen3.8-27b';

const asked: { readonly modelId: string | null; readonly effort?: string }[] = [];

/** Records the call's model and effort, and answers "Done." as that model. */
const model: ModelPort = {
  // eslint-disable-next-line @typescript-eslint/require-await -- the port is an async generator; this one never waits
  async *stream(sent) {
    // The loop sends an `EffortRequest` (the port's contract has no effort field yet).
    const request: EffortRequest = sent;
    asked.push({
      modelId: request.modelId,
      ...(request.effort === undefined || request.effort === null ? {} : { effort: request.effort }),
    });
    yield { type: 'text.delta', text: 'Done.' };
    yield {
      type: 'done',
      stopReason: 'end_turn',
      modelId: request.modelId ?? 'default-model',
      tier: 'standard',
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      hops: [],
    };
  },
};

describe('a turn and the session’s saved model (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-session-choice-turn-'));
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

  /** One turn with what the message names (nothing: `{}`), and what its calls asked for. */
  async function turn(sessionId: string, choice: { modelId?: string; effort?: 'low' | 'high' } = {}) {
    asked.length = 0;
    const principal = await localPrincipal(t.handle.db, new Date());
    for await (const _event of reply(
      t.built.services,
      principal,
      sessionId,
      `r-${String(Math.random())}`,
      'hello',
      new AbortController().signal,
      0,
      choice,
    )) {
      // drained
    }
    return [...asked];
  }

  it('a message with no model runs on the session’s saved one, and the reply says which model ran', async () => {
    const session = await start();
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { modelId: QWEN, effort: 'high' });
    const calls = await turn(session.id);
    expect(calls.length).toBeGreaterThan(0);
    for (const request of calls) expect(request).toEqual({ modelId: QWEN, effort: 'high' });
    const history = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${session.id}/messages?limit=50`);
    expect(history.data.find((message) => message.role === 'assistant')?.model).toBe(QWEN);
  });

  it('a model the message names wins over the saved one, field by field', async () => {
    const session = await start();
    await call<CodeSession>('PATCH', `/v1/code/sessions/${session.id}`, { modelId: QWEN, effort: 'high' });
    const calls = await turn(session.id, { modelId: 'anthropic/claude-sonnet-5-5' });
    expect(calls.length).toBeGreaterThan(0);
    for (const request of calls) expect(request).toEqual({ modelId: 'anthropic/claude-sonnet-5-5', effort: 'high' });
    const low = await turn(session.id, { effort: 'low' });
    for (const request of low) expect(request).toEqual({ modelId: QWEN, effort: 'low' });
  });

  it('negative control: no saved pick and none in the message runs on the defaults', async () => {
    const session = await start();
    const calls = await turn(session.id);
    expect(calls.length).toBeGreaterThan(0);
    for (const request of calls) expect(request.modelId).not.toBe(QWEN);
    expect(calls[0]?.effort).toBeUndefined();
  });
});
