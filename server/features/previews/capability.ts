/**
 * Capability paths (DESIGN § Hosting browser projects, level 1): a published page's assets and its one socket are
 * reached through `/p/<pageId>/c/<cap>/…`, where `<cap>` is a short-lived token the hub signed when it let a viewer
 * in. The page runs at an opaque origin and carries no session (A0.6: the hub's `__Host-`/`SameSite=Strict` state is
 * never sent from it), so the token is the ONLY thing that authorizes those requests:
 *
 *   payload  { p: pageId, v: version, u: viewer, exp: epoch seconds }   base64url(JSON)
 *   token    <payload>.<base64url(HMAC-SHA256(key, payload))>
 *
 * The key is derived from the `previews` app key (core/secrets/app-keys.ts; HKDF, its own label per purpose: `page` for published builds, `live` for a
 * running preview), so a token from another server or for the other purpose never verifies. A token names its VERSION: a page loaded before a rollback keeps its bytes coherent, and a new
 * entry after the rollback is handed the old version.
 */
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

export interface PageCap {
  /** The page id (a UUID). */
  readonly p: string;
  /** The version the viewer was let into. */
  readonly v: number;
  /** Who: a user id, or `anon:<random>` (the storage shim keys a viewer's saves by it). */
  readonly u: string;
  /** Expiry, seconds since the epoch. */
  readonly exp: number;
}

export type CapCheck =
  { readonly ok: true; readonly cap: PageCap } | { readonly ok: false; readonly reason: 'invalid' | 'expired' };

const TOKEN = /^[A-Za-z0-9_-]{8,1024}\.[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VIEWER = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|anon:[A-Za-z0-9_-]{16,64})$/;

/** What a capability opens: a published build (`/p/`) or a running preview (`/pv/`). */
export type CapPurpose = 'page' | 'live' | 'files';

/** The capability key for this server and purpose (derived once; never the secret itself). */
export function capabilityKey(serverSecret: string, purpose: CapPurpose): Buffer {
  return Buffer.from(hkdfSync('sha256', serverSecret, 'cc-previews', `cc-previews/${purpose}-capability/v1`, 32));
}

const mac = (key: Buffer, payload: string): string => createHmac('sha256', key).update(payload).digest('base64url');

export function signCap(key: Buffer, cap: PageCap): string {
  const payload = Buffer.from(JSON.stringify({ p: cap.p, v: cap.v, u: cap.u, exp: cap.exp })).toString('base64url');
  return `${payload}.${mac(key, payload)}`;
}

/** Checks the signature first, then the shape, then the expiry (`nowSeconds`). */
export function verifyCap(key: Buffer, token: string, nowSeconds: number): CapCheck {
  if (!TOKEN.test(token)) return { ok: false, reason: 'invalid' };
  const [payload = '', signature = ''] = token.split('.');
  const expected = Buffer.from(mac(key, payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'invalid' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (typeof parsed !== 'object' || parsed === null) return { ok: false, reason: 'invalid' };
  const record = parsed as Record<string, unknown>;
  const { p, v, u, exp } = record;
  if (
    typeof p !== 'string' ||
    !UUID.test(p) ||
    typeof v !== 'number' ||
    !Number.isInteger(v) ||
    v < 1 ||
    typeof u !== 'string' ||
    !VIEWER.test(u) ||
    typeof exp !== 'number' ||
    !Number.isFinite(exp)
  ) {
    return { ok: false, reason: 'invalid' };
  }
  if (exp <= nowSeconds) return { ok: false, reason: 'expired' };
  return { ok: true, cap: { p, v, u, exp } };
}
