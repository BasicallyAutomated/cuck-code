/**
 * Memory-aware sizing for gates that start several vitest processes at once (check:capabilities). The load rule in
 * load.ts sizes by cores, which is right on an idle laptop and wrong inside a capped scope on a 48-thread rig: the
 * first T3 at W1 started 7 vitest processes of 6 workers each inside a 16 GB scope, and the scope's OOM killer ended
 * the run in 12 s (exit 143). So a pool is also bounded by the memory it may use: the tightest cgroup v2
 * `memory.max` on the way up from this process's cgroup, or the machine's total when there is none.
 */
import { readFileSync } from 'node:fs';
import os from 'node:os';

const GB = 1024 ** 3;

/** What one vitest process costs besides its workers (its main thread, the transform cache). */
export const VITEST_MAIN_GB = 1;
/** What one unit-project vitest worker costs at its peak (jsdom, the app's module graph). */
export const VITEST_WORKER_GB = 1.25;

type Read = (file: string) => string;

const readText: Read = (file) => readFileSync(file, 'utf8');

/**
 * The tightest cgroup v2 memory limit over this process's cgroup and its ancestors, in bytes; the machine's total
 * memory when no ancestor sets one (or on a host without cgroup v2).
 */
export function memoryLimitBytes(read: Read = readText, total: number = os.totalmem()): number {
  let limit = total;
  let cgroup: string | undefined;
  try {
    cgroup = read('/proc/self/cgroup')
      .split('\n')
      .find((line) => line.startsWith('0::'))
      ?.slice(3)
      .trim();
  } catch {
    return limit;
  }
  if (cgroup === undefined) return limit;
  const parts = cgroup.split('/').filter((part) => part !== '');
  for (let depth = parts.length; depth >= 0; depth -= 1) {
    const dir = ['/sys/fs/cgroup', ...parts.slice(0, depth)].join('/');
    try {
      const value = read(`${dir}/memory.max`).trim();
      const bytes = Number(value);
      if (value !== 'max' && Number.isFinite(bytes) && bytes > 0) limit = Math.min(limit, bytes);
    } catch {
      // No memory controller at this level (the root has no memory.max): keep walking up.
    }
  }
  return limit;
}

export interface VitestPoolInput {
  /** The process count the core rule chose. */
  readonly parallel: number;
  /** The workers per process the core rule chose. */
  readonly workers: number;
  /** The memory the pool may use, in bytes (memoryLimitBytes()). */
  readonly limitBytes: number;
  /** Memory held back for work that runs beside the pool (a `tsc -b`), in GB. */
  readonly reserveGb: number;
  /** An explicit process count (CAPABILITIES_PARALLEL); wins over both rules. */
  readonly requestedParallel?: string | undefined;
  /** An explicit worker count per process (VITEST_MAX_WORKERS); wins over both rules. */
  readonly requestedWorkers?: string | undefined;
}

export interface VitestPool {
  readonly parallel: number;
  readonly workers: number;
  /** True when the memory bound lowered what the core rule chose. */
  readonly memoryBound: boolean;
}

const explicit = (value: string | undefined): number | null => {
  const count = Number(value);
  return value !== undefined && value !== '' && Number.isInteger(count) && count > 0 ? count : null;
};

/**
 * The core rule's pool, lowered until `parallel × (main + workers × worker)` fits the memory left after the reserve:
 * fewer workers first (down to 2), then fewer processes (down to 1). An explicit count is never lowered.
 */
export function planVitestPool(input: VitestPoolInput): VitestPool {
  const askedParallel = explicit(input.requestedParallel);
  const askedWorkers = explicit(input.requestedWorkers);
  let parallel = askedParallel ?? input.parallel;
  let workers = askedWorkers ?? input.workers;
  const budget = input.limitBytes / GB - input.reserveGb;
  const cost = (p: number, w: number): number => p * (VITEST_MAIN_GB + w * VITEST_WORKER_GB);
  let memoryBound = false;
  while (cost(parallel, workers) > budget) {
    if (askedWorkers === null && workers > 2) workers -= 1;
    else if (askedParallel === null && parallel > 1) parallel -= 1;
    else break;
    memoryBound = true;
  }
  return { parallel, workers, memoryBound };
}
