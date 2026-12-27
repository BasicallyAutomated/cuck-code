/**
 * Who may open a preview or a published page (A2c.5), decided at the ONE place that issues capability paths:
 *
 *   private   only people who can see the project (its scope rule: server/features/code/workspace.ts › openForCode)
 *   people    those, plus the named people
 *   password  those, plus anyone who gives the password (scrypt, checked in constant time, rate-limited per address)
 *   public    anyone, signed in or not (a public page's game server is hard-capped: ./multiplayer.ts)
 *
 * The page's later requests (assets, its storage, its socket) carry no session at all (an opaque origin, A0.6): the
 * short-lived capability path issued here is what lets them in (./capability.ts).
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

export const SHARE_MODES = ['private', 'people', 'password', 'public'] as const;
export type ShareMode = (typeof SHARE_MODES)[number];

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;
const KEY_LENGTH = 32;
export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 200;

/** `scrypt$<salt b64url>$<hash b64url>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, KEY_LENGTH);
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function passwordMatches(password: string, stored: string | null): Promise<boolean> {
  if (stored === null) return false;
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || salt === undefined || hash === undefined) return false;
  const expected = Buffer.from(hash, 'base64url');
  const given = await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), KEY_LENGTH);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export interface AccessFacts {
  readonly mode: ShareMode;
  /** The viewer can see the project (always lets them in). */
  readonly projectViewer: boolean;
  /** The viewer is one of the named people. */
  readonly named: boolean;
  /** The viewer gave the right password just now. */
  readonly passwordOk: boolean;
}

/** Whether the viewer is let in. */
export function mayOpen(facts: AccessFacts): boolean {
  if (facts.projectViewer) return true;
  switch (facts.mode) {
    case 'private':
      return false;
    case 'people':
      return facts.named;
    case 'password':
      return facts.passwordOk;
    case 'public':
      return true;
  }
}

/** A sliding per-key counter: at most `limit` tries per `windowMs` (password guesses). */
export class TryLimiter {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #tries = new Map<string, number[]>();

  constructor(limit: number, windowMs: number) {
    this.#limit = limit;
    this.#windowMs = windowMs;
  }

  /** Records a try; false when the key is over its limit (the try is refused, not counted). */
  take(key: string, now: number): boolean {
    const recent = (this.#tries.get(key) ?? []).filter((at) => now - at < this.#windowMs);
    if (recent.length >= this.#limit) {
      this.#tries.set(key, recent);
      return false;
    }
    recent.push(now);
    this.#tries.set(key, recent);
    if (this.#tries.size > 10_000) this.#tries.delete(this.#tries.keys().next().value ?? key);
    return true;
  }
}
