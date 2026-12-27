/**
 * The hub page's session-refresh rules (src/platform/hub-session-refresh.ts): the wait after a refusal, the shared
 * record's shape, and a tab whose storage refuses still backing off on its own.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createHubRefreshGovernor,
  HUB_REFRESH_POLICY,
  parseRefreshState,
  refusalWaitMs,
  sessionFingerprint,
} from '../../../src/platform/hub-session-refresh.ts';

describe('refusalWaitMs', () => {
  it('doubles from the base, half of it jitter, up to the cap; never under Retry-After; quiet after the last', () => {
    const { baseMs, maxMs, quietMs, giveUpAfter } = HUB_REFRESH_POLICY;
    expect(refusalWaitMs(1, undefined, 0)).toBe(baseMs / 2);
    expect(refusalWaitMs(1, undefined, 1)).toBe(baseMs);
    expect(refusalWaitMs(2, undefined, 1)).toBe(baseMs * 2);
    expect(refusalWaitMs(3, undefined, 1)).toBe(Math.min(maxMs, baseMs * 4));
    expect(refusalWaitMs(1, 90_000, 0)).toBe(90_000);
    expect(refusalWaitMs(giveUpAfter, undefined, 0)).toBe(quietMs / 2);
    for (let n = 1; n < giveUpAfter; n += 1) expect(refusalWaitMs(n, undefined, 1)).toBeLessThanOrEqual(maxMs);
  });
});

describe('the shared record', () => {
  it('reads only its own versioned shape', () => {
    const good = { v: 1, okAt: null, refusals: 2, nextAt: 5, session: 'abcd1234' };
    expect(parseRefreshState(good)).toEqual(good);
    for (const bad of [null, 'x', { ...good, v: 2 }, { ...good, refusals: '2' }, { ...good, okAt: 'now' }]) {
      expect(parseRefreshState(bad)).toBeNull();
    }
  });

  it('fingerprints the CSRF cookie without keeping it', () => {
    const csrf = 'c5'.repeat(32);
    expect(sessionFingerprint(csrf)).toMatch(/^[0-9a-f]{8}$/);
    expect(sessionFingerprint(csrf)).not.toBe(sessionFingerprint('d7'.repeat(32)));
    expect(sessionFingerprint(null)).toBeNull();
  });
});

describe('a tab whose storage refuses', () => {
  it('still backs off on its own after a refusal', async () => {
    let clock = 0;
    const ask = vi.fn(() => Promise.resolve({ ok: false }));
    const quiet = createHubRefreshGovernor({
      ask,
      shared: { exclusive: (task) => task(), read: () => null, write: () => undefined },
      csrf: () => null,
      now: () => clock,
      random: () => 0,
    });
    expect(await quiet.refresh()).toBe(false);
    clock += 1_000;
    expect(await quiet.refresh()).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    clock += HUB_REFRESH_POLICY.baseMs;
    expect(await quiet.refresh()).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
  });
});
