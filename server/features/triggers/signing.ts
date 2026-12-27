/**
 * Signed webhooks (A2b.5), Standard Webhooks (https://www.standardwebhooks.com) both ways, with the shared signing
 * the developers module uses too (server/core/webhooks/signing.ts): `webhook-id`, `webhook-timestamp` (unix
 * seconds) and `webhook-signature` (`v1,<base64 HMAC-SHA256 of id.timestamp.body>`, several space-separated).
 *
 * An incoming request is refused unless its signature matches (compared in constant time), its timestamp is within
 * `TOLERANCE_SECONDS` of now either way, and its id is new for that trigger (the firing's unique key, ./fire.ts).
 */
import { timingSafeEqual } from 'node:crypto';
import { signatureHeader, signatureOf } from '../../core/webhooks/signing.ts';

export const TOLERANCE_SECONDS = 5 * 60;

export type Refusal = 'missing_headers' | 'bad_signature' | 'expired' | 'replayed';

export interface IncomingHeaders {
  readonly id: string | undefined;
  readonly timestamp: string | undefined;
  readonly signature: string | undefined;
}

const sameText = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Null when the request is signed by `secret` and fresh; else why it is refused (a replay is checked by the caller). */
export function verifyIncoming(
  secret: string,
  headers: IncomingHeaders,
  body: string,
  nowMs: number,
): Exclude<Refusal, 'replayed'> | null {
  const { id, timestamp, signature } = headers;
  if (id === undefined || timestamp === undefined || signature === undefined || id === '' || id.length > 200) {
    return 'missing_headers';
  }
  if (!/^\d{1,12}$/.test(timestamp)) return 'missing_headers';
  const seconds = Number(timestamp);
  const expected = signatureOf(secret, id, seconds, body);
  const matches = signature.split(' ').some((candidate) => sameText(candidate, expected));
  if (!matches) return 'bad_signature';
  if (Math.abs(Math.floor(nowMs / 1000) - seconds) > TOLERANCE_SECONDS) return 'expired';
  return null;
}

/** The headers of an outgoing request: the delivery's id stays the same on every attempt; the time is now's. */
export function signOutgoing(secret: string, id: string, body: string, nowMs: number): Record<string, string> {
  const timestamp = Math.floor(nowMs / 1000);
  return {
    'content-type': 'application/json',
    'webhook-id': id,
    'webhook-timestamp': String(timestamp),
    'webhook-signature': signatureHeader([secret], id, timestamp, body),
  };
}
