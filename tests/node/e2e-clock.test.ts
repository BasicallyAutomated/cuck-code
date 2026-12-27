/**
 * tests/e2e/clock.ts: the e2e clock starts at the mock universe's "now" in UTC, its overrides parse or fail loudly,
 * and the page script moves only what reads the current time (in a fresh realm, as a page would run it).
 */
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { MOCK_EPOCH_MS } from '../../src/mocks/chat.mock.ts';
import {
  atHourOfDay,
  DEFAULT_E2E_START_MS,
  DEFAULT_E2E_TIMEZONE,
  installPageClock,
  resolveE2eClock,
} from '../e2e/clock.ts';

const HOUR = 3_600_000;

/** Runs installPageClock in a new realm (its own Date), then `probe` there. */
function inPage(offsets: readonly number[], probe: string): unknown {
  const install = offsets.map((offset) => `(${installPageClock.toString()})(${String(offset)});`).join('\n');
  return runInNewContext(`${install}\n(${probe})()`);
}

describe('the e2e clock', () => {
  it('starts at MOCK_EPOCH_MS ("now" in the mock universe) in UTC', () => {
    expect(DEFAULT_E2E_START_MS).toBe(MOCK_EPOCH_MS);
    expect(resolveE2eClock({})).toEqual({ startMs: MOCK_EPOCH_MS, timezoneId: DEFAULT_E2E_TIMEZONE });
    expect(DEFAULT_E2E_TIMEZONE).toBe('UTC');
    // Mid-afternoon, far from both day boundaries, on a weekday.
    const start = new Date(DEFAULT_E2E_START_MS);
    expect(start.getUTCHours()).toBe(15);
    expect(start.getUTCDay()).toBe(3);
  });

  it('takes an ISO instant or `real`, and an IANA zone or `system`', () => {
    expect(resolveE2eClock({ E2E_NOW: '2026-09-30T04:30:00Z' }).startMs).toBe(Date.UTC(2026, 8, 30, 4, 30));
    expect(resolveE2eClock({ E2E_NOW: 'real' }).startMs).toBeNull();
    expect(resolveE2eClock({ E2E_TIMEZONE: 'Asia/Tokyo' }).timezoneId).toBe('Asia/Tokyo');
    expect(resolveE2eClock({ E2E_TIMEZONE: 'system' }).timezoneId).toBeNull();
    expect(() => resolveE2eClock({ E2E_NOW: 'yesterday' })).toThrow(/E2E_NOW/);
    expect(() => resolveE2eClock({ E2E_TIMEZONE: 'Mars/Olympus' })).toThrow(/E2E_TIMEZONE/);
  });

  it('moves Date.now(), new Date() and Date() by the offset, and nothing else', () => {
    const offset = -40 * 24 * HOUR;
    const seen = inPage(
      [offset],
      `() => ({
        now: Date.now(),
        created: new Date().getTime(),
        string: Date(),
        fixed: new Date(0).getTime(),
        parsed: Date.parse('1970-01-02T00:00:00Z'),
        utc: Date.UTC(1970, 0, 1),
        instance: new Date() instanceof Date,
        subclass: new (class extends Date {})().getTime(),
      })`,
    ) as Record<string, unknown>;
    const expected = Date.now() + offset;
    expect(Math.abs((seen['now'] as number) - expected)).toBeLessThan(5_000);
    expect(Math.abs((seen['created'] as number) - expected)).toBeLessThan(5_000);
    expect(Math.abs((seen['subclass'] as number) - expected)).toBeLessThan(5_000);
    expect(Math.abs(Date.parse(seen['string'] as string) - expected)).toBeLessThan(5_000);
    expect(seen).toMatchObject({ fixed: 0, parsed: 24 * HOUR, utc: 0, instance: true });
  });

  it('a second install (a re-pin) only moves the offset', () => {
    const now = inPage([-10 * HOUR, 5 * HOUR], '() => Date.now()') as number;
    expect(Math.abs(now - (Date.now() + 5 * HOUR))).toBeLessThan(5_000);
  });

  it('finds an hour of the same day in a zone', () => {
    const afternoon = Date.UTC(2026, 8, 30, 15, 0, 0);
    expect(atHourOfDay(afternoon, 9, 'UTC')).toBe(Date.UTC(2026, 8, 30, 9));
    // 15:00 UTC is 00:00 the next day in Tokyo (UTC+9).
    expect(atHourOfDay(afternoon, 9, 'Asia/Tokyo')).toBe(Date.UTC(2026, 9, 1, 0));
    expect(atHourOfDay(afternoon + 1234, 0, 'UTC')).toBe(Date.UTC(2026, 8, 30));
  });
});
