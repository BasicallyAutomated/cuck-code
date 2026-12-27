/**
 * verify-worker-named-model. Reported 2026-12-14 (one room, worker-model-silently-rerouted): four coder workers
 * started with model "openai/qwen4-35b-a3b" (the start result said so) later reported "anthropic/claude-sonnet-5-5"
 * in wait_for_subagent's progress, again after a re-dispatch. The ledger that day: each of their steps' Qwen calls
 * failed ("unavailable") and the chain's next Standard model, Claude Sonnet, answered in its place, silently.
 *
 * The billing router against the real server and database, with a stand-in vendor per account key: a local account
 * serves Qwen, a Fireworks account serves GLM 5.3 (the chain's next Standard model). The worker's call is built the way
 * the app builds it (../sessions/hosting.ts › `pinnedRequest`, with the crew's answer to "did the parent name this
 * model?").
 *
 *  - a worker on the model its parent named, whose server does not answer, ends with `PickedModelError` said for its
 *    parent, and NOTHING else is called;
 *  - when the named model answers, it answers (nothing changes for a working model);
 *  - negative control: a worker whose model nobody named still falls back across the chain as before.
 */
import { catalogueOf } from '@cuckcode/model-routing';
import type { ModelRequest } from '@cuckcode/agent-runtime';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { ProviderError, type ModelEvent, type ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { pinnedRequest } from '../sessions/hosting.ts';
import { billedStream, type BilledEvent, type BilledRequest, type BillingDeps } from './billing.ts';
import { sealingKey } from './context.ts';
import { PickedModelError } from './picked-model.ts';
import type { AccountsEnv, Actor } from './service.ts';

const QWEN = 'openai/qwen3.8-27b';
const GLM = 'fireworks/glm-5p3';
const BASE = 'http://10.20.12.141:8000/v1';
const FIREWORKS_KEY = `fw_${'f'.repeat(40)}`;

describe('verify-worker-named-model', () => {
  let t: TestServer;
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
  const calls: string[] = [];
  /** Whether the local server answers. */
  let localDown = true;

  const providerFor: NonNullable<BillingDeps['providerFor']> = (options) => {
    const name = options.secret?.reveal() === FIREWORKS_KEY ? 'fireworks' : 'local';
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request): AsyncGenerator<ModelEvent> {
        calls.push(`${name}:${request.model}`);
        if (name === 'local' && localDown) throw new ProviderError('unavailable', 'fetch failed: headers timeout');
        yield { type: 'text', text: 'hello' };
        yield { type: 'usage', inputTokens: 10, outputTokens: 2 };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };

  let project = '';
  beforeAll(async () => {
    t = await testServer();
    const http = async <T>(method: string, url: string, body: unknown): Promise<T> => {
      const response = await t.request(method, url, { token: '', body });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    };
    project = randomUUID();
    const local = await http<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'buildbox local models',
      vendor: 'local',
      scope: 'organization',
      secret: `llg-local-${'k'.repeat(40)}`,
      baseUrl: BASE,
      serves: [QWEN],
    });
    const fireworks = await http<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'Fireworks',
      vendor: 'fireworks',
      scope: 'organization',
      secret: FIREWORKS_KEY,
      serves: [GLM],
    });
    await http('PUT', '/v1/ai-pools', {
      level: 'project',
      ownerId: project,
      accountIds: [local.id, fireworks.id],
      borrowFrom: null,
    });
  });
  afterAll(async () => {
    await t.close();
  });

  const env = (): AccountsEnv => ({ db: t.handle.db, key: sealingKey(t.built.services), now: () => t.now() });

  /** A worker's own step on Qwen, billed as the app bills it; `named`: the crew says its parent named Qwen. */
  async function workerStep(named: boolean): Promise<{ events: BilledEvent[]; error: unknown; calls: string[] }> {
    const signal = new AbortController().signal;
    const request: ModelRequest = {
      ledger: { kind: 'subagent', projectId: project, sessionId: 'parent', subagentId: 'worker' },
      tier: { tier: 'standard', reason: 'Qwen: named by the parent' },
      modelId: QWEN,
      system: '',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'do the task' }] }],
      tools: [],
      signal,
    };
    const billed: BilledRequest = {
      role: 'coder',
      projectId: project,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'do the task' }] }],
      maxOutputTokens: 100,
      signal,
    };
    const asked = pinnedRequest(
      request,
      billed,
      () => named,
      (subagentId, modelId) => named && subagentId === 'worker' && modelId === QWEN,
    );
    const before = calls.length;
    const events: BilledEvent[] = [];
    let error: unknown = null;
    try {
      for await (const event of billedStream({ env: env(), actor, providerFor, catalogue: catalogueOf() }, asked))
        events.push(event);
    } catch (caught) {
      error = caught;
    }
    return { events, error, calls: calls.slice(before) };
  }
  const billedOf = (events: readonly BilledEvent[]) => events.find((event) => event.type === 'billed');

  it('a worker on the model its parent named ends with why when it cannot answer, and nothing else answers', async () => {
    localDown = true;
    const { events, error, calls: made } = await workerStep(true);
    expect(made).toEqual(['local:qwen3.8-27b']);
    expect(billedOf(events)).toBeUndefined();
    expect(error).toBeInstanceOf(PickedModelError);
    const failure = error as PickedModelError;
    expect(failure.by).toBe('parent');
    expect(failure.reason).toBe('unreachable');
    expect(failure.message).toBe(
      "Qwen3.8 27B (local) couldn't answer: the server at 10.20.12.141:8000 didn't answer. Nothing else answered " +
        'in its place: this worker runs only on the model its parent named. Start the worker again on another ' +
        'model, or ask the person to fix the account in Settings › AI accounts.',
    );
  });

  it('the named model answers when it can', async () => {
    localDown = false;
    const { events, error, calls: made } = await workerStep(true);
    expect(error).toBeNull();
    expect(made).toEqual(['local:qwen3.8-27b']);
    expect(billedOf(events)).toMatchObject({ modelId: QWEN });
  });

  it('negative control: a worker whose model nobody named falls back across the chain as before', async () => {
    localDown = true;
    const { events, error, calls: made } = await workerStep(false);
    expect(error).toBeNull();
    expect(made).toEqual(['local:qwen3.8-27b', 'fireworks:accounts/fireworks/models/glm-5p3']);
    expect(billedOf(events)).toMatchObject({ modelId: GLM });
  });
});
