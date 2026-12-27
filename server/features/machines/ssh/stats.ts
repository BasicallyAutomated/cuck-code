/**
 * `sys.stats` on an SSH machine: one exec channel reads the machine's own /proc (two CPU counter samples a tenth of a
 * second apart, memory, load, uptime), its processor count and the folder's disk (`df -Pk`), parsed with the Node
 * host's own readers. A machine without /proc (macOS) answers what `sysctl`-free POSIX tools give: cores and disk,
 * the rest as unknown.
 */
import type { HostStats } from '../../../../packages/tool-host/src/host/types.ts';
import { parseMeminfo, parseProcStat } from '../../../../packages/tool-host/src/node/stats.ts';
import { ToolFailure } from '../../../../packages/tool-host/src/protocol/errors.ts';
import type { SysPlatform, SysStatsOutput } from '../../../../packages/tool-host/src/protocol/tools.ts';
import { shellQuote } from '../../../../packages/tool-host/src/ssh/host-key.ts';
import type { SshConnection } from './connection.ts';

const SEP = '__CC_STATS__';

const script = (root: string): string =>
  [
    'head -1 /proc/stat 2>/dev/null',
    'sleep 0.1',
    'head -1 /proc/stat 2>/dev/null',
    `echo ${SEP}`,
    'cat /proc/meminfo 2>/dev/null',
    `echo ${SEP}`,
    'cat /proc/loadavg 2>/dev/null',
    `echo ${SEP}`,
    'cat /proc/uptime 2>/dev/null',
    `echo ${SEP}`,
    'getconf _NPROCESSORS_ONLN 2>/dev/null || nproc 2>/dev/null',
    `echo ${SEP}`,
    `df -Pk ${shellQuote(root)} 2>/dev/null | tail -1`,
  ].join('; ');

function stopIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new ToolFailure('cancelled', 'cancelled');
}

const PLATFORMS: Readonly<Record<string, SysPlatform>> = { linux: 'linux', darwin: 'macos' };

export class SshStats implements HostStats {
  readonly #connection: () => Promise<SshConnection>;
  readonly #root: string;
  readonly #platform: SysPlatform;

  constructor(connection: () => Promise<SshConnection>, root: string, platform: string) {
    this.#connection = connection;
    this.#root = root;
    this.#platform = PLATFORMS[platform] ?? 'linux';
  }

  async read(signal: AbortSignal): Promise<SysStatsOutput> {
    stopIfCancelled(signal);
    const answer = await (await this.#connection()).run(`/bin/sh -c ${shellQuote(script(this.#root))}`);
    stopIfCancelled(signal);
    const [cpu = '', meminfo = '', loadavg = '', uptime = '', cores = '', df = ''] = answer.stdout.split(`${SEP}\n`);
    const [first = '', second = ''] = cpu.trim().split('\n');
    const before = parseProcStat(first);
    const after = parseProcStat(second);
    const total = after !== null && before !== null ? after.total - before.total : 0;
    const usagePercent =
      after === null || before === null || total <= 0
        ? null
        : Math.round(Math.min(100, Math.max(0, ((after.busy - before.busy) / total) * 100)) * 10) / 10;
    const memory = parseMeminfo(meminfo) ?? { totalBytes: 1, availableBytes: 1 };
    const loads = loadavg.trim().split(/\s+/).slice(0, 3).map(Number);
    const load = (index: number): number | null => {
      const value = loads[index];
      return value === undefined || !Number.isFinite(value) ? null : value;
    };
    const fields = df.trim().split(/\s+/);
    const totalKib = Number(fields[1]);
    const freeKib = Number(fields[3]);
    const up = Number(uptime.trim().split(/\s+/)[0]);
    return {
      platform: this.#platform,
      cpu: {
        cores: Math.max(1, Number.parseInt(cores.trim(), 10) || 1),
        usagePercent,
        load1: load(0),
        load5: load(1),
        load15: load(2),
      },
      memory,
      disk:
        Number.isFinite(totalKib) && Number.isFinite(freeKib) && totalKib > 0
          ? { totalBytes: totalKib * 1024, freeBytes: Math.min(freeKib, totalKib) * 1024 }
          : null,
      uptimeSeconds: Number.isFinite(up) && up > 0 ? up : 1,
      sampledAt: Date.now(),
    };
  }
}
