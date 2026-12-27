/**
 * Ledger migration 0003: rows an earlier build filed under the product's name move to the stable feature key
 * (`AGENT_FEATURE_KEY`), and nothing else changes. An agent's call is the one kind of row with a context, so the
 * migration finds them by that, never by the old spelling. Run against the real database, as the migration runner does.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { AGENT_FEATURE_KEY } from '../engine/model-port.ts';
import { insertLedgerRow, ledgerDb, type LedgerInsert } from './repo.ts';

const MIGRATION = readFileSync(new URL('./migrations/0003_agent_feature_key.sql', import.meta.url), 'utf8');
/** What an earlier build wrote (any name: the migration never reads it). */
const EARLIER = 'earlier-name';

describe('ledger migration 0003 (the agent feature key)', () => {
  let t: TestServer;
  const orgId = LOCAL_ORG_ID;
  const userId = LOCAL_USER_ID;

  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  const row = (feature: string | null, agent: boolean): LedgerInsert => ({
    id: randomUUID(),
    orgId,
    userId,
    projectId: 'p',
    role: 'coder',
    feature,
    outcome: 'parked',
    accountId: null,
    accountLabel: null,
    modelId: null,
    tier: null,
    reason: null,
    hops: [],
    inputTokens: 0,
    outputTokens: 0,
    costUsd: null,
    costGap: null,
    at: new Date(),
    ...(agent ? { context: { kind: 'session', projectId: 'p', sessionId: randomUUID() } } : {}),
  });

  const featureOf = async (id: string): Promise<string | null> =>
    (await ledgerDb(t.handle.db).selectFrom('ai_ledger').select('feature').where('id', '=', id).executeTakeFirst())
      ?.feature ?? null;
  const runMigration = () => sql.raw(MIGRATION).execute(t.handle.db);

  it("moves an earlier build's agent rows to the stable key and leaves every other row as it was", async () => {
    const agent = row(EARLIER, true);
    const plain = row(EARLIER, false);
    const unnamed = row(null, false);
    for (const each of [agent, plain, unnamed]) await insertLedgerRow(t.handle.db, each);
    // Negative control: before the migration the agent row still carries the earlier name.
    expect(await featureOf(agent.id)).toBe(EARLIER);
    await runMigration();
    expect(await featureOf(agent.id)).toBe(AGENT_FEATURE_KEY);
    expect(await featureOf(plain.id)).toBe(EARLIER);
    expect(await featureOf(unnamed.id)).toBeNull();
    // Once is enough, and a second run changes nothing.
    await runMigration();
    expect(await featureOf(agent.id)).toBe(AGENT_FEATURE_KEY);
  });

  it('names the key in its SQL (a renamed constant without a migration would leave rows behind)', () => {
    expect(MIGRATION).toContain(`set feature = '${AGENT_FEATURE_KEY}'`);
  });
});
