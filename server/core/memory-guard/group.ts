/**
 * The engine's own memory group (A2b.17, DESIGN.md § … keeps running when AutoHUB doesn’t › 1, § Resource
 * reservations › Enforcement): which cgroup v2 group this process is in, and the cap that really holds it.
 *
 * The cap is the SMALLEST `memory.max` on the way from the process's own group up to the root, because a limit set on
 * an ancestor (a Docker container's group, a systemd slice, an outer `systemd-run --scope`) holds the process just as
 * firmly as its own. Swap is read the same way (`memory.swap.max`): a cap with swap allowed lets the group grow into
 * swap instead of being held, so `swapCapped` is reported apart and a cap without it is called out.
 *
 * Inside a container with its own cgroup namespace, `/proc/self/cgroup` says `0::/` and `/sys/fs/cgroup` IS the
 * container's group: its `memory.max` is the container's limit (the real root has no `memory.max` file at all, which
 * reads as "no cap"). Never throws: what cannot be read is reported as not capped, the weaker answer.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export interface MemoryGroup {
  /** The process's own group, as `/proc/self/cgroup` names it (`/` in a namespaced container); null without cgroup v2. */
  readonly path: string | null;
  /** The directory of the group that sets the cap (where `memory.current` and `memory.events` are read); null when uncapped. */
  readonly cappedDir: string | null;
  /** The directory of the process's own group (its usage); null without cgroup v2. */
  readonly ownDir: string | null;
  /** The effective cap in bytes; null when nothing caps the group. */
  readonly maxBytes: number | null;
  /** The effective swap cap in bytes; null when swap is not capped. */
  readonly swapMaxBytes: number | null;
  readonly capped: boolean;
  /** Capped with no swap allowed (MemorySwapMax=0, or Docker's memswap equal to the memory limit). */
  readonly swapCapped: boolean;
  /** Why the group does not hold the engine, in words for the log and the status (null when it does). */
  readonly problem: GroupProblem | null;
}

export type GroupProblem = 'no_cgroup_v2' | 'not_capped' | 'swap_not_capped';

export interface GroupProbeOptions {
  readonly procSelfCgroup?: string;
  readonly cgroupRoot?: string;
}

async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

/** `max` (or a missing file) is no limit; a number is bytes. */
export function parseLimit(text: string | null): number | null {
  if (text === null) return null;
  const value = text.trim();
  if (value === '' || value === 'max') return null;
  const bytes = Number(value);
  return Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
}

/** The cgroup v2 path from `/proc/self/cgroup` (the `0::<path>` line); null on a v1-only machine. */
export function parseOwnCgroup(text: string): string | null {
  for (const line of text.split('\n')) {
    if (line.startsWith('0::')) return line.slice(3).trim() || '/';
  }
  return null;
}

/** The group's directories from its own up to the mounted root, own first. */
export function ancestors(cgroupRoot: string, own: string): readonly string[] {
  const parts = own.split('/').filter((part) => part !== '' && part !== '..');
  const dirs: string[] = [];
  for (let depth = parts.length; depth >= 0; depth -= 1) dirs.push(path.join(cgroupRoot, ...parts.slice(0, depth)));
  return dirs;
}

/** Reads this process's group and its effective cap. */
export async function readMemoryGroup(options: GroupProbeOptions = {}): Promise<MemoryGroup> {
  const root = options.cgroupRoot ?? '/sys/fs/cgroup';
  const own = parseOwnCgroup((await readText(options.procSelfCgroup ?? '/proc/self/cgroup')) ?? '');
  const mounted = (await readText(path.join(root, 'cgroup.controllers'))) !== null;
  if (own === null || !mounted) {
    return {
      path: own,
      cappedDir: null,
      ownDir: null,
      maxBytes: null,
      swapMaxBytes: null,
      capped: false,
      swapCapped: false,
      problem: 'no_cgroup_v2',
    };
  }
  const dirs = ancestors(root, own);
  let maxBytes: number | null = null;
  let cappedDir: string | null = null;
  let swapMaxBytes: number | null = null;
  for (const dir of dirs) {
    const limit = parseLimit(await readText(path.join(dir, 'memory.max')));
    if (limit !== null && (maxBytes === null || limit < maxBytes)) {
      maxBytes = limit;
      cappedDir = dir;
    }
    const swap = parseLimit(await readText(path.join(dir, 'memory.swap.max')));
    if (swap !== null && (swapMaxBytes === null || swap < swapMaxBytes)) swapMaxBytes = swap;
  }
  const capped = maxBytes !== null;
  // A machine with no swap at all cannot swap either (memory.swap.max reads `max`, /proc/swaps lists nothing).
  const swapCapped = swapMaxBytes === 0 || (capped && (await noSwapDevices()));
  return {
    path: own,
    cappedDir,
    ownDir: dirs[0] ?? null,
    maxBytes,
    swapMaxBytes,
    capped,
    swapCapped,
    problem: !capped ? 'not_capped' : swapCapped ? null : 'swap_not_capped',
  };
}

async function noSwapDevices(): Promise<boolean> {
  const swaps = await readText('/proc/swaps');
  if (swaps === null) return false;
  return swaps.trim().split('\n').length <= 1; // the header line only
}

export interface GroupUsage {
  /** memory.current minus the page cache the kernel can drop first (memory.stat inactive_file). */
  readonly usedBytes: number;
  readonly currentBytes: number;
  /** The group's highest use so far (memory.peak, kernel 5.19+); null where the kernel has none. */
  readonly peakBytes: number | null;
  /** How many times the kernel killed something in the group for memory (memory.events oom_kill). */
  readonly oomKills: number;
}

/** A field of a `key value` file (memory.stat, memory.events). */
export function statField(text: string | null, key: string): number {
  if (text === null) return 0;
  for (const line of text.split('\n')) {
    const [name, value] = line.trim().split(/\s+/);
    if (name === key) {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    }
  }
  return 0;
}

/** The capped group's use now; null when it cannot be read. */
export async function readGroupUsage(dir: string): Promise<GroupUsage | null> {
  const current = parseLimit(await readText(path.join(dir, 'memory.current')));
  if (current === null) return null;
  const stat = await readText(path.join(dir, 'memory.stat'));
  const inactive = statField(stat, 'inactive_file');
  return {
    usedBytes: Math.max(0, current - inactive),
    currentBytes: current,
    peakBytes: parseLimit(await readText(path.join(dir, 'memory.peak'))),
    oomKills: statField(await readText(path.join(dir, 'memory.events')), 'oom_kill'),
  };
}
