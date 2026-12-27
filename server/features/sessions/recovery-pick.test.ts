import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pickRecoveryAccount, recoveryFirstRunAt, RECOVERY_BUFFER_MS } from './recovery-pick.ts';
import { accountsToCycle, NO_RECOVERY_SETTINGS, type RecoverySettings } from './recovery-settings.ts';
import { automationAvailable } from './recovery-store.ts';

const now = new Date('2026-12-13T19:00:00Z');
const later = new Date('2026-12-13T20:00:00Z');
const earliest = new Date('2026-12-13T19:30:00Z');

const settings = (patch: Partial<RecoverySettings>): RecoverySettings => ({ ...NO_RECOVERY_SETTINGS, ...patch });

describe('pickRecoveryAccount', () => {
  it('both settings off: the caller cancels the recovery', () => {
    expect(pickRecoveryAccount(settings({}), new Map(), 'a', now)).toEqual({ account: null, retryAt: null });
  });

  it('cycling picks the first available, skipping a held one', () => {
    const holds = new Map<string, Date | null>([['a', later]]);
    expect(pickRecoveryAccount(settings({ accountCycling: true, accountCycle: ['a', 'b'] }), holds, null, now)).toEqual(
      { account: 'b', retryAt: null },
    );
  });

  it('cycling wraps to a later candidate (current goes last)', () => {
    // Cycle [a,b], current b -> order [a? no: starts after b, wraps] = [a, b]; hold both but b's reset passed.
    const holds = new Map<string, Date | null>([
      ['a', later],
      ['b', null],
    ]);
    expect(pickRecoveryAccount(settings({ accountCycling: true, accountCycle: ['a', 'b'] }), holds, 'b', now)).toEqual({
      account: null,
      retryAt: new Date(later.getTime() + RECOVERY_BUFFER_MS),
    });
    // b is free (reset at `now` counts as available): the order [a, b] finds a held, then b available.
    const past = new Map<string, Date | null>([
      ['a', later],
      ['b', now],
    ]);
    expect(pickRecoveryAccount(settings({ accountCycling: true, accountCycle: ['a', 'b'] }), past, 'b', now)).toEqual({
      account: 'b',
      retryAt: null,
    });
  });

  it('all held: retry 5 minutes past the earliest known future reset', () => {
    const holds = new Map<string, Date | null>([
      ['a', later],
      ['b', earliest],
    ]);
    expect(pickRecoveryAccount(settings({ accountCycling: true, accountCycle: ['a', 'b'] }), holds, null, now)).toEqual(
      { account: null, retryAt: new Date(earliest.getTime() + RECOVERY_BUFFER_MS) },
    );
  });

  it('all held with unknown resets: no retry, give up', () => {
    const holds = new Map<string, Date | null>([
      ['a', null],
      ['b', null],
    ]);
    expect(pickRecoveryAccount(settings({ accountCycling: true, accountCycle: ['a', 'b'] }), holds, null, now)).toEqual(
      { account: null, retryAt: null },
    );
  });

  it('cycling on with an empty list: nothing eligible, retryAt null', () => {
    expect(pickRecoveryAccount(settings({ accountCycling: true, accountCycle: [] }), new Map(), 'a', now)).toEqual({
      account: null,
      retryAt: null,
    });
  });

  it('autoResume only, no hold: the current account passes through (including null)', () => {
    expect(pickRecoveryAccount(settings({ autoResume: true }), new Map(), 'a', now)).toEqual({
      account: 'a',
      retryAt: null,
    });
    expect(pickRecoveryAccount(settings({ autoResume: true }), new Map(), null, now)).toEqual({
      account: null,
      retryAt: null,
    });
  });

  it('autoResume only, held with a known future reset: retry 5 minutes past that reset', () => {
    const holds = new Map<string, Date | null>([['a', later]]);
    expect(pickRecoveryAccount(settings({ autoResume: true }), holds, 'a', now)).toEqual({
      account: 'a',
      retryAt: new Date(later.getTime() + RECOVERY_BUFFER_MS),
    });
  });

  it('autoResume only, held with an unknown reset: give up (both null)', () => {
    const holds = new Map<string, Date | null>([['a', null]]);
    expect(pickRecoveryAccount(settings({ autoResume: true }), holds, 'a', now)).toEqual({
      account: null,
      retryAt: null,
    });
  });

  it('a reset exactly at `now` counts as available', () => {
    const holds = new Map<string, Date | null>([['a', now]]);
    expect(pickRecoveryAccount(settings({ autoResume: true }), holds, 'a', now)).toEqual({
      account: 'a',
      retryAt: null,
    });
    expect(pickRecoveryAccount(settings({ accountCycling: true, accountCycle: ['a'] }), holds, null, now)).toEqual({
      account: 'a',
      retryAt: null,
    });
  });
});

describe('a reset past the latest instant a Date can hold (a corrupt or absurd stored reset)', () => {
  // ECMA-262 caps a Date at 8.64e15 ms from the epoch (+275760-09-13T00:00:00.000Z): a reset within the buffer of
  // that cap has no representable wake-up, and adding the buffer anyway gave an Invalid Date (a NaN runAt).
  const nearLatest = new Date('+275760-09-12T23:55:00.001Z');
  const epoch = new Date(0);

  it('recoveryFirstRunAt never answers an Invalid Date: it falls back to the buffer past now, as for an unknown reset', () => {
    const runAt = recoveryFirstRunAt(nearLatest, epoch);
    expect(Number.isNaN(runAt.getTime())).toBe(false);
    expect(runAt.getTime()).toBe(epoch.getTime() + RECOVERY_BUFFER_MS);
  });

  it('auto resume held on such a reset gives up, like an unknown reset, instead of a retry at an Invalid Date', () => {
    const holds = new Map<string, Date | null>([['a', nearLatest]]);
    expect(pickRecoveryAccount(settings({ autoResume: true }), holds, 'a', epoch)).toEqual({
      account: null,
      retryAt: null,
    });
  });

  it('cycling never retries at an Invalid Date: an unschedulable reset is skipped like an unknown one', () => {
    const holds = new Map<string, Date | null>([['a', nearLatest]]);
    expect(pickRecoveryAccount(settings({ accountCycling: true, accountCycle: ['a'] }), holds, null, epoch)).toEqual({
      account: null,
      retryAt: null,
    });
  });
});

describe('pickRecoveryAccount (properties)', () => {
  const id = fc.constantFrom('a', 'b', 'c', 'd');
  const settingsArb: fc.Arbitrary<RecoverySettings> = fc.record({
    autoResume: fc.boolean(),
    accountCycling: fc.boolean(),
    accountCycle: fc.array(id, { maxLength: 4 }),
  });
  const holdsArb: fc.Arbitrary<ReadonlyMap<string, Date | null>> = fc
    .array(fc.tuple(id, fc.oneof(fc.constant(null), fc.date({ noInvalidDate: true }))), { maxLength: 4 })
    .map((entries) => new Map(entries));

  it('both settings off always cancels', () => {
    fc.assert(
      fc.property(holdsArb, fc.option(id, { nil: null }), fc.date({ noInvalidDate: true }), (holds, current, now) => {
        expect(pickRecoveryAccount({ ...NO_RECOVERY_SETTINGS }, holds, current, now)).toEqual({
          account: null,
          retryAt: null,
        });
      }),
    );
  });

  it('the pick never violates the shape, the availability, or the retry rules, for any input', () => {
    fc.assert(
      fc.property(
        settingsArb,
        holdsArb,
        fc.option(id, { nil: null }),
        fc.date({ noInvalidDate: true }),
        (s, holds, current, now) => {
          const pick = pickRecoveryAccount(s, holds, current, now);
          // Shape (read as unknown: the check is at run time, past what the type promises).
          const account: unknown = pick.account;
          expect(typeof account === 'string' || account === null).toBe(true);
          expect(pick.retryAt === null || pick.retryAt instanceof Date).toBe(true);
          // A retry is always strictly in the future (a reset exactly at `now` is available, never a retry).
          if (pick.retryAt !== null) expect(pick.retryAt.getTime()).toBeGreaterThan(now.getTime());
          // The account is eligible — it is either a cycle candidate or the chat's own account; the decision never
          // invents one. And the pick distinguishes its two kinds: with no retry it runs NOW, so the account IS
          // automation-available now; with a retry it points into the future, so the account is either null (a
          // cycling retry) or the account whose KNOWN reset equals that retryAt minus the buffer (auto resume) —
          // never an unknown-reset hold.
          if (pick.retryAt === null) {
            if (pick.account !== null) {
              expect(automationAvailable(holds, pick.account, now)).toBe(true);
            }
          } else if (pick.account !== null) {
            expect(holds.get(pick.account)).not.toBeNull();
            expect(holds.get(pick.account)?.getTime()).toBe(pick.retryAt.getTime() - RECOVERY_BUFFER_MS);
          }
          if (pick.account !== null) {
            expect(pick.account === current || accountsToCycle(s, current).includes(pick.account)).toBe(true);
          }
          // A non-null retry sits exactly the buffer past a known FUTURE reset among the candidates (cycling), or
          // past the current account's own future hold (auto resume): always a reset one of those accounts has.
          if (pick.retryAt !== null) {
            const pool = s.accountCycling ? accountsToCycle(s, current) : current === null ? [] : [current];
            const resets = pool
              .map((accountId) => holds.get(accountId))
              .filter((r): r is Date => r !== null && r !== undefined && r.getTime() > now.getTime());
            expect(resets.some((r) => r.getTime() === (pick.retryAt?.getTime() ?? NaN) - RECOVERY_BUFFER_MS)).toBe(
              true,
            );
            // And when cycling retries, it is the buffer past the EARLIEST such reset.
            if (s.accountCycling && resets.length > 0) {
              expect(pick.retryAt.getTime()).toBe(Math.min(...resets.map((r) => r.getTime())) + RECOVERY_BUFFER_MS);
            }
          }
        },
      ),
    );
  });

  it('every retry is strictly more than the buffer past now: automation never fires at the hold boundary, for any input', () => {
    fc.assert(
      fc.property(
        settingsArb,
        holdsArb,
        fc.option(id, { nil: null }),
        fc.date({ noInvalidDate: true }),
        (s, holds, current, now) => {
          const pick = pickRecoveryAccount(s, holds, current, now);
          // Only KNOWN FUTURE resets produce a retry (a past reset is already available), so the retry is the
          // buffer past a time strictly after `now` — never at or before the hold's own boundary.
          if (pick.retryAt !== null) expect(pick.retryAt.getTime()).toBeGreaterThan(now.getTime() + RECOVERY_BUFFER_MS);
        },
      ),
    );
  });

  // The latest instant a Date holds, and the latest one the buffer can still be added to. `now` is the server's clock,
  // a real instant, so its generator stops there; a reset is text a harness printed, so it ranges over every Date.
  const LATEST_MS = 8.64e15;
  const clockArb = fc.date({ noInvalidDate: true, max: new Date(LATEST_MS - RECOVERY_BUFFER_MS) });
  // Every Date, with the last minutes before the cap drawn often (plain fc.date reaches them only by chance).
  const anyDateArb = fc.oneof(
    fc.date({ noInvalidDate: true }),
    fc.integer({ min: LATEST_MS - 2 * RECOVERY_BUFFER_MS, max: LATEST_MS }).map((ms) => new Date(ms)),
  );

  it('recoveryFirstRunAt: runAt minus the buffer is exactly its base — the reset when known and schedulable, now otherwise — for any input', () => {
    fc.assert(
      fc.property(fc.option(anyDateArb, { nil: null }), clockArb, (resetAt, now) => {
        const runAt = recoveryFirstRunAt(resetAt, now);
        expect(Number.isNaN(runAt.getTime())).toBe(false);
        // A reset counts when the buffer can be added to it; otherwise (unknown, or past the last instant) `now` does.
        const base = resetAt !== null && resetAt.getTime() + RECOVERY_BUFFER_MS <= LATEST_MS ? resetAt : now;
        // Round trip: subtracting the buffer un-derives the base it was added to.
        expect(runAt.getTime() - RECOVERY_BUFFER_MS).toBe(base.getTime());
      }),
    );
  });

  it('no input, however absurd (any reset, any clock), ever gives an Invalid Date', () => {
    const holdsNearCap: fc.Arbitrary<ReadonlyMap<string, Date | null>> = fc
      .array(fc.tuple(id, fc.oneof(fc.constant(null), anyDateArb)), { maxLength: 4 })
      .map((entries) => new Map(entries));
    fc.assert(
      fc.property(
        settingsArb,
        holdsNearCap,
        fc.option(id, { nil: null }),
        anyDateArb,
        fc.option(anyDateArb, { nil: null }),
        (s, holds, current, now, resetAt) => {
          expect(Number.isNaN(recoveryFirstRunAt(resetAt, now).getTime())).toBe(false);
          const pick = pickRecoveryAccount(s, holds, current, now);
          if (pick.retryAt !== null) {
            expect(Number.isNaN(pick.retryAt.getTime())).toBe(false);
            expect(pick.retryAt.getTime()).toBeGreaterThan(now.getTime() + RECOVERY_BUFFER_MS);
          }
        },
      ),
    );
  });
});
