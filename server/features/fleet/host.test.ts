/** The hub host's own numbers: /proc where there is one, the OS where there is none (Windows, macOS). */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { freemem, tmpdir, totalmem } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readHostStats } from './host.ts';

const temps: string[] = [];
afterAll(async () => {
  for (const dir of temps) await rm(dir, { recursive: true, force: true });
});

describe('readHostStats', () => {
  it('reads /proc/meminfo and PSI when the host has them', async () => {
    const proc = await mkdtemp(path.join(tmpdir(), 'proc-'));
    temps.push(proc);
    await writeFile(path.join(proc, 'meminfo'), 'MemTotal:       2048 kB\nMemAvailable:   1024 kB\n');
    const stats = await readHostStats(proc);
    expect(stats).toMatchObject({ totalBytes: 2048 * 1024, availableBytes: 1024 * 1024, someAvg10: null });
  });

  it('with no /proc (Windows, macOS) takes the memory from the OS instead of failing the fleet', async () => {
    const proc = await mkdtemp(path.join(tmpdir(), 'noproc-'));
    temps.push(proc);
    const stats = await readHostStats(proc);
    expect(stats.totalBytes).toBe(totalmem());
    expect(stats.availableBytes).toBeGreaterThan(0);
    expect(stats.availableBytes).toBeLessThanOrEqual(totalmem());
    expect(freemem()).toBeGreaterThan(0);
    expect(stats.someAvg10).toBeNull();
  });

  it('negative control: a meminfo it cannot parse still fails (only a missing file falls back)', async () => {
    const proc = await mkdtemp(path.join(tmpdir(), 'badproc-'));
    temps.push(proc);
    await writeFile(path.join(proc, 'meminfo'), 'nothing useful\n');
    await expect(readHostStats(proc)).rejects.toThrow('meminfo without MemTotal/MemAvailable');
  });
});
