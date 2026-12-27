import { describe, expect, it } from 'vitest';
import { memoryLimitBytes, planVitestPool, VITEST_MAIN_GB, VITEST_WORKER_GB } from './memory.ts';

const GB = 1024 ** 3;

/** A fake file system: path → contents; anything else throws like a missing file. */
const files =
  (entries: Record<string, string>) =>
  (file: string): string => {
    const text = entries[file];
    if (text === undefined) throw new Error(`ENOENT ${file}`);
    return text;
  };

describe('memoryLimitBytes', () => {
  it('takes the tightest memory.max on the way up from the process cgroup', () => {
    const read = files({
      '/proc/self/cgroup': '0::/user.slice/user-1000.slice/run-r1.scope\n',
      '/sys/fs/cgroup/user.slice/user-1000.slice/run-r1.scope/memory.max': `${String(16 * GB)}\n`,
      '/sys/fs/cgroup/user.slice/user-1000.slice/memory.max': 'max\n',
      '/sys/fs/cgroup/user.slice/memory.max': `${String(100 * GB)}\n`,
    });
    expect(memoryLimitBytes(read, 128 * GB)).toBe(16 * GB);
  });

  it('is the machine total with no limit set, and without cgroup v2', () => {
    const unlimited = files({ '/proc/self/cgroup': '0::/a\n', '/sys/fs/cgroup/a/memory.max': 'max\n' });
    expect(memoryLimitBytes(unlimited, 64 * GB)).toBe(64 * GB);
    expect(memoryLimitBytes(files({}), 64 * GB)).toBe(64 * GB);
    expect(memoryLimitBytes(files({ '/proc/self/cgroup': '1:memory:/a\n' }), 64 * GB)).toBe(64 * GB);
  });
});

describe('planVitestPool', () => {
  const cost = (parallel: number, workers: number): number => parallel * (VITEST_MAIN_GB + workers * VITEST_WORKER_GB);

  it('lowers the pool that OOM-killed the first W1 T3 (7 × 6 in a 16 GB scope) until it fits', () => {
    const plan = planVitestPool({ parallel: 7, workers: 6, limitBytes: 16 * GB, reserveGb: 4 });
    expect(plan.memoryBound).toBe(true);
    expect(cost(plan.parallel, plan.workers)).toBeLessThanOrEqual(12);
    expect(plan.workers).toBeGreaterThanOrEqual(2);
    expect(plan.parallel).toBeGreaterThanOrEqual(1);
    // Negative control: the pool it replaced does not fit.
    expect(cost(7, 6)).toBeGreaterThan(12);
  });

  it('leaves a pool that fits alone', () => {
    expect(planVitestPool({ parallel: 2, workers: 4, limitBytes: 64 * GB, reserveGb: 4 })).toEqual({
      parallel: 2,
      workers: 4,
      memoryBound: false,
    });
  });

  it('never lowers an explicit count', () => {
    const plan = planVitestPool({
      parallel: 7,
      workers: 6,
      limitBytes: 16 * GB,
      reserveGb: 4,
      requestedParallel: '5',
      requestedWorkers: '3',
    });
    expect(plan).toMatchObject({ parallel: 5, workers: 3 });
  });

  it('ignores an explicit count that is not a positive integer', () => {
    const plan = planVitestPool({
      parallel: 2,
      workers: 4,
      limitBytes: 64 * GB,
      reserveGb: 0,
      requestedParallel: 'lots',
      requestedWorkers: '0',
    });
    expect(plan).toMatchObject({ parallel: 2, workers: 4 });
  });
});
