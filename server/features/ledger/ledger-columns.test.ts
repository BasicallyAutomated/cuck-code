/**
 * Ledger migration 0004 (the Sample site review 2026-11-25, plan items 15–16): each row's latency, error code and
 * cached input, written through the real billing path (local mode, SQLite) with a stand-in vendor that takes a set
 * time on the server's clock.
 *
 *  - an answer: `latency_ms` is the call's time, `error_code` null, the cached input is counted in `input_tokens`
 *    and kept as its parts, and the cost prices each part at its own rate;
 *  - a call the vendor refused: `outcome` failed, `error_code` the failure (`bad_request`), its latency kept;
 *  - a vendor timing out on every model: the parked row says `timeout`, not nothing;
 *  - control: the same answer without cache counts in its usage writes 0 cached and the fresh input alone (what the
 *    columns would hold were the cache parts dropped on the way).
 */
import { costOf, DEFAULT_CATALOGUE } from '@cuckcode/model-routing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount } from '../../../src/api/contract/index.ts';
import { ProviderError, type ModelEvent, type ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { billedStream, type BillingDeps } from '../accounts/billing.ts';
import { sealingKey } from '../accounts/context.ts';
import type { Actor } from '../accounts/service.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { ledgerDb } from './repo.ts';

const KEY = 'sk-ant-api03-ledger-columns-key-xxxxxxxxxxxxxxxxxxxxx';
type Mode = 'cached' | 'uncached' | 'refused' | 'timeout';

/** The stand-in takes 1,234 ms of the server's clock (which also runs with real time: a few ms more). */
const expectLatency = (ms: number | null) => {
  expect(ms).not.toBeNull();
  expect(ms ?? 0).toBeGreaterThanOrEqual(1_234);
  expect(ms ?? 0).toBeLessThan(1_234 + 5_000);
};

describe('the ledger records latency, error codes and cached input', () => {
  let t: TestServer;
  let mode: Mode = 'cached';
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };

  const providerFor: NonNullable<BillingDeps['providerFor']> = () => {
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(): AsyncGenerator<ModelEvent> {
        t.advance(1_234);
        if (mode === 'refused') throw new ProviderError('bad_request', 'stand-in: the request was refused');
        if (mode === 'timeout') throw new ProviderError('timeout', 'stand-in: no answer in time');
        yield { type: 'text', text: 'hello' };
        yield mode === 'cached'
          ? { type: 'usage', inputTokens: 18, outputTokens: 100, cacheReadTokens: 40_000, cacheWriteTokens: 5_000 }
          : { type: 'usage', inputTokens: 18, outputTokens: 100 };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };

  async function call(next: Mode): Promise<void> {
    mode = next;
    await t.handle.withTenant({ userId: actor.userId, orgId: actor.orgId }, async (db) => {
      try {
        const stream = billedStream(
          { env: { db, key: sealingKey(t.built.services), now: () => t.now() }, actor, providerFor },
          {
            role: 'coder',
            projectId: null,
            messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
            maxOutputTokens: 100,
            signal: new AbortController().signal,
          },
        );
        for await (const _event of stream) {
          // drained
        }
      } catch {
        // a refused or timed-out call throws; its row is what this reads
      }
    });
  }

  const lastRow = () =>
    ledgerDb(t.handle.db)
      .selectFrom('ai_ledger')
      .select([
        'outcome',
        'model_id',
        'input_tokens',
        'output_tokens',
        'cache_read_tokens',
        'cache_write_tokens',
        'latency_ms',
        'error_code',
        'cost_usd',
      ])
      .orderBy('created_at', 'desc')
      .executeTakeFirstOrThrow();

  beforeAll(async () => {
    t = await testServer();
    const created = await t.request('POST', '/v1/ai-accounts', {
      body: { label: 'Ledger columns', vendor: 'anthropic', scope: 'person', secret: KEY },
    });
    expect(created.statusCode, created.body).toBe(200);
    const account = created.json<AiAccount>();
    const pool = await t.request('PUT', '/v1/ai-pools', {
      body: { level: 'person', ownerId: LOCAL_USER_ID, accountIds: [account.id], borrowFrom: null },
    });
    expect(pool.statusCode, pool.body).toBe(200);
  });
  afterAll(async () => t.close());

  it('an answer: its latency, no error code, the cached input counted and priced at its own rates', async () => {
    await call('cached');
    const row = await lastRow();
    expect(row).toMatchObject({
      outcome: 'ok',
      input_tokens: 18 + 40_000 + 5_000,
      output_tokens: 100,
      cache_read_tokens: 40_000,
      cache_write_tokens: 5_000,
      error_code: null,
    });
    expectLatency(row.latency_ms);
    const model = DEFAULT_CATALOGUE.find((entry) => entry.id === row.model_id);
    expect(model?.price).not.toBeNull();
    if (model === undefined) return;
    const priced = costOf(model, {
      inputTokens: 18,
      outputTokens: 100,
      cacheReadTokens: 40_000,
      cacheWriteTokens: 5_000,
    });
    expect(Number(row.cost_usd)).toBeCloseTo(priced ?? -1, 9);
    // the cache priced as plain input would cost more: the parts are really priced apart
    const flat = costOf(model, { inputTokens: 45_018, outputTokens: 100 });
    expect(Number(row.cost_usd)).toBeLessThan(flat ?? 0);
  });

  it('control: without cache counts in the usage, the row holds the fresh input alone', async () => {
    await call('uncached');
    expect(await lastRow()).toMatchObject({
      outcome: 'ok',
      input_tokens: 18,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
    });
  });

  it('a refused call: failed, with the failure as its error code and its latency', async () => {
    await call('refused');
    const row = await lastRow();
    expect(row).toMatchObject({ outcome: 'failed', error_code: 'bad_request' });
    expectLatency(row.latency_ms);
  });

  it('a vendor that times out on every model: the parked row names the timeout', async () => {
    await call('timeout');
    expect(await lastRow()).toMatchObject({ outcome: 'parked', error_code: 'timeout', latency_ms: null });
  });
});
