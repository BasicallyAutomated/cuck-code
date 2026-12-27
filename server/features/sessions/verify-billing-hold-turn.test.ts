/**
 * An account that ran out of credit comes back on the person's word (2026-12-03). On the real engine in local mode
 * (SQLite), every model call through the billing router over a stand-in Fireworks that answers 402, then 200.
 *
 *  - the 402 holds the account for billing, and the reply says which account, why and until when;
 *  - a Retry (the same message again, at once: no wait, no account edit) tries the held account once, gets the answer,
 *    and the hold is gone;
 *  - a second refusal on that try holds it again, for minutes (not the blind hour it was);
 *  - "Check now" (and the reply's Resume account, which calls it) lifts a billing hold too.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { AiAccount, CodeSession, CursorPage, Message } from '../../../src/api/contract/index.ts';
import { ProviderError, type ModelEvent, type ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal, LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { sealingKey } from '../accounts/context.ts';
import type { KeyCheck } from '../accounts/key-check.ts';
import { checkAccountKey } from '../accounts/key-recheck.ts';
import { setSessionChoice } from './choice.ts';
import { setSessionHosting, tenantModelPort } from './hosting.ts';
import { reply } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const GLM_FLASH = 'fireworks/glm-5p3-flash';
const FIREWORKS_KEY = `fw_${'c'.repeat(40)}`;
const LABEL = 'HomeLab Fireworks API';

/** Every call the stand-in Fireworks got, and what it does next ('answer' once the script runs out). */
let calls = 0;
let script: ('out-of-credit' | 'answer')[] = [];

const providerFor = () => {
  const provider: ModelProvider = {
    id: 'stand-in-fireworks',
    // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
    async *stream(): AsyncGenerator<ModelEvent> {
      calls += 1;
      if ((script.shift() ?? 'answer') === 'out-of-credit')
        throw new ProviderError('refused', 'HTTP 402 {"error":"Account is out of credits. Add funds to continue."}', {
          evidence: { status: 402, message: '{"error":"Account is out of credits. Add funds to continue."}' },
        });
      yield { type: 'text', text: 'GLM answered.' };
      yield { type: 'usage', inputTokens: 10, outputTokens: 2 };
      yield { type: 'done', reason: 'stop' };
    },
  };
  return Promise.resolve(provider) as never;
};

describe('an account out of credit comes back on the person’s word (local mode, the real engine)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let fireworks: AiAccount;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-billing-hold-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    setSessionHosting(t.built.services, {
      model: (principal) => tenantModelPort(t.built.services, principal, { providerFor }),
      toolHost: () =>
        Promise.resolve({
          host: createMemoryToolHost({ files: { 'a.md': 'hello\n' } }),
          dispose: () => Promise.resolve(),
        }),
    });
    fireworks = await call<AiAccount>('POST', '/v1/ai-accounts', {
      label: LABEL,
      vendor: 'fireworks',
      scope: 'person',
      secret: FIREWORKS_KEY,
    });
    await call('PUT', '/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [fireworks.id],
      borrowFrom: null,
    });
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Hold', source: { kind: 'empty' } }))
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

  async function account(): Promise<AiAccount> {
    const found = (await call<{ accounts: AiAccount[] }>('GET', '/v1/ai-accounts')).accounts.find(
      (entry) => entry.id === fireworks.id,
    );
    if (found === undefined) throw new Error('the account is gone');
    return found;
  }

  async function session(): Promise<CodeSession> {
    const made = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'auto',
    });
    await setSessionChoice(t.handle.db, made.id, { modelId: GLM_FLASH });
    return made;
  }

  /** Runs one reply (a message, or its Retry: the same words again) and answers the reply as the session reads it. */
  async function runTurn(sessionId: string): Promise<Message> {
    const principal = await localPrincipal(t.handle.db, new Date());
    const events: unknown[] = [];
    for await (const event of reply(
      t.built.services,
      principal,
      sessionId,
      randomUUID(),
      'read a.md',
      AbortSignal.timeout(30_000),
    ))
      events.push(event);
    expect(events.length).toBeGreaterThan(0);
    for (let i = 0; i < 200; i += 1) {
      const messages = await call<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`);
      const last = messages.data.at(-1);
      if (last?.role === 'assistant' && last.status !== 'streaming') return last;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the turn did not end');
  }

  it('after a 402, a Retry gets an answer with no wait and no account edit', async () => {
    script = ['out-of-credit'];
    const made = await session();
    const first = await runTurn(made.id);
    expect(first.status).toBe('error');
    expect(first.error?.code).toBe('model_unavailable');
    const held = await account();
    expect(held.status).toMatchObject({ kind: 'limited', reason: 'billing' });

    // The person topped up and pressed Retry: the same words again, at once.
    const before = calls;
    const retried = await runTurn(made.id);
    expect(calls - before).toBe(1);
    expect(retried.status).toBe('complete');
    expect(retried.content).toContain('GLM answered.');
    expect((await account()).status).toEqual({ kind: 'active' });
  });

  it('the reply names the account, why and until when; a refusal on the Retry holds it again, for minutes', async () => {
    script = ['out-of-credit', 'out-of-credit'];
    const made = await session();
    const first = await runTurn(made.id);
    expect(first.content).toContain(`its account '${LABEL}' is out of credit`);
    expect(first.content).toMatch(/held until \d\d:\d\d UTC/);
    expect(first.content).not.toContain('no AI account of yours can pay for it');

    const before = calls;
    const retried = await runTurn(made.id);
    expect(calls - before).toBe(1);
    expect(retried.status).toBe('error');
    const held = (await account()).status;
    expect(held).toMatchObject({ kind: 'limited', reason: 'billing' });
    const until = held.kind === 'limited' ? Date.parse(held.until) : 0;
    expect(until - t.now().getTime()).toBeLessThanOrEqual(3 * 60_000);
    expect(until - t.now().getTime()).toBeGreaterThan(0);
  });

  it('"Check now" (the reply’s Resume account) lifts a billing hold', async () => {
    expect((await account()).status).toMatchObject({ kind: 'limited', reason: 'billing' });
    const env = { db: t.handle.db, key: sealingKey(t.built.services), now: () => t.now() };
    const actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
    const checked = await checkAccountKey(env, actor, fireworks.id, (): Promise<KeyCheck> =>
      Promise.resolve({ outcome: 'ok', status: 200, detail: 'HTTP 200' }),
    );
    expect(checked.cleared).toBe(true);
    expect(checked.account.status).toEqual({ kind: 'active' });
  });
});
