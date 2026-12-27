/**
 * The board's history (DESIGN.md § The fleet board › History; ledger A3.11): per machine, a 24-hour sparkline and
 * an event list, so "why did that crash" has an answer. In memory, in the one server process that holds the queues
 * (a restart starts both empty; the board says "since <start>").
 *
 * Sampling (the design's tiers): every 2 s for a machine someone is looking at, every 30 s for one with a running
 * job or a reservation, not at all otherwise. Samples fold into 5-minute buckets keeping each bucket's peak, so the
 * sparkline is 288 points whatever the rate.
 */
import type { FleetEventKind } from '../../../src/api/contract/index.ts';

export const SPARK_BUCKET_MS = 5 * 60_000;
export const SPARK_WINDOW_MS = 24 * 60 * 60_000;
export const MAX_EVENTS = 200;

export const SAMPLE_WATCHED_MS = 2_000;
export const SAMPLE_BUSY_MS = 30_000;
/** How long a board view keeps a machine "watched". */
export const WATCH_TTL_MS = 15_000;

export interface Sample {
  readonly atMs: number;
  /** The app's measured use. */
  readonly appBytes: number;
  /** Everything else's use (total − free − app). */
  readonly otherBytes: number;
  readonly reservedBytes: number;
  readonly someAvg10: number | null;
}

export interface SparkPoint {
  /** The bucket's start. */
  readonly atMs: number;
  readonly appBytes: number;
  readonly otherBytes: number;
  readonly reservedBytes: number;
  readonly someAvg10: number | null;
}

/** The event kinds are the contract's (src/api/contract/fleet.ts): one list for the server and the board. */
export type { FleetEventKind } from '../../../src/api/contract/index.ts';

export interface FleetEvent {
  readonly atMs: number;
  readonly kind: FleetEventKind;
  readonly jobId: string | null;
  /** Structured facts the board words through its copy (a window id, a percent, who did it). */
  readonly detail: Readonly<Record<string, string | number | null>>;
}

/** How often a machine is sampled now, or null for not at all. */
export function samplingInterval(machine: {
  readonly watchedUntilMs: number;
  readonly nowMs: number;
  readonly running: number;
  readonly reserved: boolean;
}): number | null {
  if (machine.watchedUntilMs > machine.nowMs) return SAMPLE_WATCHED_MS;
  if (machine.running > 0 || machine.reserved) return SAMPLE_BUSY_MS;
  return null;
}

export class MachineHistory {
  readonly #buckets = new Map<number, SparkPoint>();
  readonly #events: FleetEvent[] = [];
  #lastSampleMs = Number.NEGATIVE_INFINITY;

  get lastSampleMs(): number {
    return this.#lastSampleMs;
  }

  /** Whether a sample is due under `intervalMs` (null: never). */
  due(nowMs: number, intervalMs: number | null): boolean {
    return intervalMs !== null && nowMs - this.#lastSampleMs >= intervalMs;
  }

  record(sample: Sample): void {
    this.#lastSampleMs = sample.atMs;
    const atMs = Math.floor(sample.atMs / SPARK_BUCKET_MS) * SPARK_BUCKET_MS;
    const previous = this.#buckets.get(atMs);
    this.#buckets.set(atMs, {
      atMs,
      appBytes: Math.max(previous?.appBytes ?? 0, sample.appBytes),
      otherBytes: Math.max(previous?.otherBytes ?? 0, sample.otherBytes),
      reservedBytes: Math.max(previous?.reservedBytes ?? 0, sample.reservedBytes),
      someAvg10: maxNullable(previous?.someAvg10 ?? null, sample.someAvg10),
    });
    for (const key of this.#buckets.keys()) if (key <= sample.atMs - SPARK_WINDOW_MS) this.#buckets.delete(key);
  }

  /** The last 24 hours, oldest first; only buckets that have a sample. */
  sparkline(nowMs: number): readonly SparkPoint[] {
    return [...this.#buckets.values()]
      .filter((point) => point.atMs > nowMs - SPARK_WINDOW_MS)
      .sort((a, b) => a.atMs - b.atMs);
  }

  event(event: FleetEvent): void {
    this.#events.unshift(event);
    if (this.#events.length > MAX_EVENTS) this.#events.length = MAX_EVENTS;
  }

  /** Newest first. */
  events(limit = 50): readonly FleetEvent[] {
    return this.#events.slice(0, limit);
  }
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}
