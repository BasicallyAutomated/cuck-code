/**
 * A3.10, learned requests (server/features/fleet/learned.ts): a job's default request equals the last run's peak
 * plus the margin (rounded up, never below the floor); an override wins field by field; with no history the
 * caller's default applies. The peak tracker keeps each job's maximum and forgets it at the end.
 */
import { describe, expect, it } from 'vitest';
import {
  chooseRequest,
  commandKey,
  DEFAULT_LEARN_POLICY,
  learnedRequest,
  PeakTracker,
} from '../../../server/features/fleet/learned.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

describe('learned requests', () => {
  it('equals the last peak plus the margin', () => {
    // 4 GiB peak + 25% = 5 GiB exactly (a multiple of 64 MiB); 2 cores + 25% = 2.5.
    expect(learnedRequest({ memoryBytes: 4 * GIB, cores: 2 })).toEqual({ memoryBytes: 5 * GIB, cores: 2.5 });
    // 1000 MiB + 25% = 1250 MiB, up to the next 64 MiB step: 1280 MiB.
    expect(learnedRequest({ memoryBytes: 1000 * MIB, cores: 1 }).memoryBytes).toBe(1280 * MIB);
  });

  it('never asks below the floor', () => {
    expect(learnedRequest({ memoryBytes: 10 * MIB, cores: 0.1 })).toEqual(DEFAULT_LEARN_POLICY.floor);
  });

  it('chooses override, then learned, then the default — and says which', () => {
    const fallback = { memoryBytes: 2 * GIB, cores: 2 };
    expect(chooseRequest({ override: null, peak: null, fallback })).toEqual({ request: fallback, source: 'default' });
    expect(chooseRequest({ override: null, peak: { memoryBytes: 4 * GIB, cores: 2 }, fallback })).toEqual({
      request: { memoryBytes: 5 * GIB, cores: 2.5 },
      source: 'learned',
    });
    expect(
      chooseRequest({ override: { memoryBytes: 8 * GIB }, peak: { memoryBytes: 4 * GIB, cores: 2 }, fallback }),
    ).toEqual({ request: { memoryBytes: 8 * GIB, cores: 2.5 }, source: 'override' });
    expect(chooseRequest({ override: {}, peak: null, fallback }).source).toBe('default');
  });

  it('keys a command by its words, not its spacing', () => {
    expect(commandKey('  pnpm   test\t--run ')).toBe('pnpm test --run');
    expect(commandKey('x'.repeat(900))).toHaveLength(400);
  });

  it('tracks a job’s peak and forgets it when read', () => {
    const peaks = new PeakTracker();
    peaks.observe('j', { memoryBytes: 3 * GIB });
    peaks.observe('j', { memoryBytes: 2 * GIB, cores: 1.5 });
    peaks.observe('j', { memoryBytes: 6 * GIB });
    expect(peaks.take('j')).toEqual({ memoryBytes: 6 * GIB, cores: 1.5 });
    expect(peaks.take('j')).toBeNull();
    peaks.observe('nothing', {});
    expect(peaks.take('nothing')).toBeNull();
  });
});
