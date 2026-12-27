/**
 * A lease's limits on a worker (A3.9; DESIGN.md § Resource reservations › Enforcement): how a worker reads them off
 * `session.open`, and which runner profile a Sandbox lease gets. What the hub sends per level (Full: none) is
 * the server's placement test's, so this file holds without the server.
 */
import { describe, expect, it } from 'vitest';
import { sessionLimits } from '../../../packages/tool-host/src/protocol/worker.ts';
import { largestProfileWithin } from '../../../runner/src/worker-mode/index.ts';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

describe('a worker reads the limits off session.open (sessionLimits)', () => {
  it('absent or null: none', () => {
    expect(sessionLimits({})).toBeNull();
    expect(sessionLimits({ limits: null })).toBeNull();
  });
  it('a well-formed request, with or without a process cap', () => {
    expect(sessionLimits({ limits: { memoryBytes: 512 * MIB, cores: 1.5, pids: 64 } })).toEqual({
      memoryBytes: 512 * MIB,
      cores: 1.5,
      pids: 64,
    });
    expect(sessionLimits({ limits: { memoryBytes: 1024, cores: 2 } })).toEqual({ memoryBytes: 1024, cores: 2 });
  });
  it.each([
    ['a string', '8G'],
    ['an array', [1, 2]],
    ['zero bytes', { memoryBytes: 0, cores: 1 }],
    ['negative bytes', { memoryBytes: -5, cores: 1 }],
    ['fractional bytes', { memoryBytes: 1.5, cores: 1 }],
    ['bytes past 2^53', { memoryBytes: 2 ** 53, cores: 1 }],
    ['zero cores', { memoryBytes: 1024, cores: 0 }],
    ['infinite cores', { memoryBytes: 1024, cores: Infinity }],
    ['no cores', { memoryBytes: 1024 }],
    ['no memory', { cores: 1 }],
    ['zero processes', { memoryBytes: 1024, cores: 1, pids: 0 }],
    ['fractional processes', { memoryBytes: 1024, cores: 1, pids: 2.5 }],
    ['an unknown field', { memoryBytes: 1024, cores: 1, swap: true }],
  ])('malformed (%s): invalid, never "no limits"', (_what, limits) => {
    expect(sessionLimits({ limits })).toBe('invalid');
  });
});

describe('a Sandbox lease gets the largest runner profile within its request (largestProfileWithin)', () => {
  const profiles = {
    small: { memoryBytes: 256 * MIB, cpus: 1, pids: 128 },
    medium: { memoryBytes: 1 * GIB, cpus: 2, pids: 256 },
    large: { memoryBytes: 4 * GIB, cpus: 4, pids: 512 },
  };
  it('the biggest that fits on memory, cpus and processes', () => {
    expect(largestProfileWithin(profiles, { memoryBytes: 2 * GIB, cores: 2 })).toBe('medium');
    expect(largestProfileWithin(profiles, { memoryBytes: 8 * GIB, cores: 8 })).toBe('large');
    expect(largestProfileWithin(profiles, { memoryBytes: 8 * GIB, cores: 1.5 })).toBe('small');
    expect(largestProfileWithin(profiles, { memoryBytes: 8 * GIB, cores: 8, pids: 300 })).toBe('medium');
  });
  it('a profile exactly the request fits', () => {
    expect(largestProfileWithin(profiles, { memoryBytes: 1 * GIB, cores: 2, pids: 256 })).toBe('medium');
  });
  it('none fits: null (the worker refuses the session, never a bigger container)', () => {
    expect(largestProfileWithin(profiles, { memoryBytes: 128 * MIB, cores: 4 })).toBeNull();
    expect(largestProfileWithin(profiles, { memoryBytes: 8 * GIB, cores: 0.5 })).toBeNull();
    expect(largestProfileWithin(profiles, { memoryBytes: 8 * GIB, cores: 8, pids: 64 })).toBeNull();
  });
  it('equal memory: more cpus wins; a full tie goes to the name first in order', () => {
    const tied = {
      b: { memoryBytes: GIB, cpus: 1, pids: 64 },
      a: { memoryBytes: GIB, cpus: 1, pids: 64 },
      c: { memoryBytes: GIB, cpus: 2, pids: 64 },
    };
    expect(largestProfileWithin(tied, { memoryBytes: GIB, cores: 2 })).toBe('c');
    expect(largestProfileWithin(tied, { memoryBytes: GIB, cores: 1 })).toBe('a');
  });
});
