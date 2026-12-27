/**
 * Knowledge's pauses after a vendor said no (A5.40), shared by the reranker and the embedder so one refused key stops
 * both:
 *
 *   refused      the vendor refused the ACCOUNT (a wrong key, a suspended account, no credit: 401, 402, 403, 412).
 *                Nothing can change until a person fixes the account, so the key is not used for
 *                ACCOUNT_REFUSED_COOLDOWN_MS: every search and every index batch would otherwise pay a failed round
 *                trip and write a failed trail and ledger row.
 *   transient    the reranker timed out or answered 429/5xx TRANSIENT_LIMIT times in a row: it is skipped for
 *                TRANSIENT_COOLDOWN_MS, so a degraded vendor costs searches nothing (they keep their fused order).
 *
 * Keyed by the key's FINGERPRINT (a short sha256, held in memory only, never logged), not by the organisation: one
 * person's suspended key never pauses another person's working one, and saving a new key starts with no pause.
 * Per process: a restart forgets them, which is the same as the first refusal again.
 */
import { createHash } from 'node:crypto';

export const ACCOUNT_REFUSED_COOLDOWN_MS = 10 * 60_000;
export const TRANSIENT_COOLDOWN_MS = 60_000;
export const TRANSIENT_LIMIT = 2;
export const ACCOUNT_REFUSALS: ReadonlySet<number> = new Set([401, 402, 403, 412]);

/** The key's fingerprint: what the pauses are keyed by (an empty key, a keyless local server, is `keyless`). */
export const keyFingerprint = (apiKey: string): string =>
  apiKey.trim() === '' ? 'keyless' : createHash('sha256').update(apiKey, 'utf8').digest('hex').slice(0, 16);

interface Pause {
  readonly until: number;
  readonly status: number | null;
}

const refused = new Map<string, Pause>();
const transient = new Map<string, { failures: number; until: number }>();

/** Forgets every pause (tests). */
export function resetKnowledgeCooldowns(): void {
  refused.clear();
  transient.clear();
}

/** The account refusal still in force for this key, or null. */
export function accountRefusal(fingerprint: string, now: number): Pause | null {
  const pause = refused.get(fingerprint);
  return pause !== undefined && pause.until > now ? pause : null;
}

export function noteAccountRefusal(fingerprint: string, status: number, now: number): void {
  refused.set(fingerprint, { until: now + ACCOUNT_REFUSED_COOLDOWN_MS, status });
}

export const accountNote = (status: number | null): string =>
  `the vendor refused the account${status === null ? '' : ` (HTTP ${String(status)})`}: its key, plan or billing needs attention`;

/** Whether `key` (a reranker and its key) is paused after repeated transient failures. */
export function transientPaused(key: string, now: number): boolean {
  return (transient.get(key)?.until ?? 0) > now;
}

/** Records a transient failure (true: this one started a pause) or, with `ok`, clears the count. */
export function noteTransient(key: string, ok: boolean, now: number): boolean {
  if (ok) {
    transient.delete(key);
    return false;
  }
  const entry = transient.get(key) ?? { failures: 0, until: 0 };
  entry.failures += 1;
  let started = false;
  if (entry.failures >= TRANSIENT_LIMIT) {
    entry.until = now + TRANSIENT_COOLDOWN_MS;
    entry.failures = 0;
    started = true;
  }
  transient.set(key, entry);
  return started;
}
