/**
 * Pure-function tests for the usage-recovery store (migration 0041, ./recovery-store.ts): `automationAvailable`
 * (no hold, reset in the future, reset in the past, reset exactly now, an unknown reset). The database functions
 * are exercised where a real store runs; this file checks the one pure rule with no database.
 */
import { describe, expect, it } from 'vitest';
import { automationAvailable } from './recovery-store.ts';

const now = new Date('2026-12-13T20:00:00.000Z');

describe('automationAvailable', () => {
  it('is true for an account with no hold at all', () => {
    const holds = new Map<string, Date | null>();
    expect(automationAvailable(holds, 'acct-a', now)).toBe(true);
  });

  it('is true for a hold whose reset is in the past', () => {
    const holds = new Map<string, Date | null>([['acct-a', new Date('2026-12-13T19:00:00.000Z')]]);
    expect(automationAvailable(holds, 'acct-a', now)).toBe(true);
  });

  it('is false for a hold whose reset is still in the future', () => {
    const holds = new Map<string, Date | null>([['acct-a', new Date('2026-12-13T21:00:00.000Z')]]);
    expect(automationAvailable(holds, 'acct-a', now)).toBe(false);
  });

  it('is true when the reset is exactly now (at or before counts)', () => {
    const holds = new Map<string, Date | null>([['acct-a', new Date(now.getTime())]]);
    expect(automationAvailable(holds, 'acct-a', now)).toBe(true);
  });

  it('is false for an unknown (null) reset, whenever the account is held', () => {
    const holds = new Map<string, Date | null>([['acct-a', null]]);
    expect(automationAvailable(holds, 'acct-a', now)).toBe(false);
  });

  it('leaves an unheld account alone even when another account is held', () => {
    const holds = new Map<string, Date | null>([
      ['acct-a', new Date('2026-12-13T21:00:00.000Z')],
      ['acct-b', null],
    ]);
    expect(automationAvailable(holds, 'acct-c', now)).toBe(true);
    expect(automationAvailable(holds, 'acct-a', now)).toBe(false);
    expect(automationAvailable(holds, 'acct-b', now)).toBe(false);
  });
});
