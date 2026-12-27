/**
 * verify-key-bench (apphost, 2026-11-25): a key is benched only when its vendor really refuses it, and it comes back
 * as soon as it works. These calls are pinned the way a ladder entry pins one (the chain's next model may answer); a
 * person's OWN pick never moves to another model (./verify-picked-model.test.ts).
 *
 * Against the real server and database, with a stand-in vendor on 127.0.0.1: an HTTP server whose `GET /v1/models`
 * (the key check) answers as scripted and records whether it got the account's key, and a stand-in model stream
 * scripted per call. The account is a `local` one on a LAN-shaped base, as "buildbox local models" is.
 *
 * Negative control: `confirmKeyRejections: false` (the old router) benches the key for an hour on one 401 while its
 * check would have answered 200.
 */
import { catalogueOf, type HopRecord } from '@cuckcode/model-routing';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount, AiAccountKeyCheck } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { ProviderError, type ModelEvent, type ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { billedStream, markLimited, type BilledEvent, type BillingDeps } from './billing.ts';
import { sealingKey } from './context.ts';
import { keyHoldUntil, KEY_RECHECK_LOCAL_MS } from './key-check.ts';
import { recheckHeldKeys } from './key-recheck.ts';
import type { AccountsEnv, Actor } from './service.ts';

const QWEN = 'openai/qwen3.8-27b';
const SONNET = 'anthropic/claude-sonnet-5-5';
const LOCAL_KEY = `llg-${'k'.repeat(40)}`;
const HOSTED_KEY = `sk-ant-api03-${'h'.repeat(40)}`;

describe('verify-key-bench', () => {
  let t: TestServer;
  let vendor: Server;
  let base: string;
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
  /** What the key check answers. */
  let modelsStatus = 200;
  /** Each key check: whether it carried the account's key as `Bearer`. */
  const checks: boolean[] = [];
  /** What each model call on the local key does, in order ('ok' once the script runs out). */
  let script: ('401' | 'ok')[] = [];
  const calls: string[] = [];

  const providerFor: NonNullable<BillingDeps['providerFor']> = (options) => {
    const key = options.secret?.reveal() ?? '';
    const local = key === LOCAL_KEY;
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request): AsyncGenerator<ModelEvent> {
        calls.push(`${local ? 'local' : 'hosted'}:${request.model}`);
        if (local && script.shift() === '401') {
          throw new ProviderError('refused', 'local: HTTP 401 {"error":{"message":"missing or wrong API key"}}', {
            evidence: { status: 401, message: '{"error":{"message":"missing or wrong API key"}}' },
          });
        }
        yield { type: 'text', text: 'hello' };
        yield { type: 'usage', inputTokens: 10, outputTokens: 2 };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };

  beforeAll(async () => {
    vendor = createServer((request, response) => {
      if (request.method === 'GET' && request.url === '/v1/models') {
        checks.push(request.headers.authorization === `Bearer ${LOCAL_KEY}`);
        response.writeHead(modelsStatus, { 'content-type': 'application/json' });
        response.end(modelsStatus === 200 ? '{"object":"list","data":[]}' : '{"error":{"type":"unauthorized"}}');
        return;
      }
      response.writeHead(404).end();
    });
    await new Promise<void>((resolve) => vendor.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${String((vendor.address() as AddressInfo).port)}/v1`;
    t = await testServer();
  });
  afterAll(async () => {
    await t.close();
    await new Promise((resolve) => vendor.close(resolve));
  });

  const env = (): AccountsEnv => ({ db: t.handle.db, key: sealingKey(t.built.services), now: () => t.now() });
  const http = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, { token: '', ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };
  const account = async (id: string): Promise<AiAccount> => {
    const found = (await http<{ accounts: AiAccount[] }>('GET', '/v1/ai-accounts')).accounts.find((a) => a.id === id);
    if (found === undefined) throw new Error('no such account');
    return found;
  };

  /** "buildbox local models" (Qwen) first, a hosted Anthropic key behind it, in a project's pool. */
  async function setup(): Promise<{ project: string; local: AiAccount; hosted: AiAccount }> {
    const project = randomUUID();
    const local = await http<AiAccount>('POST', '/v1/ai-accounts', {
      label: `buildbox local models ${project.slice(0, 4)}`,
      vendor: 'local',
      scope: 'organization',
      secret: LOCAL_KEY,
      baseUrl: base,
      serves: [QWEN],
    });
    const hosted = await http<AiAccount>('POST', '/v1/ai-accounts', {
      label: `hosted ${project.slice(0, 4)}`,
      vendor: 'anthropic',
      scope: 'organization',
      secret: HOSTED_KEY,
    });
    await http('PUT', '/v1/ai-pools', {
      level: 'project',
      ownerId: project,
      accountIds: [local.id, hosted.id],
      borrowFrom: null,
    });
    return { project, local, hosted };
  }

  async function run(
    project: string,
    extra: Partial<BillingDeps> = {},
  ): Promise<{ events: BilledEvent[]; error: unknown }> {
    const events: BilledEvent[] = [];
    let error: unknown = null;
    try {
      for await (const event of billedStream(
        { env: env(), actor, providerFor, catalogue: catalogueOf(), ...extra },
        {
          role: 'coder',
          projectId: project,
          model: QWEN,
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
          maxOutputTokens: 100,
          signal: new AbortController().signal,
        },
      ))
        events.push(event);
    } catch (caught) {
      error = caught;
    }
    return { events, error };
  }
  const billedOf = (events: readonly BilledEvent[]) => events.find((event) => event.type === 'billed');
  const hopsOf = (events: readonly BilledEvent[]): readonly HopRecord[] => {
    const billed = billedOf(events);
    return billed?.type === 'billed' ? billed.hops : [];
  };

  it('one 401 whose key check answers 200 does not bench: the call is tried again on the same account', async () => {
    const { project, local } = await setup();
    modelsStatus = 200;
    script = ['401'];
    const before = calls.length;
    const checksBefore = checks.length;
    const { events, error } = await run(project);
    expect(error).toBeNull();
    expect(calls.slice(before)).toEqual([`local:qwen3.8-27b`, `local:qwen3.8-27b`]);
    expect(billedOf(events)).toMatchObject({ type: 'billed', modelId: QWEN });
    // The check carried the account's own key (the gateway's way: Authorization: Bearer).
    expect(checks.slice(checksBefore)).toEqual([true]);
    const hops = hopsOf(events);
    expect(hops.some((entry) => entry.detail?.includes('key refused once (HTTP 401') === true)).toBe(true);
    expect((await account(local.id)).status.kind).toBe('active');
  });

  it('a refusal its key check confirms benches the key until the next check (2 min)', async () => {
    const { project, local } = await setup();
    modelsStatus = 401;
    script = ['401'];
    const at = t.now().getTime();
    const { events, error } = await run(project);
    expect(error).toBeNull();
    expect(billedOf(events)).toMatchObject({ modelId: SONNET });
    const status = (await account(local.id)).status;
    expect(status).toMatchObject({ kind: 'limited', reason: 'key-rejected', recheckMinutes: 2 });
    if (status.kind !== 'limited') throw new Error('not limited');
    const heldFor = Date.parse(status.until) - at;
    expect(heldFor).toBeGreaterThanOrEqual(KEY_RECHECK_LOCAL_MS);
    expect(heldFor).toBeLessThan(5 * 60_000); // never a blind hour
    expect(status.since).toBeDefined();
    // The hop says what the vendor said and what the check said (the model trail reads it).
    const hops = hopsOf(events);
    const refused = hops.find((entry) => entry.modelId === QWEN && entry.detail?.startsWith('key-rejected') === true);
    expect(refused?.detail).toContain('HTTP 401');
    expect(refused?.detail).toContain('missing or wrong API key');
    expect(refused?.detail).toContain('key check refused (HTTP 401');
    // While it is held, the next call passes over it without calling it.
    const before = calls.length;
    const next = await run(project);
    expect(calls.slice(before).some((call) => call.startsWith('local:'))).toBe(false);
    expect(billedOf(next.events)).toMatchObject({ modelId: SONNET });

    // The re-check: still refused, the hold moves on (it never lapses on its own); then the key works, it is lifted.
    t.advance(KEY_RECHECK_LOCAL_MS);
    expect(await recheckHeldKeys(env())).toEqual([]);
    const moved = (await account(local.id)).status;
    expect(moved.kind === 'limited' && Date.parse(moved.until) > Date.parse(status.until)).toBe(true);
    modelsStatus = 200;
    t.advance(KEY_RECHECK_LOCAL_MS);
    expect(await recheckHeldKeys(env())).toContain(local.id);
    expect((await account(local.id)).status.kind).toBe('active');
    const after = await run(project);
    expect(billedOf(after.events)).toMatchObject({ modelId: QWEN });
  });

  it('negative control: the old router benches the key for an hour on one 401 its check would have passed', async () => {
    const { project, local } = await setup();
    modelsStatus = 200;
    script = ['401'];
    const at = t.now().getTime();
    const { events } = await run(project, { confirmKeyRejections: false });
    expect(billedOf(events)).toMatchObject({ modelId: SONNET });
    const status = (await account(local.id)).status;
    const heldFor = status.kind === 'limited' ? Date.parse(status.until) - at : 0;
    expect(heldFor).toBeGreaterThanOrEqual(3_600_000);
    expect(heldFor).toBeLessThan(3_600_000 + 5_000);
  });

  it('a new key lifts a "key refused" hold at once', async () => {
    const { local } = await setup();
    await markLimited(env(), local.id, keyHoldUntil(base, t.now()), 'key-rejected');
    expect((await account(local.id)).status.kind).toBe('limited');
    const patched = await http<AiAccount>('PATCH', `/v1/ai-accounts/${local.id}`, { secret: LOCAL_KEY });
    expect(patched.status.kind).toBe('active');
  });

  it('Check now asks the vendor with the key, keeps a hold it refuses and lifts one it answers', async () => {
    const { local } = await setup();
    await markLimited(env(), local.id, keyHoldUntil(base, t.now()), 'key-rejected');
    modelsStatus = 401;
    const refused = await http<AiAccountKeyCheck>('POST', `/v1/ai-accounts/${local.id}/key-check`);
    expect(refused).toMatchObject({ check: { outcome: 'refused', status: 401 }, cleared: false });
    expect(refused.account.status.kind).toBe('limited');
    modelsStatus = 200;
    const checksBefore = checks.length;
    const answered = await http<AiAccountKeyCheck>('POST', `/v1/ai-accounts/${local.id}/key-check`);
    expect(answered).toMatchObject({ check: { outcome: 'ok', status: 200 }, cleared: true });
    expect(answered.account.status.kind).toBe('active');
    expect(checks.slice(checksBefore)).toEqual([true]);
    expect(JSON.stringify(answered)).not.toContain(LOCAL_KEY);
  });

  it('the boot repair lifts every held key that answers', async () => {
    const { local } = await setup();
    await markLimited(env(), local.id, new Date(t.now().getTime() + 3_600_000).toISOString(), 'key-rejected');
    modelsStatus = 200;
    expect(await recheckHeldKeys(env(), { all: true })).toContain(local.id);
    expect((await account(local.id)).status.kind).toBe('active');
  });
});
