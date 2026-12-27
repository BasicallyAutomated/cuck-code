/**
 * verify-hub-spend (ledger P.8). Its server-mode half (archived with the hub link v1, L.11: archive/server-mode)
 * checked, against the real old hosted database, that a priced ledger row of a hub-mapped organisation is kept in the hub link's
 * outbox as one `spend` row, in the ledger write's own transaction, each rule's mutant (one of ./hub-spend.ts
 * `ledgerSpendSeams` weakened) making its check FAIL:
 *
 *   §1 a priced call in a mapped org → exactly one spend row, payload per the schema, the billed person's hub subject
 *   §2 a person not signed in through the hub → unattributed, never guessed; unpriced and failed calls → none
 *   §3 a rolled-back ledger write → none             mutant: the spend row written outside the ledger transaction
 *   §4 an unmapped org → none (request and system)   mutant: an unmapped org's row kept anyway
 *   §5 one ledger row enqueued twice → one row       mutant: a dedupe key per attempt, not per ledger row
 *   §6 drained, the receipt lost, redelivered → the same row id both times, held once
 *
 * Local mode (SQLite) has no hub link here (its spend goes through the app's own outbox later): a priced row is
 * written and no spend row is attempted, so a ledger write never reaches for the old hosted database-only function.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { enqueueLedgerSpend } from './hub-spend.ts';
import { insertLedgerRow, ledgerDb, type LedgerInsert } from './repo.ts';

describe('verify-hub-spend (local mode, SQLite): no hub link, the row is still written', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  it('a priced call is written to the ledger and keeps no spend row', async () => {
    const row: LedgerInsert = {
      id: randomUUID(),
      orgId: LOCAL_ORG_ID,
      userId: LOCAL_USER_ID,
      projectId: 'project-spend',
      role: 'coder',
      feature: 'agent',
      outcome: 'ok',
      accountId: null,
      accountLabel: 'Test key',
      modelId: 'anthropic/claude-sonnet-5-5',
      tier: 'standard',
      reason: null,
      hops: [],
      inputTokens: 1200,
      outputTokens: 340,
      costUsd: 0.0187,
      costGap: null,
      at: t.now(),
      context: { kind: 'session', projectId: 'project-spend', sessionId: 'session-spend' },
    };
    await t.handle.withTenant({ userId: row.userId, orgId: row.orgId }, (trx) => insertLedgerRow(trx, row));
    const written = await ledgerDb(t.handle.db).selectFrom('ai_ledger').selectAll().where('id', '=', row.id).execute();
    expect(written.map((w) => [w.cost_usd === null ? null : Number(w.cost_usd), w.context_kind, w.session_id])).toEqual(
      [[0.0187, 'session', 'session-spend']],
    );
    expect(
      await t.handle.withTenant({ userId: row.userId, orgId: row.orgId }, (trx) =>
        enqueueLedgerSpend(trx, {
          ledgerRowId: row.id,
          orgId: row.orgId,
          userId: row.userId,
          outcome: 'ok',
          vendor: 'anthropic',
          modelId: row.modelId,
          inputTokens: row.inputTokens,
          outputTokens: row.outputTokens,
          costUsd: row.costUsd,
          basis: 'price-table',
          feature: row.feature,
          projectId: row.projectId,
          sessionId: 'session-spend',
          taskId: null,
          at: row.at,
        }),
      ),
    ).toBe(false);
  });
});
