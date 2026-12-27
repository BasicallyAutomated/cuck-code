/**
 * Memory pressure (Linux PSI): the share of time tasks were stalled waiting for memory over the last 10 s (`some`:
 * at least one task; `full`: all of them). Read for the engine's own group (`memory.pressure` in its capped group)
 * and for the whole machine (`/proc/pressure/memory`), so the engine holds new agents back both when its own group
 * is filling and when something else on the machine is (the pressure ladder's first step: new admissions stop).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export interface Pressure {
  /** Percent of the last 10 s some task waited on memory (0–100). */
  readonly some10: number;
  /** Percent of the last 10 s every task waited on memory (0–100). */
  readonly full10: number;
}

export const CALM: Pressure = { some10: 0, full10: 0 };

/** Parses a PSI file (`some avg10=1.23 avg60=… total=…` / `full avg10=…`); null when it is not one. */
export function parsePressure(text: string): Pressure | null {
  let some: number | null = null;
  let full: number | null = null;
  for (const line of text.split('\n')) {
    const match = /^(some|full)\s+avg10=([0-9.]+)/.exec(line.trim());
    if (match === null) continue;
    const value = Number(match[2]);
    if (!Number.isFinite(value)) continue;
    if (match[1] === 'some') some = value;
    else full = value;
  }
  return some === null ? null : { some10: some, full10: full ?? 0 };
}

async function readPressureFile(file: string): Promise<Pressure | null> {
  try {
    return parsePressure(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The group's own pressure (its `memory.pressure`); null where the kernel has none. */
export const readGroupPressure = (dir: string): Promise<Pressure | null> =>
  readPressureFile(path.join(dir, 'memory.pressure'));

/** The machine's pressure; null where PSI is off (`psi=0`) or not Linux. */
export const readMachinePressure = (file = '/proc/pressure/memory'): Promise<Pressure | null> => readPressureFile(file);

/** MemAvailable from /proc/meminfo in bytes (an uncapped engine's headroom); null when it cannot be read. */
export async function readMemAvailable(file = '/proc/meminfo'): Promise<{ available: number; total: number } | null> {
  try {
    const text = await readFile(file, 'utf8');
    const field = (key: string): number | null => {
      const match = new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(text);
      return match === null ? null : Number(match[1]) * 1024;
    };
    const available = field('MemAvailable');
    const total = field('MemTotal');
    return available === null || total === null ? null : { available, total };
  } catch {
    return null;
  }
}
