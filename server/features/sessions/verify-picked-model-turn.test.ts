/**
 * A turn on the person's picked model (2026-11-25), on the real engine in local mode (SQLite), every model call through the billing router
 * (`tenantModelPort`) over a stand-in vendor per account key.
 *
 *  - Qwen picked, its account held: the reply ends `failed` (`model_unavailable`), its text says why and that nothing
 *    else answered, and the Fireworks key behind it (GLM 5.3, the chain's next model) is never called;
 *  - Qwen picked, it answers a first step and its vendor refuses the second: the turn ends the same way, the first
 *    step and its tool call kept;
 *  - no pick: the same held account, and the chain's GLM answers (the turn completes), as before.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { AiAccount, CodeSession, CursorPage, Message, StreamEvent } from '../../../src/api/contract/index.ts';
import { ProviderError, type ModelEvent, type ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { markLimited } from '../accounts/billing.ts';
import { sealingKey } from '../accounts/context.ts';
import { keyHoldUntil } from '../accounts/key-check.ts';
import { setSessionChoice } from './choice.ts';
import { setSessionHosting, tenantModelPort } from './hosting.ts';
import { reply } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const QWEN = 'openai/qwen3.8-27b';
const BASE = 'http://10.20.12.141:8000/v1';
const LOCAL_KEY = `llg-${'q'.repeat(40)}`;
const FIREWORKS_KEY = `fw_${'f'.repeat(40)}`;

/** Every call the stand-ins got (`local` / `fireworks`), and what the local one does next. */
const calls: string[] = [];
let localScript: ('tool' | 'refuse' | 'answer')[] = [];

const providerFor = (options: { readonly secret: { reveal(): string } | null }) => {
  const local = options.secret?.reveal() === LOCAL_KEY;
  const provider: ModelProvider = {
    id: 'stand-in',
    // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
    async *stream(): AsyncGenerator<ModelEvent> {
      calls.push(local ? 'local' : 'fireworks');
      const step = local ? (localScript.shift() ?? 'answer') : 'answer';
      if (step === 'refuse')
        throw new ProviderError('bad_request', 'HTTP 400 {"error":"context too long"}', {
          evidence: { status: 400, message: '{"error":"context too long"}' },
        });
      if (step === 'tool') {
        yield {
          type: 'tool_call',
          id: `c-${randomUUID()}`,
          name: 'read_file',
          input: JSON.stringify({ path: 'a.md' }),
        };
        yield { type: 'usage', inputTokens: 10, outputTokens: 2 };
        yield { type: 'done', reason: 'tool_calls' };
        return;
      }
      yield { type: 'text', text: local ? 'Qwen answered.' : 'GLM answered.' };
      yield { type: 'usage', inputTokens: 10, outputTokens: 2 };
      yield { type: 'done', reason: 'stop' };
    },
  };
  return Promise.resolve(provider) as never;
};

describe('a turn on the picked model (local mode, the real engine)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let qwen: AiAccount;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-picked-model-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: (principal) => tenantModelPort(t.built.services, principal, { providerFor }),
      toolHost: () =>
        Promise.resolve({
          host: createMemoryToolHost({ files: { 'a.md': 'hello\n' } }),
          dispose: () => Promise.resolve(),
        }),
    });
    qwen = await call<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'buildbox local models',
      vendor: 'local',
      scope: 'person',
      secret: LOCAL_KEY,
      baseUrl: BASE,
      serves: [QWEN],
    });
    const fireworks = await call<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'Fireworks',
      vendor: 'fireworks',
      scope: 'person',
      secret: FIREWORKS_KEY,
    });
    await call('PUT', '/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [qwen.id, fireworks.id],
      borrowFrom: null,
    });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Pick', source: { kind: 'empty' } }))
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

  async function session(pick: string | null): Promise<CodeSession> {
    const made = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'auto',
    });
    if (pick !== null) await setSessionChoice(t.handle.db, made.id, { modelId: pick });
    return made;
  }

  /** Runs one reply; answers its stream's events and the reply as the session's messages read it after. */
  async function runTurn(sessionId: string): Promise<{ events: StreamEvent[]; message: Message }> {
    const principal = await localPrincipal(t.handle.db, new Date());
    const events: StreamEvent[] = [];
    for await (const event of reply(
      t.built.services,
      principal,
      sessionId,
      randomUUID(),
      'read a.md',
      AbortSignal.timeout(30_000),
    ))
      events.push(event);
    for (let i = 0; i < 200; i += 1) {
      const messages = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`);
      const last = messages.data.at(-1);
      if (last?.role === 'assistant' && last.status !== 'streaming') return { events, message: last };
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the turn did not end');
  }

  const holdQwen = () =>
    markLimited(
      { db: t.handle.db, key: sealingKey(t.built.services), now: () => t.now() },
      qwen.id,
      keyHoldUntil(BASE, t.now()),
      'key-rejected',
    );

  it('Qwen picked, its account held: the reply ends failed, says why, and nothing else is called', async () => {
    await holdQwen();
    const made = await session(QWEN);
    const before = calls.length;
    const { events, message } = await runTurn(made.id);
    expect(calls.slice(before)).toEqual([]);
    const failed = events.find((event) => event.type === 'message.error');
    expect(failed?.type === 'message.error' ? failed.error.code : null).toBe('model_unavailable');
    expect(message.status).toBe('error');
    expect(message.error?.code).toBe('model_unavailable');
    expect(message.content).toContain(
      "Qwen3.8 27B (local) couldn't answer: its account 'buildbox local models' was refused its key at ",
    );
    expect(message.content).toContain('Nothing else answered in its place. Pick another model and press Retry');
    expect(message.content).not.toContain('GLM answered.');
  });

  it('a failure after a step: the turn ends the same way, the work before it kept', async () => {
    await call('PATCH', `/v1/ai-accounts/${qwen.id}`, { secret: LOCAL_KEY }); // lifts the key hold
    localScript = ['tool', 'refuse'];
    const made = await session(QWEN);
    const before = calls.length;
    const { message } = await runTurn(made.id);
    expect(calls.slice(before)).toEqual(['local', 'local']);
    expect(message.status).toBe('error');
    expect(message.error?.code).toBe('model_unavailable');
    expect(message.content).toContain(
      "Qwen3.8 27B (local) couldn't answer: the server at 10.20.12.141:8000 answered with an error (bad_request, " +
        'HTTP 400). Nothing else answered in its place.',
    );
    // The first step's tool call is kept.
    expect(JSON.stringify(message.parts ?? [])).toContain('read_file');
  });

  it('no pick: the chain falls back to GLM 5.3 and the turn completes, as before', async () => {
    await holdQwen();
    const made = await session(null);
    const before = calls.length;
    const { message } = await runTurn(made.id);
    expect(message.status).toBe('complete');
    expect(calls.slice(before)).toContain('fireworks');
    expect(message.content).toContain('GLM answered.');
  });
});
