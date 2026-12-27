/**
 * The thrash watchdog (A0.1 § Memory). A memory cap alone is not always enough: in one of 13 runs a gradual allocator
 * livelocked AT its cap for 137 s with no OOM kill (`memory.events max` climbing, `oom_kill 0`, `full` pressure
 * 16%, 193 GB read from disk), because reclaim kept "making progress" on the interpreter's own file pages. The
 * kernel never fires, so the runner does:
 *
 *   kill when, over the last `sustainSeconds`, the cgroup's tasks were ALL stalled on memory (`memory.pressure`
 *   full, measured from its `total` microseconds) at least `fullPercent` of the time, AND `memory.events max`
 *   rose (the cgroup kept hitting its cap) — then `docker kill`, with a reason the card shows.
 *
 * The window average from `total` (not one avg10 reading) is what makes it steady: a single quiet sample neither
 * resets nor triggers it; and the newer half of the window must hold the rule too, so a burst that already ended
 * never kills. The threshold is low on purpose: 40% would have missed the measured livelock.
 */
import { readFile } from 'node:fs/promises';
import type { WatchdogConfig } from './config.ts';

export interface PressureSample {
  /** Milliseconds (a monotonic clock). */
  readonly at: number;
  /** `full total` from memory.pressure, microseconds. */
  readonly fullTotalUs: number;
  readonly fullAvg10: number;
  /** `max` from memory.events. */
  readonly maxEvents: number;
  readonly oomKills: number;
  readonly memoryCurrent: number;
  readonly memoryMax: number | null;
}

export interface ThrashVerdict {
  readonly kill: true;
  readonly stalledPercent: number;
  readonly windowSeconds: number;
  readonly reason: string;
}

const MIB = 1024 * 1024;

export function formatMiB(bytes: number): string {
  return `${String(Math.round(bytes / MIB))} MiB`;
}

/** One sandbox's detector: feed it samples in time order; it answers a verdict once the rule holds. */
export class ThrashDetector {
  readonly #config: WatchdogConfig;
  readonly #samples: PressureSample[] = [];

  constructor(config: WatchdogConfig) {
    this.#config = config;
  }

  observe(sample: PressureSample): ThrashVerdict | null {
    const last = this.#samples.at(-1);
    // A counter that went backwards means a new cgroup (the container restarted): start over.
    if (last !== undefined && (sample.fullTotalUs < last.fullTotalUs || sample.maxEvents < last.maxEvents)) {
      this.#samples.length = 0;
    }
    this.#samples.push(sample);
    const windowMs = this.#config.sustainSeconds * 1000;
    // Keep the newest sample that is at least a whole window older than this one, and everything after it.
    while (this.#samples.length > 2 && sample.at - (this.#samples[1]?.at ?? sample.at) >= windowMs)
      this.#samples.shift();
    const first = this.#samples[0];
    if (first === undefined || first === sample) return null;
    const spanMs = sample.at - first.at;
    if (spanMs < windowMs) return null;
    const stalledPercent = ((sample.fullTotalUs - first.fullTotalUs) / (spanMs * 1000)) * 100;
    // Still thrashing NOW: the newer half of the window must hold the rule on its own, so a burst that ended
    // (a spike averaged over the window) never kills.
    const middle = this.#samples.find((entry) => sample.at - entry.at <= windowMs / 2) ?? first;
    const recentMs = sample.at - middle.at;
    const recentPercent = recentMs <= 0 ? 0 : ((sample.fullTotalUs - middle.fullTotalUs) / (recentMs * 1000)) * 100;
    const hitCap = sample.maxEvents > middle.maxEvents;
    if (stalledPercent < this.#config.fullPercent || recentPercent < this.#config.fullPercent || !hitCap) return null;
    const windowSeconds = Math.round(spanMs / 1000);
    const cap = sample.memoryMax === null ? 'its memory cap' : `its ${formatMiB(sample.memoryMax)} cap`;
    return {
      kill: true,
      stalledPercent,
      windowSeconds,
      reason: `Killed: thrashing at ${cap} (stalled on memory ${String(Math.round(stalledPercent))}% of the last ${String(windowSeconds)} s).`,
    };
  }
}

export function parsePressure(text: string): { readonly fullAvg10: number; readonly fullTotalUs: number } {
  const line = text.split('\n').find((row) => row.startsWith('full '));
  const avg10 = /avg10=([\d.]+)/.exec(line ?? '')?.[1];
  const total = /total=(\d+)/.exec(line ?? '')?.[1];
  if (avg10 === undefined || total === undefined) throw new Error('memory.pressure has no full line');
  return { fullAvg10: Number(avg10), fullTotalUs: Number(total) };
}

export function parseFlatKeyed(text: string): ReadonlyMap<string, number> {
  const values = new Map<string, number>();
  for (const row of text.split('\n')) {
    const [key, value] = row.trim().split(/\s+/);
    if (key !== undefined && key !== '' && value !== undefined) values.set(key, Number(value));
  }
  return values;
}

/** The cgroup v2 directory of a process (`0::/system.slice/docker-<id>.scope`), or null on cgroup v1. */
export async function cgroupDirOf(pid: number, cgroupRoot = '/sys/fs/cgroup'): Promise<string | null> {
  const text = await readFile(`/proc/${String(pid)}/cgroup`, 'utf8');
  const unified = text.split('\n').find((row) => row.startsWith('0::'));
  if (unified === undefined) return null;
  const relative = unified.slice(3).trim();
  if (!relative.startsWith('/') || relative.includes('..')) return null;
  return `${cgroupRoot}${relative}`;
}

/** Reads one sample from a cgroup directory. */
export async function readSample(dir: string, at: number): Promise<PressureSample> {
  const [pressure, events, current, max] = await Promise.all([
    readFile(`${dir}/memory.pressure`, 'utf8'),
    readFile(`${dir}/memory.events`, 'utf8'),
    readFile(`${dir}/memory.current`, 'utf8'),
    readFile(`${dir}/memory.max`, 'utf8'),
  ]);
  const parsed = parsePressure(pressure);
  const counters = parseFlatKeyed(events);
  const maxText = max.trim();
  return {
    at,
    ...parsed,
    maxEvents: counters.get('max') ?? 0,
    oomKills: counters.get('oom_kill') ?? 0,
    memoryCurrent: Number(current.trim()),
    memoryMax: maxText === 'max' ? null : Number(maxText),
  };
}
