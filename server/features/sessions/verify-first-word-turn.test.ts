/**
 * A person's own chat on a model that never starts answering (issues 2026-12-15 person-chat-no-first-word-timeout):
 * a call to the local Qwen gateway hung about fifteen minutes with no word. Workers got a bound in 06eb56a93; a
 * person's turn had none. On the real engine in local mode (SQLite), every model call through the billing router
 * (`tenantModelPort`) over a stand-in vendor per account key, the bound shortened for the test:
 *
 *  - Qwen picked, its server silent: the reply ends `failed` (`model_unavailable`), its words name the model and say it
 *    did not start answering, and nothing else is called in its place;
 *  - the server says it is loading the model (its own wait, bounded by its provider): the reply waits it out past the
 *    first-word bound and completes.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { AiAccount, CodeSession, CursorPage, Message } from '../../../src/api/contract/index.ts';
import type { ModelEvent, ModelProvider, ModelRequest } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionChoice } from './choice.ts';
import { setSessionHosting, tenantModelPort } from './hosting.ts';
import { reply } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const QWEN = 'openai/qwen3.8-27b';
const BASE = 'http://10.20.12.141:8000/v1';
const LOCAL_KEY = `llg-${'q'.repeat(40)}`;
const FIREWORKS_KEY = `fw_${'f'.repeat(40)}`;
/** The first-word bound, shortened for the test (5 min in the app). */
const BOUND_MS = 300;

/** Every call the stand-ins got, and what the local one does next. */
const calls: string[] = [];
let localScript: ('silent' | 'loading' | 'answer')[] = [];

/** Resolves after `ms`, or rejects as soon as `signal` aborts (a fetch the caller gave up on). */
const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new Error('aborted'));
      },
      { once: true },
    );
  });

const providerFor = (options: { readonly secret: { reveal(): string } | null }) => {
  const local = options.secret?.reveal() === LOCAL_KEY;
  const provider: ModelProvider = {
    id: 'stand-in',
    async *stream(request: ModelRequest): AsyncGenerator<ModelEvent> {
      calls.push(local ? 'local' : 'fireworks');
      const step = local ? (localScript.shift() ?? 'answer') : 'answer';
      // A server that never answers: the request hangs until the caller gives up on it.
      if (step === 'silent') await wait(60_000, request.signal);
      if (step === 'loading') {
        yield { type: 'status', status: 'model-starting' };
        await wait(BOUND_MS * 3, request.signal);
      }
      yield { type: 'text', text: local ? 'Qwen answered.' : 'GLM answered.' };
      yield { type: 'usage', inputTokens: 10, outputTokens: 2 };
      yield { type: 'done', reason: 'stop' };
    },
  };
  return Promise.resolve(provider) as never;
};

describe('a person’s turn on a model that never starts answering (local mode, the real engine)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-first-word-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: (principal) => tenantModelPort(t.built.services, principal, { providerFor, firstWordMs: BOUND_MS }),
      toolHost: () =>
        Promise.resolve({
          host: createMemoryToolHost({ files: { 'a.md': 'hello\n' } }),
          dispose: () => Promise.resolve(),
        }),
    });
    const qwen = await call<AiAccount>('POST', '/v1/ai-accounts', {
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
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Quiet', source: { kind: 'empty' } }))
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

  /** Runs one reply (given up on after 8 s: a hang); answers the reply as the session's messages read it after. */
  async function runTurn(sessionId: string): Promise<Message> {
    const principal = await localPrincipal(t.handle.db, new Date());
    for await (const _event of reply(
      t.built.services,
      principal,
      sessionId,
      randomUUID(),
      'read a.md',
      AbortSignal.timeout(8_000),
    )) {
      // drained
    }
    for (let i = 0; i < 500; i += 1) {
      const messages = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`);
      const last = messages.data.at(-1);
      if (last?.role === 'assistant' && last.status !== 'streaming') return last;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('the turn did not end');
  }

  it('Qwen picked, its server silent: the reply ends failed naming the model, and nothing else is called', async () => {
    localScript = ['silent'];
    const made = await session(QWEN);
    const before = calls.length;
    const message = await runTurn(made.id);
    expect(message.content).toContain("Qwen3.8 27B (local) couldn't answer: the server at 10.20.12.141:8000 did not");
    expect(message.content).toContain('start answering');
    expect(message.status).toBe('error');
    expect(message.error?.code).toBe('model_unavailable');
    expect(calls.slice(before)).toEqual(['local']);
  }, 20_000);

  it('a server loading its model is waited out past the first-word bound (its provider bounds that wait)', async () => {
    localScript = ['loading'];
    const made = await session(QWEN);
    const before = calls.length;
    const message = await runTurn(made.id);
    expect(message.content).toContain('Qwen answered.');
    expect(message.status).toBe('complete');
    expect(calls.slice(before)).toEqual(['local']);
  }, 20_000);
});
