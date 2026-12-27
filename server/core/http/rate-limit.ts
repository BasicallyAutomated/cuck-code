/**
 * Rate limits, counted in this process's memory (2026-11-25): fixed windows, one counter per (bucket, key, window).
 * Local mode is one process, so memory is exact; the counters used to be a row upserted on every request, a WRITE
 * that waited on whatever write transaction held SQLite's writer, so a page that only read queued behind it.
 *
 *  - A global per-IP limit covers every /v1 route (RATE_LIMIT_PER_MINUTE).
 *  - A route adds its own (`rateLimit` in its RouteOptions): auth routes limit per IP and per submitted email.
 *  - Over the limit: 429 `rate_limited` (retryable) with `retry-after` in seconds.
 *  - Keys are hashed before they are kept; a window is dropped once it has ended (and by the housekeeping job).
 * The counters are kept per open database (../db/sqlite.ts `databaseOf`): two engines in one process (the tests)
 * never share them.
 */
import { createHash } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Db } from '../db/database.ts';
import { databaseOf } from '../db/sqlite.ts';
import { HttpError } from '../errors.ts';

export interface RateLimitRule {
  /** Names the counter (`auth.sign-in`). */
  readonly bucket: string;
  /** Requests allowed per window; 0 turns the rule off. */
  readonly limit: number;
  readonly windowSeconds: number;
}

interface Counter {
  readonly bucket: string;
  readonly windowEnd: number;
  count: number;
}

/** Counters by database (or by nothing: a handle the storage did not open), then by `bucket|key|window start`. */
const COUNTERS = new WeakMap<object, Map<string, Counter>>();
const UNOWNED = {};

function countersOf(db: Db): Map<string, Counter> {
  const owner = databaseOf(db as unknown as Kysely<unknown>) ?? UNOWNED;
  let counters = COUNTERS.get(owner);
  if (counters === undefined) {
    counters = new Map();
    COUNTERS.set(owner, counters);
  }
  return counters;
}

/** Drops the windows that have ended (each consume does this for the map it touches, at most once a second). */
const lastSweep = new WeakMap<Map<string, Counter>, number>();
function sweep(counters: Map<string, Counter>, now: number): void {
  if (now - (lastSweep.get(counters) ?? 0) < 1_000) return;
  lastSweep.set(counters, now);
  for (const [key, counter] of counters) if (counter.windowEnd <= now) counters.delete(key);
}

/** Counts one request against `rule` for `key`; throws `rate_limited` when it is over the limit. */
export function consume(db: Db, rule: RateLimitRule, key: string, now = new Date()): Promise<void> {
  if (rule.limit <= 0) return Promise.resolve();
  const windowMs = rule.windowSeconds * 1000;
  const windowStart = Math.floor(now.getTime() / windowMs) * windowMs;
  const keyHash = createHash('sha256').update(key).digest('base64url');
  const counters = countersOf(db);
  sweep(counters, now.getTime());
  const id = `${rule.bucket}|${keyHash}|${String(windowStart)}`;
  let counter = counters.get(id);
  if (counter === undefined) {
    counter = { bucket: rule.bucket, windowEnd: windowStart + windowMs, count: 0 };
    counters.set(id, counter);
  }
  counter.count += 1;
  if (counter.count > rule.limit) {
    const retryAfter = Math.max(1, Math.ceil((windowStart + windowMs - now.getTime()) / 1000));
    return Promise.reject(
      new HttpError('rate_limited', `Too many requests (${rule.bucket}); retry in ${String(retryAfter)} s.`, {
        headers: { 'retry-after': String(retryAfter) },
      }),
    );
  }
  return Promise.resolve();
}

/** Every request counted now, in every bucket and window (`bucket` narrows it): for tests that count what it saw. */
export function countedRequests(db: Db, bucket?: string): number {
  let total = 0;
  for (const counter of countersOf(db).values())
    if (bucket === undefined || counter.bucket === bucket) total += counter.count;
  return total;
}

/** Empties the counters (a test's fresh window). */
export function resetRateLimits(db: Db): void {
  countersOf(db).clear();
}

/** Drops ended windows, and deletes the rows the counters left in the database before they moved to memory. */
export async function pruneRateLimits(db: Db, now = new Date()): Promise<void> {
  const counters = countersOf(db);
  lastSweep.delete(counters);
  sweep(counters, now.getTime());
  await db
    .deleteFrom('rate_limit_counters')
    .where('window_start', '<', new Date(now.getTime() - 86_400_000))
    .execute();
}
