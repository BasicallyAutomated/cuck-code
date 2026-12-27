/**
 * AI accounts through the mock backend: the contract's hard rule (a secret goes in and never comes out), strict pools,
 * the billed-to answer, and the four states of every read.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { backend, ctx, data, disposeMockBackends, failure } from '../../api/mock-harness.ts';

afterEach(disposeMockBackends);

const SECRET = 'sk-ant-api03-this-must-never-come-back-0123456789';

describe('ai accounts (MockBackend)', () => {
  it('a secret goes in and only its last four characters come back', async () => {
    const api = backend();
    const account = await api.createAiAccount(
      { label: 'Test key', vendor: 'anthropic', scope: 'person', secret: SECRET },
      ctx(),
    );
    expect(account.secretHint).toBe(SECRET.slice(-4));
    expect(JSON.stringify(account)).not.toContain(SECRET);
    const list = await api.listAiAccounts(ctx());
    expect(JSON.stringify(list)).not.toContain(SECRET);
    await api.updateAiAccount(account.id, { secret: `${SECRET}-rotated` }, ctx());
    expect(JSON.stringify(await api.listAiAccounts(ctx()))).not.toContain('rotated');
  });

  it('a revoked account loses its hint and a pool refuses accounts that do not exist', async () => {
    const api = backend();
    const account = await api.createAiAccount(
      { label: 'K', vendor: 'fireworks', scope: 'organization', secret: SECRET },
      ctx(),
    );
    const revoked = await api.updateAiAccount(account.id, { revoked: true }, ctx());
    expect(revoked.status.kind).toBe('revoked');
    expect(revoked.secretHint).toBe('');
    expect(
      await failure(api.setAiPool({ level: 'project', ownerId: 'p1', accountIds: ['ghost'], borrowFrom: null }, ctx())),
    ).toMatchObject({
      code: 'unavailable',
    });
  });

  it('billed-to names the paying account from the most specific pool', async () => {
    const api = backend();
    const account = await api.createAiAccount(
      { label: 'Project key', vendor: 'anthropic', scope: 'organization', secret: SECRET },
      ctx(),
    );
    await api.setAiPool({ level: 'project', ownerId: 'p9', accountIds: [account.id], borrowFrom: null }, ctx());
    await expect(api.getAiBilledTo({ projectId: 'p9' }, ctx())).resolves.toMatchObject({
      state: 'billing',
      poolLevel: 'project',
      poolPosition: 0,
      account: { id: account.id },
    });
  });

  it('every read has its empty and error variants', async () => {
    await expect(backend({ mock: 'empty' }).listAiAccounts(ctx())).resolves.toEqual(
      data.endpoints.listAiAccounts.empty,
    );
    await expect(backend({ mock: 'empty' }).getAiAccountReport(ctx())).resolves.toMatchObject({ accounts: [] });
    expect(await failure(backend({ mock: 'listAiAccounts:error' }).listAiAccounts(ctx()))).toEqual(
      data.endpoints.listAiAccounts.error.error,
    );
    expect(await failure(backend({ mock: 'listModelCatalogue:error' }).listModelCatalogue(ctx()))).toEqual(
      data.endpoints.listModelCatalogue.error.error,
    );
  });

  it('the ledger can be narrowed to the mis-billed rows', async () => {
    const page = await backend().listAiLedger({ limit: 50, misbilledOnly: true }, ctx());
    expect(page.rows.length).toBeGreaterThan(0);
    expect(page.rows.every((row) => row.misbilled)).toBe(true);
    expect(page.rows.some((row) => row.costUsd === null && row.costGap !== null)).toBe(true);
  });
});
