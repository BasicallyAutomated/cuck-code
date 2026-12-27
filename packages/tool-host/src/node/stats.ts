/**
 * `sys.stats` for the Node host: /proc on Linux (the numbers the conformance test checks against), `os` elsewhere.
 * CPU usage is the busy share of all cores over a short window around the call, so one call costs about 100 ms.
 */
import { readFile, statfs } from 'node:fs/promises';
import os from 'node:os';
import type { HostStats } from '../host/types.ts';
import { ToolFailure } from '../protocol/errors.ts';
import type { SysStatsOutput } from '../protocol/tools.ts';

/** Time between the two CPU counter reads. */
export const CPU_WINDOW_MS = 100;

interface CpuCounters {
  readonly busy: number;
  readonly total: number;
}

/** The aggregate `cpu` line of /proc/stat: user nice system idle iowait irq softirq steal. */
export function parseProcStat(text: string): CpuCounters | null {
  const line = text.split('\n').find((entry) => entry.startsWith('cpu '));
  if (line === undefined) return null;
  const fields = line.trim().split(/\s+/).slice(1).map(Number);
  if (fields.length < 4 || fields.some((value) => !Number.isFinite(value))) return null;
  const idle = (fields[3] ?? 0) + (fields[4] ?? 0);
  const total = fields.slice(0, 8).reduce((sum, value) => sum + value, 0);
  return { busy: total - idle, total };
}

/** MemTotal and MemAvailable of /proc/meminfo, in bytes. */
export function parseMeminfo(text: string): { readonly totalBytes: number; readonly availableBytes: number } | null {
  const kib = (name: string): number | null => {
    const match = new RegExp(`^${name}:\\s+(\\d+)\\s+kB`, 'm').exec(text);
    return match?.[1] === undefined ? null : Number(match[1]) * 1024;
  };
  const totalBytes = kib('MemTotal');
  const availableBytes = kib('MemAvailable') ?? kib('MemFree');
  if (totalBytes === null || availableBytes === null) return null;
  return { totalBytes, availableBytes: Math.min(availableBytes, totalBytes) };
}

function percent(before: CpuCounters, after: CpuCounters): number | null {
  const total = after.total - before.total;
  if (total <= 0) return null;
  return Math.round(Math.min(100, Math.max(0, ((after.busy - before.busy) / total) * 100)) * 10) / 10;
}

function osCounters(): CpuCounters {
  let busy = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const { user, nice, sys, idle, irq } = cpu.times;
    busy += user + nice + sys + irq;
    total += user + nice + sys + irq + idle;
  }
  return { busy, total };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ToolFailure('cancelled', 'cancelled'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new ToolFailure('cancelled', 'cancelled'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export class NodeStats implements HostStats {
  readonly #root: string;
  readonly #linux: boolean;

  constructor(rootAbsolute: string, platform: NodeJS.Platform = process.platform) {
    this.#root = rootAbsolute;
    this.#linux = platform === 'linux';
  }

  async read(signal: AbortSignal): Promise<SysStatsOutput> {
    const before = await this.#counters();
    await sleep(CPU_WINDOW_MS, signal);
    const after = await this.#counters();
    const memory = await this.#memory();
    const load = os.platform() === 'win32' ? null : os.loadavg();
    const loadAvg = this.#linux ? await this.#loadavg() : load;
    return {
      platform: platformName(),
      cpu: {
        cores: Math.max(1, os.availableParallelism()),
        usagePercent: before !== null && after !== null ? percent(before, after) : null,
        load1: loadAvg?.[0] ?? null,
        load5: loadAvg?.[1] ?? null,
        load15: loadAvg?.[2] ?? null,
      },
      memory,
      disk: await this.#disk(),
      uptimeSeconds: await this.#uptime(),
      sampledAt: Date.now(),
    };
  }

  async #counters(): Promise<CpuCounters | null> {
    if (this.#linux) {
      try {
        return parseProcStat(await readFile('/proc/stat', 'utf8'));
      } catch {
        return osCounters();
      }
    }
    return osCounters();
  }

  async #memory(): Promise<SysStatsOutput['memory']> {
    if (this.#linux) {
      try {
        const parsed = parseMeminfo(await readFile('/proc/meminfo', 'utf8'));
        if (parsed) return parsed;
      } catch {
        // fall through to os
      }
    }
    const totalBytes = os.totalmem();
    return { totalBytes, availableBytes: Math.min(os.freemem(), totalBytes) };
  }

  async #loadavg(): Promise<readonly number[] | null> {
    try {
      const parts = (await readFile('/proc/loadavg', 'utf8')).trim().split(/\s+/).slice(0, 3).map(Number);
      return parts.length === 3 && parts.every(Number.isFinite) ? parts : os.loadavg();
    } catch {
      return os.loadavg();
    }
  }

  async #uptime(): Promise<number> {
    if (this.#linux) {
      try {
        const first = (await readFile('/proc/uptime', 'utf8')).split(' ')[0];
        const value = Number(first);
        if (Number.isFinite(value)) return value;
      } catch {
        // fall through to os
      }
    }
    return os.uptime();
  }

  async #disk(): Promise<SysStatsOutput['disk']> {
    try {
      const stat = await statfs(this.#root);
      const totalBytes = stat.blocks * stat.bsize;
      const freeBytes = Math.min(stat.bavail * stat.bsize, totalBytes);
      return { totalBytes, freeBytes };
    } catch {
      return null;
    }
  }
}

function platformName(): string {
  switch (process.platform) {
    case 'darwin':
      return 'macos';
    case 'win32':
      return 'windows';
    default:
      return process.platform;
  }
}
