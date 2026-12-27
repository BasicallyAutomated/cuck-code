/**
 * A stream that goes silent is ended within a bound, whatever heartbeat the hub names (2026-11-25: a half-dead stream
 * held a link for 2.5 minutes). The bound is `silenceLimitMs`; the negative control is the old rule (no cap, 3 beats).
 */
import { describe, expect, it } from 'vitest';
import { silenceLimitMs } from './seams.ts';

describe('silenceLimitMs', () => {
  it('ends a 20 s heartbeat stream after 2 missed beats (40 s)', () => {
    expect(silenceLimitMs(20_000, 2, 60_000)).toBe(40_000);
  });
  it('caps a long heartbeat at 60 s', () => {
    expect(silenceLimitMs(50_000, 2, 60_000)).toBe(60_000);
    expect(silenceLimitMs(120_000, 3, 60_000)).toBe(60_000);
  });
  it('negative control: the old rule (3 beats, no cap) keeps a 50 s heartbeat stream 150 s', () => {
    const old = silenceLimitMs(50_000, 3, Number.POSITIVE_INFINITY);
    expect(old).toBe(150_000);
    expect(silenceLimitMs(50_000, 2, 60_000)).toBeLessThan(old);
  });
});
