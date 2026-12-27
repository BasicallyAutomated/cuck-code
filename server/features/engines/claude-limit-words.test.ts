/**
 * A usage limit's reset said in words (2026-12-11). Claude Code said; the
 * parser read only `|<epoch>`, so the account was marked out for its one-hour guess and the app showed that guess as
 * the reset. Now the words are read: the next such time in the named zone (UTC when none), or the named date.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { usageLimitOf, wordedResetOf } from './claude-stream.ts';

const at = (iso: string) => new Date(iso);

describe('a reset said in words', () => {
  it('reads the Precision account’s message as 1am UTC the next day', () => {
    expect(usageLimitOf("You've hit your weekly limit · resets 1am (UTC)", at('2026-12-11T04:20:23Z'))).toEqual({
      resetsAt: '2026-12-12T01:00:00.000Z',
    });
  });

  it('reads a time in a named zone, minutes, and a date', () => {
    expect(wordedResetOf('resets 6:59pm (America/Chicago)', at('2026-12-11T04:20:00Z'))).toBe(
      '2026-12-12T00:59:00.000Z',
    );
    expect(wordedResetOf('Your limit resets Dec 13, 2pm (UTC)', at('2026-12-11T04:20:00Z'))).toBe(
      '2026-12-13T14:00:00.000Z',
    );
    expect(wordedResetOf('resets Jan 2 at 9am (UTC)', at('2026-12-30T10:00:00Z'))).toBe('2027-01-02T09:00:00.000Z');
  });

  it('reads nothing where there is no time, or an unknown zone', () => {
    expect(wordedResetOf('Claude AI usage limit reached', at('2026-12-11T04:20:00Z'))).toBeNull();
    expect(wordedResetOf('resets 3pm (Mars/Olympus)', at('2026-12-11T04:20:00Z'))).toBeNull();
  });

  it('for any moment and any hour: the reset is the next such time, within a day, at that wall-clock time', () => {
    const zones = ['UTC', 'America/Chicago', 'Europe/Berlin', 'Asia/Kolkata'] as const;
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2030, 0, 1) }),
        fc.integer({ min: 1, max: 12 }),
        fc.constantFrom('am', 'pm'),
        fc.constantFrom(...zones),
        (nowMs, hour, half, zone) => {
          const now = new Date(nowMs);
          const iso = wordedResetOf(`resets ${String(hour)}${half} (${zone})`, now);
          expect(iso).not.toBeNull();
          const reset = Date.parse(iso ?? '');
          expect(reset).toBeGreaterThan(nowMs);
          expect(reset - nowMs).toBeLessThanOrEqual(25 * 3_600_000);
          const wall = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hour12: true })
            .format(new Date(reset))
            .toLowerCase()
            .replace(/\s/g, '');
          expect(wall).toBe(`${String(hour)}${half}`);
        },
      ),
    );
  });
});
