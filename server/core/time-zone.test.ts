/**
 * The person's time (2026-12-12): an instant as they read it, what an agent is told, and a harness run's TZ and prompt.
 * Negative control: before, the [deploy] note and every engine run used the server's UTC and no agent was told the
 * person's zone (no inPersonTime, no localClock).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { engineEnv } from '../features/engines/sign-in.ts';
import { inPersonTime } from '../features/engines/run.ts';
import { isTimeZone, localClock, personTimeNote } from './time-zone.ts';

const AT = new Date('2026-12-11T23:34:00.000Z');

describe('the person’s time', () => {
  it('says an instant in their zone with its name, and in UTC (named) without one', () => {
    expect(localClock(AT, 'America/Chicago')).toBe('5:34 PM CST');
    expect(localClock(AT, null)).toBe('23:34 UTC');
    expect(isTimeZone('America/Chicago')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });

  it('tells the agent the zone and the time there, not UTC', () => {
    const note = personTimeNote('America/Chicago', AT);
    expect(note).toContain('America/Chicago');
    expect(note).toContain('Friday, December 11, 2026 at 5:34 PM CST');
    expect(note).toContain('not UTC');
  });

  it('runs a harness with TZ set to the zone, through the env allowlist, and its prompt says the time', () => {
    const { hostEnv, systemPrompt } = inPersonTime('America/Chicago', { PATH: '/bin', TZ: 'UTC' }, 'Be brief.', AT);
    expect(hostEnv?.['TZ']).toBe('America/Chicago');
    expect(systemPrompt).toMatch(/^Be brief\.\n\nThe person's time zone is America\/Chicago\./);
    const env = engineEnv(hostEnv ?? {}, { kind: 'claude-config', accountId: 'a1', configDir: '/c', homeDir: '/h' });
    expect(env['TZ']).toBe('America/Chicago');
    // No zone: nothing changes.
    expect(inPersonTime(null, { TZ: 'UTC' }, undefined, AT)).toEqual({
      hostEnv: { TZ: 'UTC' },
      systemPrompt: undefined,
    });
  });

  it('property: every known zone formats any instant with a zone name, and no zone always says UTC', () => {
    const zones = Intl.supportedValuesOf('timeZone').slice(0, 60);
    fc.assert(
      fc.property(
        fc.date({ min: new Date('1990-01-01'), max: new Date('2090-01-01'), noInvalidDate: true }),
        fc.constantFrom(...zones),
        (at, zone) => {
          expect(localClock(at, zone)).toMatch(/\d:\d\d [AP]M \S+$/u);
          expect(localClock(at, null)).toMatch(/^\d\d:\d\d UTC$/u);
        },
      ),
    );
  });
});
