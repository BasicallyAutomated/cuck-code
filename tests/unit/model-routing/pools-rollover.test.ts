import { describe, expect, it } from 'vitest';
import {
  budgetSpent,
  chooseAccount,
  classifySpent,
  decideRollover,
  defaultOrder,
  effectiveStatus,
  isMisbilled,
  type AccountRef,
  type Pool,
} from '@cuckcode/model-routing';

const NOW = '2026-11-12T10:00:00.000Z';
const LATER = '2026-11-12T15:00:00.000Z';
const PAST = '2026-11-12T09:00:00.000Z';

const account = (id: string, over: Partial<AccountRef> = {}): AccountRef => ({
  id,
  kind: 'api-key',
  label: id,
  vendor: 'anthropic',
  serves: [],
  status: { kind: 'active' },
  ...over,
});
const pool = (
  level: Pool['level'],
  ownerId: string | null,
  accountIds: string[],
  borrowFrom: Pool['borrowFrom'] = null,
): Pool => ({
  level,
  ownerId,
  accountIds,
  borrowFrom,
});
const map = (...accounts: AccountRef[]) => new Map(accounts.map((a) => [a.id, a]));
const MODEL = 'anthropic/claude-sonnet-5-5';

describe('A1c.6 pools: most specific wins, order matters, "Billed to" is recorded', () => {
  const accounts = map(account('precision-max'), account('precision-key'), account('personal'));
  const pools = [pool('project', 'p1', ['precision-max', 'precision-key']), pool('person', 'me', ['personal'])];

  it('bills the first usable account of the most specific pool, with position and level', () => {
    const choice = chooseAccount(pools, accounts, { modelId: MODEL, now: NOW });
    expect(choice.kind).toBe('chosen');
    if (choice.kind === 'chosen') {
      expect(choice.account.id).toBe('precision-max');
      expect(choice.reason).toEqual({
        accountId: 'precision-max',
        poolLevel: 'project',
        poolOwnerId: 'p1',
        poolPosition: 0,
        borrowed: false,
      });
    }
  });

  it('falls to the less specific pool only when the work has no pool of its own', () => {
    const choice = chooseAccount([pool('project', 'p1', []), pool('person', 'me', ['personal'])], accounts, {
      modelId: MODEL,
      now: NOW,
    });
    expect(choice.kind === 'chosen' && choice.account.id).toBe('personal');
  });

  it('skips an account that cannot serve the model (a Fireworks key for a Claude model)', () => {
    const fw = account('fw', { vendor: 'fireworks' });
    const choice = chooseAccount([pool('project', 'p1', ['fw', 'precision-key'])], map(fw, account('precision-key')), {
      modelId: MODEL,
      now: NOW,
    });
    expect(choice.kind === 'chosen' && choice.account.id).toBe('precision-key');
  });

  it('default order puts subscriptions before API keys', () => {
    const sub = account('sub', { kind: 'claude-subscription' });
    expect(defaultOrder(['k1', 'sub', 'k2'], map(account('k1'), sub, account('k2')))).toEqual(['sub', 'k1', 'k2']);
  });
});

describe('A1c.7 strict mode and explicit borrowing', () => {
  const limited = (id: string, until: string) =>
    account(id, { status: { kind: 'limited', until, reason: 'rate-limit' } });

  it('a strict pool that is used up parks the work; it never takes another company’s account', () => {
    const accounts = map(limited('a', LATER), limited('b', LATER), account('other-company'));
    const choice = chooseAccount(
      [pool('project', 'p1', ['a', 'b']), pool('organization', 'o2', ['other-company'])],
      accounts,
      { modelId: MODEL, now: NOW },
    );
    expect(choice).toEqual({ kind: 'park', until: LATER, reason: 'rate-limit' });
  });

  it('borrowing from a named fallback pool works only when named, and the row is marked borrowed', () => {
    const accounts = map(limited('a', LATER), account('shared'));
    const pools = [
      pool('project', 'p1', ['a'], { level: 'organization', ownerId: 'o1' }),
      pool('organization', 'o1', ['shared']),
    ];
    const choice = chooseAccount(pools, accounts, { modelId: MODEL, now: NOW });
    expect(choice.kind === 'chosen' && choice.reason).toMatchObject({
      accountId: 'shared',
      borrowed: true,
      poolLevel: 'organization',
    });
    const strict = chooseAccount(
      [pools[0] as Pool, pool('organization', 'o1', ['shared'])].map((p, i) =>
        i === 0 ? { ...p, borrowFrom: null } : p,
      ),
      accounts,
      { modelId: MODEL, now: NOW },
    );
    expect(strict.kind).toBe('park');
  });

  it('with no pool at all there is nobody to bill: park, not a guess', () => {
    expect(chooseAccount([], map(account('x')), { modelId: MODEL, now: NOW })).toEqual({
      kind: 'park',
      until: null,
      reason: 'no-account',
    });
  });
});

describe('A1c.8 no silent key fallback', () => {
  const accounts = map(account('named'), account('first'));
  it('a missing named account is refused, never the first match', () => {
    const choice = chooseAccount([pool('project', 'p1', ['first'])], accounts, {
      modelId: MODEL,
      now: NOW,
      namedAccountId: 'ghost',
    });
    expect(choice).toEqual({ kind: 'refused', why: 'missing-named-account', accountId: 'ghost' });
  });
  it('a named account outside the work’s pool is refused', () => {
    const choice = chooseAccount([pool('project', 'p1', ['first'])], accounts, {
      modelId: MODEL,
      now: NOW,
      namedAccountId: 'named',
    });
    expect(choice).toMatchObject({ kind: 'refused', why: 'named-account-not-in-pool' });
  });
  it('a named account that is limited is refused, and the pool’s next account is not substituted', () => {
    const limited = account('named', { status: { kind: 'limited', until: LATER, reason: 'rate-limit' } });
    const choice = chooseAccount([pool('project', 'p1', ['named', 'first'])], map(limited, account('first')), {
      modelId: MODEL,
      now: NOW,
      namedAccountId: 'named',
    });
    expect(choice).toMatchObject({ kind: 'refused', why: 'named-account-unavailable' });
  });
  it('a named account inside the pool is used', () => {
    const choice = chooseAccount([pool('project', 'p1', ['first', 'named'])], accounts, {
      modelId: MODEL,
      now: NOW,
      namedAccountId: 'named',
    });
    expect(choice.kind === 'chosen' && choice.reason.poolPosition).toBe(1);
  });
});

describe('A1c.9 rollover at step boundaries; return at reset', () => {
  const pools = [pool('project', 'p1', ['a', 'b'])];
  const accounts = map(account('a'), account('b'));

  it('a 429 moves to the next account at a step boundary and marks the spent one limited until reset', () => {
    const signal = classifySpent({ status: 429, headers: { 'retry-after': '120' } }, NOW);
    expect(signal).toEqual({ reason: 'rate-limit', until: '2026-11-12T10:02:00.000Z' });
    const decision = decideRollover({
      spentAccountId: 'a',
      signal: signal ?? { reason: 'rate-limit', until: null },
      pools,
      accounts,
      modelId: MODEL,
      now: NOW,
      at: 'step-boundary',
    });
    expect(decision).toEqual({
      kind: 'next-account',
      accountId: 'b',
      poolPosition: 1,
      borrowed: false,
      limited: { accountId: 'a', until: '2026-11-12T10:02:00.000Z', reason: 'rate-limit' },
    });
  });

  it('never moves in the middle of a tool call', () => {
    const decision = decideRollover({
      spentAccountId: 'a',
      signal: { reason: 'rate-limit', until: LATER },
      pools,
      accounts,
      modelId: MODEL,
      now: NOW,
      at: 'tool-call',
    });
    expect(decision).toEqual({ kind: 'defer' });
  });

  it('parks when the pool is used up, with the earliest reset', () => {
    const spentB = map(account('a'), account('b', { status: { kind: 'limited', until: LATER, reason: 'budget' } }));
    const decision = decideRollover({
      spentAccountId: 'a',
      signal: { reason: 'rate-limit', until: '2026-11-12T11:00:00.000Z' },
      pools,
      accounts: spentB,
      modelId: MODEL,
      now: NOW,
      at: 'step-boundary',
    });
    expect(decision).toEqual({ kind: 'park', until: '2026-11-12T11:00:00.000Z', reason: 'rate-limit' });
  });

  it('the limited account comes back at its reset time, by itself', () => {
    expect(effectiveStatus({ kind: 'limited', until: PAST, reason: 'rate-limit' }, NOW)).toEqual({ kind: 'active' });
    expect(effectiveStatus({ kind: 'limited', until: LATER, reason: 'rate-limit' }, NOW).kind).toBe('limited');
    const back = chooseAccount(
      [pool('project', 'p1', ['a'])],
      map(account('a', { status: { kind: 'limited', until: PAST, reason: 'rate-limit' } })),
      { modelId: MODEL, now: NOW },
    );
    expect(back.kind).toBe('chosen');
  });

  it('knows what counts as spent', () => {
    expect(
      classifySpent({ status: 400, message: 'Your credit balance is too low to access the API' }, NOW)?.reason,
    ).toBe('billing');
    expect(classifySpent({ status: 429, headers: { 'anthropic-ratelimit-requests-reset': LATER } }, NOW)).toEqual({
      reason: 'rate-limit',
      until: LATER,
    });
    expect(classifySpent({ message: 'You’ve hit your usage limit' }, NOW)?.reason).toBe('usage-limit');
    expect(classifySpent({ status: 500 }, NOW)).toBeNull();
    expect(classifySpent({ status: 401, message: 'invalid x-api-key' }, NOW)).toEqual({
      reason: 'key-rejected',
      until: '2026-11-12T11:00:00.000Z',
    });
    expect(classifySpent({ status: 403, message: 'Invalid API key provided' }, NOW)?.reason).toBe('key-rejected');
    // A 403 for a forbidden model or content is the request's problem, not the account's.
    expect(classifySpent({ status: 403, message: 'this model is not available to your organization' }, NOW)).toBeNull();
    expect(classifySpent({ status: 403 }, NOW)).toBeNull();
    expect(budgetSpent({ limit: 10, windowEndsAt: LATER }, 10)).toEqual({ reason: 'budget', until: LATER });
    expect(budgetSpent({ limit: 10, windowEndsAt: LATER }, 9.99)).toBeNull();
    expect(budgetSpent(null, 1e9)).toBeNull();
  });
});

describe('A1c.11 the mis-billed check', () => {
  const pools = [
    pool('project', 'p1', ['a'], { level: 'organization', ownerId: 'o1' }),
    pool('organization', 'o1', ['shared']),
  ];
  it('a row whose account is outside its pool is mis-billed; a marked borrow from the named pool is not', () => {
    expect(isMisbilled({ accountId: 'a', borrowed: false }, pools)).toBe(false);
    expect(isMisbilled({ accountId: 'stranger', borrowed: false }, pools)).toBe(true);
    expect(isMisbilled({ accountId: 'shared', borrowed: false }, pools)).toBe(true);
    expect(isMisbilled({ accountId: 'shared', borrowed: true }, pools)).toBe(false);
    expect(isMisbilled({ accountId: 'stranger', borrowed: true }, pools)).toBe(true);
  });
});
