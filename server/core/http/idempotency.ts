/**
 * `Idempotency-Key` (the IETF httpapi draft's header): a client that may retry a write sends a unique key with it;
 * the server runs the write once and answers every retry with the first answer.
 *
 *  - Applies to signed-in POST, PUT, PATCH and DELETE that carry the header; without it nothing changes. Anonymous
 *    routes (sign-in, refresh, reset: their answers carry tokens) and routes that opt out (`idempotent: false`: a
 *    TOTP secret, recovery codes) ignore it, so no secret is ever stored here or replayed.
 *  - Keys are scoped to the signed-in user, so one caller cannot replay another's.
 *  - The same key with a different request (method, path or body) is refused: 422 `validation`.
 *  - A retry while the first is still running: 409 `conflict`, retryable.
 *  - Answers below 500 are stored and replayed (with `idempotent-replayed: true`); a 5xx frees the key, so a retry
 *    runs the write again. Keys expire after 24 hours (housekeeping).
 */
import { createHash } from 'node:crypto';
import type { Db } from '../db/database.ts';
import { HttpError } from '../errors.ts';

export const IDEMPOTENCY_HEADER = 'idempotency-key';
const KEY = /^[\x21-\x7e]{1,255}$/;
const TTL_MS = 86_400_000;

export interface StoredAnswer {
  readonly status: number;
  readonly body: string;
  readonly type: string;
}

export type IdempotencyStart = { readonly kind: 'new' } | { readonly kind: 'replay'; readonly answer: StoredAnswer };

export function requestHash(method: string, path: string, body: unknown): string {
  return createHash('sha256')
    .update(`${method} ${path}\n${body === undefined ? '' : JSON.stringify(body)}`)
    .digest('hex');
}

/** Claims `key` for this request, or finds the stored answer of an earlier one. */
export async function beginIdempotent(db: Db, scope: string, key: string, hash: string): Promise<IdempotencyStart> {
  if (!KEY.test(key)) throw new HttpError('validation', 'Idempotency-Key must be 1–255 visible ASCII characters.');
  const inserted = await db
    .insertInto('idempotency_keys')
    .values({ scope, key, request_hash: hash, status_code: null, response_body: null, response_type: null })
    .onConflict((conflict) => conflict.columns(['scope', 'key']).doNothing())
    .returning('key')
    .executeTakeFirst();
  if (inserted !== undefined) return { kind: 'new' };
  const row = await db
    .selectFrom('idempotency_keys')
    .select(['request_hash', 'status_code', 'response_body', 'response_type', 'created_at'])
    .where('scope', '=', scope)
    .where('key', '=', key)
    .executeTakeFirst();
  if (row === undefined || row.created_at.getTime() < Date.now() - TTL_MS) {
    // Expired (or deleted meanwhile): take it over.
    await db.deleteFrom('idempotency_keys').where('scope', '=', scope).where('key', '=', key).execute();
    return beginIdempotent(db, scope, key, hash);
  }
  if (row.request_hash !== hash) {
    throw new HttpError('validation', 'This Idempotency-Key was used with a different request.', { status: 422 });
  }
  if (row.status_code === null) {
    throw new HttpError('conflict', 'A request with this Idempotency-Key is still running.', { retryable: true });
  }
  return {
    kind: 'replay',
    answer: { status: row.status_code, body: row.response_body ?? '', type: row.response_type ?? 'application/json' },
  };
}

/** Records the answer of a claimed key (a 5xx frees the key instead). */
export async function finishIdempotent(db: Db, scope: string, key: string, answer: StoredAnswer): Promise<void> {
  if (answer.status >= 500) {
    await abandonIdempotent(db, scope, key);
    return;
  }
  await db
    .updateTable('idempotency_keys')
    .set({ status_code: answer.status, response_body: answer.body, response_type: answer.type })
    .where('scope', '=', scope)
    .where('key', '=', key)
    .execute();
}

export async function abandonIdempotent(db: Db, scope: string, key: string): Promise<void> {
  await db.deleteFrom('idempotency_keys').where('scope', '=', scope).where('key', '=', key).execute();
}

export async function pruneIdempotencyKeys(db: Db, now = new Date()): Promise<void> {
  await db
    .deleteFrom('idempotency_keys')
    .where('created_at', '<', new Date(now.getTime() - TTL_MS))
    .execute();
}
