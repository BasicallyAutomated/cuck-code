/**
 * The HMAC channel between the deploy runner and the parties allowed to talk to it (the hub's deploys feature, the
 * watchdog). Every request and every answer is signed; the shared secret never crosses the wire.
 *
 *   request:  X-CC-Client: <clientId>   X-CC-Time: <ms>   X-CC-Nonce: <24 random bytes, base64url>
 *             X-CC-Mac: HMAC(secret, "cc-deploy-req" ‖ clientId ‖ METHOD ‖ path?query ‖ time ‖ nonce ‖ sha256(body))
 *   answer:   X-CC-Mac: HMAC(secret, "cc-deploy-res" ‖ clientId ‖ nonce ‖ status ‖ sha256(body))
 *
 * The receiver refuses an unknown client, a time more than `MAX_SKEW_MS` away, a nonce it has seen, and a wrong MAC
 * (constant time). The answer's MAC binds it to the request's nonce, so a recorded answer cannot be replayed to
 * another request. TLS still gives confidentiality on a routed network; this layer is integrity and authentication.
 *
 * Pure apart from `node:crypto`; both ends (runner, its clients) use it.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const MAX_SKEW_MS = 60_000;
export const CLIENT_ID = /^[a-z][a-z0-9-]{1,31}$/;
const NONCE = /^[A-Za-z0-9_-]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;

export interface SignedHeaders {
  readonly 'x-cc-client': string;
  readonly 'x-cc-time': string;
  readonly 'x-cc-nonce': string;
  readonly 'x-cc-mac': string;
}

const sha256 = (body: string): string => createHash('sha256').update(body).digest('hex');
const mac = (secret: string, ...parts: readonly string[]): string =>
  createHmac('sha256', secret).update(parts.join('\0')).digest('hex');

function macEquals(expected: string, given: string | undefined): boolean {
  if (given === undefined || !HEX64.test(given)) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(given, 'hex'));
}

export function signRequest(
  clientId: string,
  secret: string,
  method: string,
  path: string,
  body: string,
  now: number = Date.now(),
): SignedHeaders {
  const nonce = randomBytes(24).toString('base64url');
  const time = String(now);
  return {
    'x-cc-client': clientId,
    'x-cc-time': time,
    'x-cc-nonce': nonce,
    'x-cc-mac': mac(secret, 'cc-deploy-req', clientId, method.toUpperCase(), path, time, nonce, sha256(body)),
  };
}

export const signResponse = (clientId: string, secret: string, nonce: string, status: number, body: string): string =>
  mac(secret, 'cc-deploy-res', clientId, nonce, String(status), sha256(body));

export function verifyResponse(
  clientId: string,
  secret: string,
  nonce: string,
  status: number,
  body: string,
  given: string | undefined,
): boolean {
  return macEquals(signResponse(clientId, secret, nonce, status, body), given);
}

export type VerifyResult =
  | { readonly ok: true; readonly clientId: string; readonly nonce: string }
  | { readonly ok: false; readonly reason: 'unknown-client' | 'stale' | 'replayed' | 'bad-mac' | 'malformed' };

/** Remembers nonces for twice the skew window, so a replay inside the window is refused. */
export class NonceCache {
  private readonly seen = new Map<string, number>();
  check(nonce: string, now: number): boolean {
    for (const [key, at] of this.seen) {
      if (now - at > 2 * MAX_SKEW_MS) this.seen.delete(key);
      else break;
    }
    if (this.seen.has(nonce)) return false;
    this.seen.set(nonce, now);
    return true;
  }
}

export function verifyRequest(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  secrets: ReadonlyMap<string, string>,
  method: string,
  path: string,
  body: string,
  nonces: NonceCache,
  now: number = Date.now(),
): VerifyResult {
  const one = (name: string): string | undefined => {
    const value = headers[name];
    return typeof value === 'string' ? value : undefined;
  };
  const clientId = one('x-cc-client');
  const time = one('x-cc-time');
  const nonce = one('x-cc-nonce');
  const given = one('x-cc-mac');
  if (
    clientId === undefined ||
    !CLIENT_ID.test(clientId) ||
    time === undefined ||
    !/^\d{1,16}$/.test(time) ||
    nonce === undefined ||
    !NONCE.test(nonce)
  ) {
    return { ok: false, reason: 'malformed' };
  }
  const secret = secrets.get(clientId);
  if (secret === undefined) return { ok: false, reason: 'unknown-client' };
  if (Math.abs(now - Number(time)) > MAX_SKEW_MS) return { ok: false, reason: 'stale' };
  const expected = mac(secret, 'cc-deploy-req', clientId, method.toUpperCase(), path, time, nonce, sha256(body));
  if (!macEquals(expected, given)) return { ok: false, reason: 'bad-mac' };
  if (!nonces.check(nonce, now)) return { ok: false, reason: 'replayed' };
  return { ok: true, clientId, nonce };
}
