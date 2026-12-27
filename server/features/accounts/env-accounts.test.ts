/** The environment accounts' remembered limits and the payer read from a ledger row's hops (L.4's remains). */
import { describe, expect, it } from 'vitest';
import { statusOf } from './repo.ts';
import {
  ENV_ACCOUNT_IDS,
  envAccountRowsFor,
  envAccountsOf,
  envPayerOf,
  markEnvLimited,
  registerEnvAccounts,
} from './env-accounts.ts';

const AT = new Date('2026-11-18T12:00:00Z');
const ENV = ENV_ACCOUNT_IDS.anthropic;
const STORED = '11111111-1111-4111-8111-111111111111';

const keyWithAccount = (): Buffer => {
  const key = Buffer.alloc(32, Math.floor(Math.random() * 255));
  registerEnvAccounts(key, envAccountsOf({ ANTHROPIC_API_KEY: 'sk-ant-test' }, 'org', AT));
  return key;
};

/** The key's one environment account row (the proof fails here if there is none). */
function firstRow(key: Parameters<typeof envAccountRowsFor>[0]): ReturnType<typeof envAccountRowsFor>[number] {
  const row = envAccountRowsFor(key)[0];
  if (row === undefined) throw new Error('the key has no environment account row');
  return row;
}

describe('environment accounts: limits remembered in this process', () => {
  it('a limit marks the account limited until its reset, then it comes back by itself', () => {
    const key = keyWithAccount();
    expect(statusOf(firstRow(key), AT).kind).toBe('active');
    const until = new Date(AT.getTime() + 600_000);
    markEnvLimited(key, ENV, until, 'rate-limit', AT);
    const row = firstRow(key);
    expect(statusOf(row, AT)).toEqual({
      kind: 'limited',
      until: until.toISOString(),
      reason: 'rate-limit',
      since: AT.toISOString(),
    });
    expect(row.last_limit_reason).toBe('rate-limit');
    expect(statusOf(row, new Date(until.getTime() + 1)).kind).toBe('active');
  });

  it('is per sealing key, and ignores an id that is not the environment’s', () => {
    const one = keyWithAccount();
    const two = keyWithAccount();
    markEnvLimited(one, ENV, new Date(AT.getTime() + 1000), 'billing', AT);
    markEnvLimited(two, STORED, new Date(AT.getTime() + 1000), 'billing', AT);
    expect(envAccountRowsFor(one)[0]?.status).toBe('limited');
    expect(envAccountRowsFor(two)[0]?.status).toBe('active');
  });
});

describe('envPayerOf: who paid for a row with no account id', () => {
  const hop = (accountId: string | null, trigger: string | null) => ({
    modelId: 'm',
    accountId,
    tier: 'standard',
    trigger,
    detail: null,
    at: '',
  });

  it('the answering hop names the environment account (after a rate-limited one)', () => {
    const hops = [hop(STORED, 'rate-limit'), hop(ENV, null)];
    expect(envPayerOf({ account_id: null, outcome: 'ok', hops })).toBe(ENV);
    expect(envPayerOf({ account_id: null, outcome: 'ok', hops: JSON.stringify(hops) })).toBe(ENV);
  });

  it('none for a stored account’s row, an unanswered row, or a stored account answering', () => {
    expect(envPayerOf({ account_id: STORED, outcome: 'ok', hops: [hop(STORED, null)] })).toBeNull();
    expect(envPayerOf({ account_id: null, outcome: 'parked', hops: [hop(ENV, null)] })).toBeNull();
    expect(
      envPayerOf({ account_id: null, outcome: 'ok', hops: [hop(ENV, 'rate-limit'), hop(STORED, null)] }),
    ).toBeNull();
  });
});
