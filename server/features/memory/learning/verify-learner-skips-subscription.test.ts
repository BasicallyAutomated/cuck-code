/**
 * Proof (2026-11-22: use Claude Code inside this app on a Claude account): the
 * memory learner runs on the API pool even when the project's only Claude path is a subscription, and a subscription
 * account is never tried for one of this app's own API calls (A0.7: subscription credentials are pass-through only),
 * whatever position it holds in the pool. Real server and SQLite, the real extractor (./extractor.ts) and billing
 * (../../accounts/billing.ts), a stand-in for the vendor that records the key each call was made with.
 *
 *   A  P → subscription S (its sessions run on Claude Code), no project pool, the app default pool [S, K] (S first,
 *      the order `defaultOrder` would give): the learner's call runs on K, with K's key; S is never asked to call
 *   B  a project pool [S, K] of its own: the same, inside the project's pool
 *   C  "Billed to" stays NEUTRAL: for the project pool [S, K] it names S, the account at the pool's head (the
 *      subscription rule is only for this app's own API calls, never the shared pool chooser)
 *   D  a paired peer's leased Claude Code run (../../swarm/engines-host.ts `appDefaultEngineAccount`) still runs as
 *      S, the app default pool's head, never quietly on the API key
 *
 * Negative controls: with `apiCallsOnly` no longer passed by ../../accounts/billing.ts (the base before this lane,
 * c06e1565), A and B fail: the stand-in vendor is asked to call with S's empty key first. With the rule applied to
 * every choice (packages/model-routing/src/pools.ts `usable` skipping a subscription whatever the caller: this lane's
 * first try), C and D fail: Billed to names K, and the peer's lease runs on K (or is refused on a pool of [S] alone).
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount, AiBilledTo, CodeProject } from '../../../../src/api/contract/index.ts';
import type { ModelEvent, ModelProvider } from '../../../core/llm/types.ts';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../auth/local.ts';
import type { BillingDeps } from '../../accounts/billing.ts';
import { sealingKey } from '../../accounts/context.ts';
import type { Actor } from '../../accounts/service.ts';
import { appDefaultEngineAccount } from '../../swarm/engines-host.ts';
import { serverExtractor } from './extractor.ts';

const KEY = 'sk-ant-api03-learner-pool-key-xxxxxxxxxxxxxxxxxxxxxxxxxx';

describe('the memory learner never runs on a Claude subscription', () => {
  let t: TestServer;
  let s: AiAccount;
  let k: AiAccount;
  let project = '';
  let pooled = '';
  const keysCalled: string[] = [];
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };

  const providerFor: NonNullable<BillingDeps['providerFor']> = (options) => {
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(): AsyncGenerator<ModelEvent> {
        keysCalled.push(options.secret?.reveal() ?? '');
        yield { type: 'text', text: '[]' };
        yield { type: 'usage', inputTokens: 10, outputTokens: 1 };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };

  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const res = await t.request(method, url, body === undefined ? {} : { body });
    if (res.statusCode !== 200) throw new Error(`${method} ${url}: ${String(res.statusCode)} ${res.body}`);
    return res.json<T>();
  };

  const learn = async (projectId: string): Promise<void> => {
    const extractor = serverExtractor(t.built.services, actor, () => ({ projectId, sessionId: null }), {
      providerFor,
    });
    await extractor.complete({ system: 'Extract notes as a JSON array.', prompt: 'The person prefers pnpm.' });
  };

  const ledgerLabels = async (): Promise<string[]> =>
    (
      await sql<{ account_label: string | null }>`
        select account_label from ai_ledger where feature = 'memory' and outcome = 'ok' order by created_at
      `.execute(t.handle.db)
    ).rows.map((row) => row.account_label ?? '');

  beforeAll(async () => {
    t = await testServer();
    s = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'acct-S',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
    k = await ok<AiAccount>('POST', '/v1/ai-accounts', {
      label: 'acct-K',
      vendor: 'anthropic',
      scope: 'person',
      secret: KEY,
    });
    project = (await ok<CodeProject>('POST', '/v1/code/projects', { name: 'P', source: { kind: 'empty' } })).id;
    pooled = (await ok<CodeProject>('POST', '/v1/code/projects', { name: 'Q', source: { kind: 'empty' } })).id;
    // The project's only Claude path is the subscription: its sessions run on Claude Code as S.
    await ok('PUT', `/v1/ai-claude-accounts/${project}`, { accountId: s.id });
    await ok('PUT', `/v1/ai-claude-accounts/${pooled}`, { accountId: s.id });
    await ok('PUT', '/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [s.id, k.id],
      borrowFrom: null,
    });
    await ok('PUT', '/v1/ai-pools', { level: 'project', ownerId: pooled, accountIds: [s.id, k.id], borrowFrom: null });
  }, 60_000);
  afterAll(async () => t.close());

  it('A: the app default pool [S, K]: the learner runs on K, S is never asked to call', async () => {
    keysCalled.length = 0;
    await learn(project);
    expect(keysCalled).toEqual([KEY]);
    expect(await ledgerLabels()).toEqual(['acct-K']);
  });

  it('B: a project pool [S, K]: the same inside the project’s own pool', async () => {
    keysCalled.length = 0;
    await learn(pooled);
    expect(keysCalled).toEqual([KEY]);
    expect((await ledgerLabels()).at(-1)).toBe('acct-K');
  });

  it('C: "Billed to" stays neutral: the project pool [S, K] names S, its head', async () => {
    const billed = await ok<AiBilledTo>('GET', `/v1/ai-billed-to?projectId=${pooled}`);
    expect(billed.account?.id).toBe(s.id);
  });

  it('D: a peer’s leased Claude Code run on the app default pool [S, K] runs as S', async () => {
    const services = t.built.services;
    const env = { db: services.db, key: sealingKey(services), now: services.now };
    expect(await appDefaultEngineAccount(env, actor, 'claude-code')).toEqual({ accountId: s.id });
  });
});
