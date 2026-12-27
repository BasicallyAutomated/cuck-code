/** `sys.stats` for the in-memory host: scripted numbers (a browser worker has no machine to read). */
import type { HostStats } from '../host/types.ts';
import type { SysStatsOutput } from '../protocol/tools.ts';

export type MemoryStatsOptions = Partial<Omit<SysStatsOutput, 'sampledAt'>>;

const GIB = 1024 ** 3;

export class MemoryStats implements HostStats {
  readonly #now: () => number;
  readonly #stats: Omit<SysStatsOutput, 'sampledAt'>;

  constructor(options: MemoryStatsOptions = {}, now: () => number = Date.now) {
    this.#now = now;
    this.#stats = {
      platform: options.platform ?? 'memory',
      cpu: options.cpu ?? { cores: 4, usagePercent: 12.5, load1: 0.5, load5: 0.4, load15: 0.3 },
      memory: options.memory ?? { totalBytes: 8 * GIB, availableBytes: 6 * GIB },
      disk: options.disk === undefined ? { totalBytes: 100 * GIB, freeBytes: 60 * GIB } : options.disk,
      uptimeSeconds: options.uptimeSeconds ?? 3600,
    };
  }

  read(): Promise<SysStatsOutput> {
    return Promise.resolve({ ...this.#stats, sampledAt: this.#now() });
  }
}
