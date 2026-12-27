/**
 * Account passwords (accounts plan, phase 1): argon2id through Node's built-in `crypto.argon2` (Node ≥ 24.7; no
 * native add-on to build or licence), stored as a PHC string (`$argon2id$v=19$m=…,t=…,p=…$salt$hash`) so the
 * parameters can be raised later: `needsRehash` says when a stored hash uses weaker ones, and sign-in re-hashes it.
 * Ported from the archived server mode (0812585c1, server/features/auth/password.ts). It lives in core because the
 * LAN page's gateway (core/lan) checks the same hashes when a person signs in there.
 *
 * Parameters: OWASP's argon2id baseline (19 MiB, 2 passes, 1 lane). The password is NFKC-normalised first, as the
 * LAN page's own password is (../lan/password.ts), so the same characters typed on another keyboard still match.
 * A stored string with parameters outside sane bounds is refused, never derived: a planted row cannot make one
 * check cost gigabytes.
 */
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

export const ARGON2_PARAMS = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32 } as const;

/** The most a stored hash may ask for (KiB of memory, passes, lanes); anything past it is refused. */
const LIMITS = { memory: 262_144, passes: 10, parallelism: 16 } as const;

interface Params {
  readonly memory: number;
  readonly passes: number;
  readonly parallelism: number;
  readonly tagLength: number;
}

function derive(password: string, salt: Buffer, params: Params): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2('argon2id', { message: password.normalize('NFKC'), nonce: salt, ...params }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

const b64 = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, ARGON2_PARAMS);
  const { memory, passes, parallelism } = ARGON2_PARAMS;
  return `$argon2id$v=19$m=${String(memory)},t=${String(passes)},p=${String(parallelism)}$${b64(salt)}$${b64(key)}`;
}

interface Parsed {
  readonly memory: number;
  readonly passes: number;
  readonly parallelism: number;
  readonly salt: Buffer;
  readonly key: Buffer;
}

function parse(phc: string): Parsed | null {
  const match = /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=(\d{1,3})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/.exec(phc);
  if (match === null) return null;
  const [, m, t, p, salt, key] = match;
  const parsed = {
    memory: Number(m),
    passes: Number(t),
    parallelism: Number(p),
    salt: Buffer.from(salt ?? '', 'base64'),
    key: Buffer.from(key ?? '', 'base64'),
  };
  const sane =
    parsed.parallelism >= 1 &&
    parsed.parallelism <= LIMITS.parallelism &&
    parsed.memory >= 8 * parsed.parallelism &&
    parsed.memory <= LIMITS.memory &&
    parsed.passes >= 1 &&
    parsed.passes <= LIMITS.passes &&
    parsed.salt.length >= 8 &&
    parsed.key.length >= 4;
  return sane ? parsed : null;
}

/** Whether `password` is the one `phc` was made from. A malformed or out-of-bounds `phc` answers false, never throws. */
export async function verifyPassword(password: string, phc: string): Promise<boolean> {
  const parsed = parse(phc);
  if (parsed === null) return false;
  const key = await derive(password, parsed.salt, {
    memory: parsed.memory,
    passes: parsed.passes,
    parallelism: parsed.parallelism,
    tagLength: parsed.key.length,
  });
  return key.length === parsed.key.length && timingSafeEqual(key, parsed.key);
}

/** Whether a stored hash should be made again with today's parameters (weaker ones, or not an argon2id string). */
export function needsRehash(phc: string): boolean {
  const parsed = parse(phc);
  return (
    parsed === null ||
    parsed.memory < ARGON2_PARAMS.memory ||
    parsed.passes < ARGON2_PARAMS.passes ||
    parsed.key.length < ARGON2_PARAMS.tagLength
  );
}

/** A hash of a random password: verifying against it costs what a real check costs (no account enumeration by time). */
let dummy: Promise<string> | undefined;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(randomBytes(16).toString('hex'));
  return dummy;
}
