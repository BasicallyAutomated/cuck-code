/**
 * A cached Anthropic call is billed at Anthropic's published cache rates, in dollars (spend tripwire research
 * 2026-12-02: the catalogue carried the previous generation's prices, so every billed row read high). Through the real
 * billing path (local mode, SQLite) with a stand-in vendor whose usage reports the cache's reads and writes.
 *
 * Expected dollars are worked by hand from https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-09),
 * not from the catalogue, so a wrong catalogue price fails here:
 *   Sonnet 5.5: $2 in, $10 out, $0.10 cache read (0.05x), $2.50 5-minute cache write (1.25x), per million tokens.
 *   Opus 5.5:   $4 in, $20 out, $0.20 cache read (0.05x), $5 5-minute cache write (1.25x).
 * Control: the same tokens with no cache parts cost the plain input rate on all of them.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount } from '../../../src/api/contract/index.ts';
import type { ModelEvent, ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { billedStream, type BillingDeps } from '../accounts/billing.ts';
import { sealingKey } from '../accounts/context.ts';
import type { Actor } from '../accounts/service.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { ledgerDb } from './repo.ts';

const KEY = 'sk-ant-api03-cached-call-cost-key-xxxxxxxxxxxxxxxxxxxx';

interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
}

describe('a cached call is billed at the published cache rates', () => {
  let t: TestServer;
  let usage: Usage = { inputTokens: 0, outputTokens: 0 };
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };

  const providerFor: NonNullable<BillingDeps['providerFor']> = () => {
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(): AsyncGenerator<ModelEvent> {
        yield { type: 'text', text: 'hello' };
        yield { type: 'usage', ...usage };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };

  async function call(model: string, next: Usage): Promise<number> {
    usage = next;
    await t.handle.withTenant({ userId: actor.userId, orgId: actor.orgId }, async (db) => {
      const stream = billedStream(
        { env: { db, key: sealingKey(t.built.services), now: () => t.now() }, actor, providerFor },
        {
          role: 'coder',
          model,
          projectId: null,
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
          maxOutputTokens: 100,
          signal: new AbortController().signal,
        },
      );
      for await (const _event of stream) {
        // drained
      }
    });
    const row = await ledgerDb(t.handle.db)
      .selectFrom('ai_ledger')
      .select(['model_id', 'cost_usd'])
      .orderBy('created_at', 'desc')
      .executeTakeFirstOrThrow();
    expect(row.model_id).toBe(model);
    return Number(row.cost_usd);
  }

  beforeAll(async () => {
    t = await testServer();
    const created = await t.request('POST', '/v1/ai-accounts', {
      body: { label: 'Cached call cost', vendor: 'anthropic', scope: 'person', secret: KEY },
    });
    expect(created.statusCode, created.body).toBe(200);
    const account = created.json<AiAccount>();
    const pool = await t.request('PUT', '/v1/ai-pools', {
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [account.id], borrowFrom: null },
    });
    expect(pool.statusCode, pool.body).toBe(200);
  });
  afterAll(async () => t.close());

  it('Sonnet 5.5: 2,000 fresh, 400,000 read, 50,000 written and 10,000 out cost $0.269', async () => {
    // 2,000 x $2 + 400,000 x $0.10 + 50,000 x $2.50 + 10,000 x $10, per million = $0.004 + $0.04 + $0.125 + $0.10
    const cost = await call('anthropic/claude-sonnet-5-5', {
      inputTokens: 2_000,
      outputTokens: 10_000,
      cacheReadTokens: 400_000,
      cacheWriteTokens: 50_000,
    });
    expect(cost).toBeCloseTo((2_000 * 2 + 400_000 * 0.1 + 50_000 * 2.5 + 10_000 * 10) / 1e6, 9);
    expect(cost).toBeCloseTo(0.269, 9);
  });

  it('Opus 5.5: a loop step that reads a 63,000-token prefix and writes 1,800 more costs $0.0404', async () => {
    const cost = await call('anthropic/claude-opus-5-5', {
      inputTokens: 200,
      outputTokens: 900,
      cacheReadTokens: 63_000,
      cacheWriteTokens: 1_800,
    });
    // 200 x $4 + 900 x $20 + 63,000 x $0.20 + 1,800 x $5 = 800 + 18,000 + 12,600 + 9,000 = 40,400 / 1e6
    expect(cost).toBeCloseTo(0.0404, 9);
  });

  it('control: the same Opus tokens with no cache parts pay the plain input rate on all of them', async () => {
    const cost = await call('anthropic/claude-opus-5-5', { inputTokens: 200 + 63_000 + 1_800, outputTokens: 900 });
    // 65,000 x $4 + 900 x $20 = 260,000 + 18,000 = 278,000 / 1e6
    expect(cost).toBeCloseTo(0.278, 9);
  });
});
