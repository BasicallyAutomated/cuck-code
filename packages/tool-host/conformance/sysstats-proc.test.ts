/**
 * A1.7: `sys.stats` numbers against /proc, on every host that reads the real machine (the Node host, in process and
 * behind the wire, and the Rust host when TOOL_HOST_RUST_BIN names a built binary). The suite's own cases prove
 * the shape and the bounds; this proves the values are the machine's.
 */
import { readFileSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { parseMeminfo, parseProcStat } from '../src/node/stats.ts';
import { standardFixture, TEST_COMMAND } from './fixture.ts';
import { nodeFactory, nodeWireFactory, rustFactory } from './factories.ts';
import type { HostFactory } from './suite.ts';

const linux = process.platform === 'linux';
const binary = process.env['TOOL_HOST_RUST_BIN'];
const GIB = 1024 ** 3;

const hosts: readonly (readonly [string, HostFactory])[] = [
  ['node host', nodeFactory],
  ['node host over the wire', nodeWireFactory],
  ...(binary !== undefined && binary !== '' && existsSync(binary)
    ? ([['rust host', rustFactory(binary)]] as const)
    : []),
];

function meminfo(): { totalBytes: number; availableBytes: number } {
  const parsed = parseMeminfo(readFileSync('/proc/meminfo', 'utf8'));
  if (!parsed) throw new Error('no /proc/meminfo');
  return parsed;
}

describe.skipIf(!linux).each(hosts)('sys.stats against /proc: %s', (_name, factory) => {
  it('reports the machine, not a guess', async () => {
    const target = await factory(standardFixture(), { mode: 'acceptEdits', testCommand: TEST_COMMAND });
    try {
      const memoryBefore = meminfo();
      const uptimeBefore = Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
      const cpuBefore = parseProcStat(readFileSync('/proc/stat', 'utf8'));
      const result = await target.host.call({ id: 's1', tool: 'sys.stats', input: {} });
      const cpuAfter = parseProcStat(readFileSync('/proc/stat', 'utf8'));
      const memoryAfter = meminfo();
      const uptimeAfter = Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
      if (!result.ok) throw new Error(`sys.stats failed: ${result.error.code}`);
      const stats = result.output as import('../src/protocol/tools.ts').SysStatsOutput;

      expect(stats.platform).toBe('linux');
      // Total memory does not move; available moves with the machine's load, so it is bracketed (with slack).
      expect(stats.memory.totalBytes).toBe(memoryBefore.totalBytes);
      const slack = Math.max(0.5 * GIB, 0.05 * memoryBefore.totalBytes);
      expect(stats.memory.availableBytes).toBeGreaterThanOrEqual(
        Math.min(memoryBefore.availableBytes, memoryAfter.availableBytes) - slack,
      );
      expect(stats.memory.availableBytes).toBeLessThanOrEqual(
        Math.max(memoryBefore.availableBytes, memoryAfter.availableBytes) + slack,
      );
      // Uptime: read between our two /proc/uptime reads.
      expect(stats.uptimeSeconds).toBeGreaterThanOrEqual(uptimeBefore - 0.5);
      expect(stats.uptimeSeconds).toBeLessThanOrEqual(uptimeAfter + 0.5);
      // Cores: never more than the machine has.
      const processors = (readFileSync('/proc/cpuinfo', 'utf8').match(/^processor\s*:/gm) ?? []).length;
      expect(stats.cpu.cores).toBeGreaterThanOrEqual(1);
      expect(stats.cpu.cores).toBeLessThanOrEqual(Math.max(processors, os.availableParallelism()));
      // Load averages track /proc/loadavg (they move slowly).
      const load = readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).map(Number);
      expect(Math.abs((stats.cpu.load1 ?? NaN) - (load[0] ?? 0))).toBeLessThan(Math.max(2, 0.5 * (load[0] ?? 0)));
      expect(Math.abs((stats.cpu.load15 ?? NaN) - (load[2] ?? 0))).toBeLessThan(Math.max(1, 0.2 * (load[2] ?? 0)));
      // CPU: the busy share over the call's window sits inside what /proc/stat says about a window that contains it.
      expect(stats.cpu.usagePercent).not.toBeNull();
      if (cpuBefore && cpuAfter && stats.cpu.usagePercent !== null) {
        const whole = ((cpuAfter.busy - cpuBefore.busy) / Math.max(1, cpuAfter.total - cpuBefore.total)) * 100;
        // The call's window is a slice of ours; a slice of a busy machine can differ a lot, so the bound is wide
        // but not empty: a host that returned a constant or the load average would still pass only by luck.
        expect(Math.abs(stats.cpu.usagePercent - whole)).toBeLessThan(60);
      }
      // Disk: the folder the project sits on.
      const disk = await statfs(target.rootAbsolute);
      const total = disk.blocks * disk.bsize;
      expect(stats.disk?.totalBytes).toBe(total);
      expect(Math.abs((stats.disk?.freeBytes ?? 0) - disk.bavail * disk.bsize)).toBeLessThan(
        Math.max(1 * GIB, 0.02 * total),
      );
    } finally {
      await target.cleanup();
    }
  });
});

describe('the /proc parsers', () => {
  it('reads the aggregate cpu line and meminfo', () => {
    expect(parseProcStat('cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 2 3 4\n')).toEqual({ busy: 150, total: 1000 });
    expect(parseProcStat('nothing')).toBeNull();
    expect(parseMeminfo('MemTotal: 16000 kB\nMemFree: 1000 kB\nMemAvailable: 9000 kB\n')).toEqual({
      totalBytes: 16_000 * 1024,
      availableBytes: 9_000 * 1024,
    });
    expect(parseMeminfo('MemTotal: 10 kB\nMemAvailable: 99 kB\n')?.availableBytes).toBe(10 * 1024);
  });
});
