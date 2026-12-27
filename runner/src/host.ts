/**
 * The runner's host, for the hub's admission check on this machine (DESIGN.md § Resource reservations: "the
 * machine is not under memory pressure right now"). Read from /proc on the runner's own host. tool-host's
 * `sys.stats` (ledger A1.7) carries the rest of the card's numbers (CPU, GPU, disk, temperatures).
 */
import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';

export interface HostStats {
  readonly totalBytes: number;
  readonly availableBytes: number;
  /** PSI memory avg10, percent; null on a kernel without PSI (never reported as 0). */
  readonly someAvg10: number | null;
  readonly fullAvg10: number | null;
  readonly cores: number;
}

export async function readHostStats(proc = '/proc'): Promise<HostStats> {
  const meminfo = await readFile(`${proc}/meminfo`, 'utf8');
  const kib = (key: string): number | null => {
    const value = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(meminfo)?.[1];
    return value === undefined ? null : Number(value) * 1024;
  };
  const totalBytes = kib('MemTotal');
  const availableBytes = kib('MemAvailable') ?? kib('MemFree');
  if (totalBytes === null || availableBytes === null) throw new Error('meminfo without MemTotal/MemAvailable');
  let someAvg10: number | null = null;
  let fullAvg10: number | null = null;
  try {
    const psi = await readFile(`${proc}/pressure/memory`, 'utf8');
    const some = /^some avg10=([\d.]+)/m.exec(psi)?.[1];
    const full = /^full avg10=([\d.]+)/m.exec(psi)?.[1];
    someAvg10 = some === undefined ? null : Number(some);
    fullAvg10 = full === undefined ? null : Number(full);
  } catch {
    // No PSI on this kernel.
  }
  return { totalBytes, availableBytes, someAvg10, fullAvg10, cores: availableParallelism() };
}
