/**
 * The hub host's own numbers, read by the server from its host's /proc (the machine the server runs on is always
 * on the board, with or without a runner). `sys.stats` from tool-host (ledger A1.7) supersedes this for workers; the
 * hub host keeps reading its own /proc, which is the same source.
 *
 *   /proc/meminfo            MemTotal, MemAvailable
 *   /proc/pressure/memory    PSI `some` / `full` avg10 (absent on kernels without PSI: then null, never 0)
 *
 * A host with no /proc (Windows, macOS: the local app runs there) reads its memory from the OS instead
 * (`os.totalmem`/`os.freemem`), and its PSI is null.
 */
import { readFile } from 'node:fs/promises';
import { availableParallelism, freemem, totalmem } from 'node:os';
import type { EnforcementReport } from '../../../packages/tool-host/src/protocol/index.ts';
import type { PressureReading } from './admission.ts';

/** One GPU (`nvidia-smi`; runner/src/gpu.ts reads it on a worker). */
export interface GpuStats {
  readonly index: number;
  readonly name: string;
  readonly totalBytes: number;
  readonly usedBytes: number;
}

export interface HostStats extends PressureReading {
  readonly cores: number;
  /** Present when the machine reported them: its GPUs, and how firmly it caps a job (tool-host's probe). */
  readonly gpus?: readonly GpuStats[];
  readonly enforcement?: EnforcementReport;
}

export function parseMeminfo(text: string): { readonly totalBytes: number; readonly availableBytes: number } {
  const kib = (key: string): number | null => {
    const match = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(text);
    return match?.[1] === undefined ? null : Number(match[1]) * 1024;
  };
  const totalBytes = kib('MemTotal');
  const availableBytes = kib('MemAvailable') ?? kib('MemFree');
  if (totalBytes === null || availableBytes === null) throw new Error('meminfo without MemTotal/MemAvailable');
  return { totalBytes, availableBytes };
}

export function parsePsi(text: string): { readonly someAvg10: number; readonly fullAvg10: number } | null {
  const some = /^some avg10=([\d.]+)/m.exec(text)?.[1];
  const full = /^full avg10=([\d.]+)/m.exec(text)?.[1];
  if (some === undefined) return null;
  return { someAvg10: Number(some), fullAvg10: full === undefined ? 0 : Number(full) };
}

/** Reads the host the server runs on. */
export async function readHostStats(proc = '/proc'): Promise<HostStats> {
  let meminfo: { readonly totalBytes: number; readonly availableBytes: number };
  try {
    meminfo = parseMeminfo(await readFile(`${proc}/meminfo`, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    meminfo = { totalBytes: totalmem(), availableBytes: freemem() };
  }
  let psi: { readonly someAvg10: number; readonly fullAvg10: number } | null;
  try {
    psi = parsePsi(await readFile(`${proc}/pressure/memory`, 'utf8'));
  } catch {
    psi = null;
  }
  return {
    ...meminfo,
    someAvg10: psi?.someAvg10 ?? null,
    fullAvg10: psi?.fullAvg10 ?? null,
    cores: availableParallelism(),
  };
}

/** The reservation a machine is proposed when opted in, and the hub host's first one: half its memory and cores. */
export function proposedReservation(stats: { readonly totalBytes: number; readonly cores: number }): {
  readonly memoryBytes: number;
  readonly cores: number;
  readonly maxJobs: number;
} {
  const cores = Math.max(1, Math.floor(stats.cores / 2));
  return { memoryBytes: Math.floor(stats.totalBytes / 2), cores, maxJobs: Math.min(8, cores) };
}
