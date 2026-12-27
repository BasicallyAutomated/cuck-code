/**
 * Proof (2026-12-09, `pick-api-key-accounts-per-harness`): a chat's own API account per platform for
 * this app's agent, through the real server and database (its routes, ./account-picks.ts, the billing router with a
 * stand-in vendor per key that records every call).
 *
 *  - the list: a platform with two keys of the person's is offered (both by name), one with a single key is not; no
 *    key, key hint or secret is in it;
 *  - a pick is kept on the chat and read back; one that is not that platform's account of the person's (another
 *    platform's key, an unknown id) is refused, naming the ones they may pick, and changes nothing;
 *  - used: the reply's ledger scope carries the chat's picks (./reply-ledger.ts), `pinnedRequest` hands them to the
 *    billing router for that session's calls only, and the picked key answers; a held pick parks that model and
 *    never runs on the other key;
 *  - negative control: the same call with no pick runs on the pool's first key (the default, as before).
 */
import { catalogueOf } from '@cuckcode/model-routing';
import type { ModelRequest } from '@cuckcode/agent-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  CodeProject,
  CodeSession,
  GetCodeSessionAccountPicksResult,
} from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import type { ModelEvent, ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { currentLedgerReply, type LedgerReplyScope } from '../ledger/reply-scope.ts';
import { billedStream, markLimited, type BilledRequest, type BillingDeps } from '../accounts/billing.ts';
import { sealingKey } from '../accounts/context.ts';
import type { Actor } from '../accounts/service.ts';
import { pinnedRequest } from './hosting.ts';
import { inReplyLedger } from './reply-ledger.ts';

const GLM = 'fireworks/glm-5p3';
const secretOf = (name: string): string => `fw_${name}${'f'.repeat(36)}`;

describe('a chat picks which API key of a platform its calls use', () => {
  let t: TestServer;
  let token = '';
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
  const calls: string[] = [];
  const providerFor: NonNullable<BillingDeps['providerFor']> = (options) => {
    const name = (options.secret?.reveal() ?? '').slice(3, 7);
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(): AsyncGenerator<ModelEvent> {
        calls.push(name);
        yield { type: 'text', text: 'hello' };
        yield { type: 'usage', inputTokens: 10, outputTokens: 2 };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };

  const request = async (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token, ...(body === undefined ? {} : { body }) });
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await request(method, url, body);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };
  const key = (label: string, vendor: string, secret: string) =>
    ok<AiAccount>('POST', '/v1/ai-accounts', { label, vendor, scope: 'person', secret, serves: [GLM] });

  let project = '';
  let chat = '';
  let first: AiAccount;
  let second: AiAccount;
  let anthropic: AiAccount;

  beforeAll(async () => {
    t = await testServer();
    token = t.local.accessToken;
    project = (await ok<CodeProject>('POST', '/v1/code/projects', { name: 'keys', source: { kind: 'empty' } })).id;
    chat = (await ok<CodeSession>('POST', `/v1/code/projects/${project}/sessions`, { toolHost: 'server' })).id;
    first = await key('Fireworks work', 'fireworks', secretOf('aaaa'));
    second = await key('Fireworks personal', 'fireworks', secretOf('bbbb'));
    anthropic = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'Claude key',
      vendor: 'anthropic',
      scope: 'person',
      secret: ['sk', 'ant', 'api03', 'z'.repeat(40)].join('-'),
    });
    await ok('PUT', '/v1/ai-pools', {
      level: 'project',
      ownerId: project,
      accountIds: [first.id, second.id],
      borrowFrom: null,
    });
  }, 60_000);
  afterAll(async () => {
    await t.close();
  });

  const picksOf = () => ok<GetCodeSessionAccountPicksResult>('GET', `/v1/code/sessions/${chat}/account-picks`);
  const pick = (vendor: string, accountId: string | null) =>
    request('PATCH', `/v1/code/sessions/${chat}`, { accountPick: { harness: 'cuck-code', vendor, accountId } });

  /** One coder call of the chat's reply, as the reply's ledger scope and `pinnedRequest` hand it to billing. */
  async function callIn(sessionId: string): Promise<{ readonly calls: string[]; readonly error: unknown }> {
    const before = calls.length;
    let error: unknown = null;
    const owner = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID };
    await inReplyLedger(t.built.services, owner, chat, `reply-${String(before)}`, {}, async () => {
      const billed: BilledRequest = {
        role: 'coder',
        projectId: project,
        model: GLM,
        personPicked: true,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
        maxOutputTokens: 100,
        signal: new AbortController().signal,
      };
      const asked = { modelId: GLM, ledger: { kind: 'session', sessionId } } as unknown as ModelRequest;
      try {
        const env = { db: t.handle.db, key: sealingKey(t.built.services), now: () => t.now() };
        const deps = { env, actor, providerFor, catalogue: catalogueOf() };
        const events: unknown[] = [];
        for await (const event of billedStream(deps, pinnedRequest(asked, billed))) events.push(event);
      } catch (caught) {
        error = caught;
      }
    });
    return { calls: calls.slice(before), error };
  }

  it('lists a platform with two keys by their names, not one with a single key, and no secret', async () => {
    const view = await picksOf();
    expect(view).toMatchObject({ sessionId: chat, harness: 'cuck-code' });
    expect(view.platforms).toEqual([
      {
        vendor: 'fireworks',
        picked: null,
        accounts: [
          { id: first.id, label: 'Fireworks work', kind: 'api-key', state: 'active', until: null },
          { id: second.id, label: 'Fireworks personal', kind: 'api-key', state: 'active', until: null },
        ],
      },
    ]);
    const body = (await request('GET', `/v1/code/sessions/${chat}/account-picks`)).body;
    expect(body).not.toContain(secretOf('aaaa'));
    expect(body).not.toContain(secretOf('bbbb'));
  });

  it('refuses a pick that is not one of that platform’s keys, naming the ones it may pick', async () => {
    const wrong = await pick('fireworks', anthropic.id);
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json<{ error: { message: string } }>().error.message).toContain(
      '"Fireworks work", "Fireworks personal"',
    );
    expect((await pick('fireworks', '7d0e9b0a-1c2f-4e3a-8b5d-6f7a8b9c0d1e')).statusCode).toBe(400);
    expect((await picksOf()).platforms[0]?.picked).toBeNull();
  });

  it('negative control: with no pick the pool’s first key answers', async () => {
    expect((await callIn(chat)).calls).toEqual(['aaaa']);
  });

  it('keeps the pick, the reply carries it, and the picked key answers the chat’s calls', async () => {
    expect((await pick('fireworks', second.id)).statusCode).toBe(200);
    expect((await picksOf()).platforms[0]?.picked).toBe(second.id);
    let scope: LedgerReplyScope | null = null;
    await inReplyLedger(t.built.services, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID }, chat, 'r', {}, () => {
      scope = currentLedgerReply();
      return Promise.resolve();
    });
    expect(scope).toMatchObject({ accountPicks: { fireworks: second.id } });
    expect((await callIn(chat)).calls).toEqual(['bbbb']);
    // A call of another session in the same reply's scope keeps the pools.
    expect((await callIn('another-session')).calls).toEqual(['aaaa']);
  });

  it('a held pick parks the model: the other key never answers in its place', async () => {
    await markLimited(
      { db: t.handle.db, key: sealingKey(t.built.services), now: () => t.now() },
      second.id,
      new Date(t.now().getTime() + 3_600_000).toISOString(),
      'rate-limit',
    );
    const { calls: made, error } = await callIn(chat);
    expect(made).toEqual([]);
    expect(error).not.toBeNull();
    // Dropped, the pool decides again.
    expect((await pick('fireworks', null)).statusCode).toBe(200);
    expect((await callIn(chat)).calls).toEqual(['aaaa']);
  });
});
