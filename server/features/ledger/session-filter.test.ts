/**
 * The ledger answers one session's rows (`sessionId`): what the CLI reads a turn's tokens and cost from. Before
 * (overnight 2026-11-19) it could filter by project only, so a second session in the same project at the same moment
 * was counted in the first one's cost.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LedgerPage } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { ledgerDb } from './repo.ts';

const TOKEN = randomBytes(24).toString('hex');
const PROJECT = 'p-ledger-filter';

describe('the ledger by session', () => {
  let t: TestServer;
  const sessions = [randomUUID(), randomUUID()];

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN }, LOCAL_MODULES);
    // Make sure the local person and organisation exist (the first signed-in call creates them).
    await t.request('GET', '/v1/ai-ledger?limit=1', { token: TOKEN });
    for (const [index, sessionId] of [sessions[0], sessions[0], sessions[1]].entries()) {
      await ledgerDb(t.handle.db)
        .insertInto('ai_ledger')
        .values({
          id: randomUUID(),
          org_id: LOCAL_ORG_ID,
          user_id: LOCAL_USER_ID,
          project_id: PROJECT,
          account_id: null,
          account_label: null,
          model_id: 'anthropic/claude-haiku-5-5',
          role: 'coder',
          tier: 'fast',
          feature: 'agent',
          outcome: 'ok',
          input_tokens: 100 + index,
          output_tokens: 10,
          cost_usd: '0.001',
          cost_gap: null,
          pool_level: null,
          pool_owner_id: null,
          pool_position: null,
          hops: '[]',
          created_at: new Date(),
          context: JSON.stringify({ kind: 'session', projectId: PROJECT, sessionId }),
          context_kind: 'session',
          session_id: sessionId ?? null,
          task_id: null,
        })
        .execute();
    }
  });
  afterAll(async () => {
    await t.close();
  });

  const rows = async (query: string): Promise<LedgerPage['rows']> => {
    const response = await t.request('GET', `/v1/ai-ledger?limit=50&projectId=${PROJECT}${query}`, { token: TOKEN });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<LedgerPage>().rows;
  };

  it('answers only the named session’s rows; without the filter, the project’s (negative control)', async () => {
    expect(await rows(`&sessionId=${sessions[0] ?? ''}`)).toHaveLength(2);
    expect(await rows(`&sessionId=${sessions[1] ?? ''}`)).toHaveLength(1);
    expect(await rows('')).toHaveLength(3);
  });
});
