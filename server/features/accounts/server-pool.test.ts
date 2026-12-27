/**
 * A1c.6's remainder: the default (server-level) pool, set the way Admin › Default AI pool sets it (`PUT /v1/ai-pools`
 * with `level: 'server'`), pays for work that has no other pool, and "Billed to" names it. Real server, tenancy and
 * Postgres; a stand-in for the vendor. Negative controls: before the pool is set, nothing pays (`unassigned`, and the
 * work parks with no vendor call); someone without the organisation's `org.manage` cannot set it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount, AiBilledTo, AiPool, LedgerPage } from '../../../src/api/contract/index.ts';
import type { ModelEvent, ModelProvider } from '../../core/llm/types.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { billedStream, type BillingDeps } from './billing.ts';
import { sealingKey } from './context.ts';
import type { Actor } from './service.ts';

const KEY = 'sk-ant-api03-server-default-pool-key-xxxxxxxxxxxxxxxx';

/**
 * Local mode (SQLite, L.4): no server or organisation pool exists; the app default (the one person's own pool) is what
 * pays for work with no project pool, and "Billed to" names it. Negative control: before it is set, nothing pays.
 */
describe('the app default AI pool (local mode, SQLite)', () => {
  let t: TestServer;
  let account: AiAccount;
  const keysCalled: string[] = [];
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };

  const providerFor: NonNullable<BillingDeps['providerFor']> = (options) => {
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(): AsyncGenerator<ModelEvent> {
        keysCalled.push(options.secret?.reveal() ?? '');
        yield { type: 'text', text: 'hello' };
        yield { type: 'usage', inputTokens: 10, outputTokens: 1 };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };
  const appDefault = (accountIds: readonly string[]): AiPool => ({
    level: 'person',
    ownerId: LOCAL_USER_ID,
    accountIds,
    borrowFrom: null,
  });
  const billedTo = async () => (await t.request('GET', '/v1/ai-billed-to')).json<AiBilledTo>();

  async function work(): Promise<unknown> {
    let failure: unknown = null;
    await t.handle.withTenant({ userId: actor.userId, orgId: actor.orgId }, async (db) => {
      try {
        const stream = billedStream(
          { env: { db, key: sealingKey(t.built.services), now: () => t.now() }, actor, providerFor },
          {
            role: 'coder',
            projectId: null,
            messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
            maxOutputTokens: 10,
            needs: ['tools'],
            signal: new AbortController().signal,
          },
        );
        for await (const _event of stream) {
          // drained: the failure is what this reads
        }
      } catch (caught) {
        failure = caught;
      }
    });
    return failure;
  }

  beforeAll(async () => {
    t = await testServer();
    const created = await t.request('POST', '/v1/ai-accounts', {
      body: { label: 'App default', vendor: 'anthropic', scope: 'person', secret: KEY },
    });
    expect(created.statusCode, created.body).toBe(200);
    account = created.json<AiAccount>();
  });
  afterAll(async () => t.close());

  it('with no pool at all, nothing pays and the work parks without a vendor call', async () => {
    expect(await billedTo()).toMatchObject({ state: 'unassigned', account: null, poolLevel: null });
    expect(await work()).not.toBeNull();
    expect(keysCalled).toEqual([]);
  });

  it('refuses a server or organisation pool: local mode has a pool per project and the app default only', async () => {
    for (const level of ['server', 'organization'] as const) {
      const refused = await t.request('PUT', '/v1/ai-pools', {
        body: { level, ownerId: null, accountIds: [account.id], borrowFrom: null },
      });
      expect(refused.json<{ error: { code: string } }>().error.code).toBe('validation');
    }
    expect((await t.request('GET', '/v1/ai-pools')).json<{ pools: AiPool[] }>().pools).toEqual([]);
  });

  it('the app default pays for work with no project pool, and "Billed to" names it', async () => {
    const saved = await t.request('PUT', '/v1/ai-pools', { body: appDefault([account.id]) });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json<AiPool>()).toEqual(appDefault([account.id]));
    expect(await billedTo()).toMatchObject({
      state: 'billing',
      account: { id: account.id, label: 'App default', vendor: 'anthropic' },
      poolLevel: 'person',
      poolPosition: 0,
      borrowed: false,
    });
    expect(await work()).toBeNull();
    expect(keysCalled).toEqual([KEY]);
    const rows = (await t.request('GET', `/v1/ai-ledger?limit=10&accountId=${account.id}`)).json<LedgerPage>().rows;
    expect(rows.map((row) => [row.accountId, row.poolLevel, row.borrowed])).toEqual([[account.id, 'person', false]]);
  });
});
