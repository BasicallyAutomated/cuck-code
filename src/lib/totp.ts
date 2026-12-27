/**
 * TOTP (RFC 6238, over HOTP RFC 4226) with WebCrypto: what an authenticator app computes from a shared secret. The
 * mock backend checks codes with it (src/api/worker/mock/security-store.ts) and the tests compute them; a real
 * server does the same on its side. Environment-neutral
 * (main thread, workers, Node 20+).
 */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const TOTP_DEFAULTS = { digits: 6, periodSeconds: 30, algorithm: 'SHA1' } as const;

export type TotpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';

const HASH = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' } as const satisfies Record<TotpAlgorithm, string>;

export interface TotpOptions {
  readonly digits?: number;
  readonly periodSeconds?: number;
  readonly algorithm?: TotpAlgorithm;
}

/** Base32 (RFC 4648, case-insensitive, spaces and padding ignored) → bytes; throws on another character. */
export function base32ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.replace(/[\s=]/g, '').toUpperCase();
  const bytes = new Uint8Array(Math.floor((clean.length * 5) / 8));
  let bits = 0;
  let value = 0;
  let index = 0;
  for (const char of clean) {
    const digit = BASE32.indexOf(char);
    if (digit < 0) throw new Error('not base32');
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[index] = (value >>> bits) & 0xff;
      index += 1;
    }
  }
  return bytes;
}

/** Bytes → base32 without padding. */
export function bytesToBase32(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32.charAt((value >>> bits) & 31);
    }
  }
  if (bits > 0) out += BASE32.charAt((value << (5 - bits)) & 31);
  return out;
}

/** The HOTP code for one counter value. */
export async function hotp(
  secret: Uint8Array<ArrayBuffer>,
  counter: number,
  options: TotpOptions = {},
): Promise<string> {
  const digits = options.digits ?? TOTP_DEFAULTS.digits;
  const algorithm = options.algorithm ?? TOTP_DEFAULTS.algorithm;
  const message = new Uint8Array(8);
  // 64-bit big-endian counter (the high word stays 0 until the year 10889 at 30 s steps).
  const view = new DataView(message.buffer);
  view.setUint32(0, Math.floor(counter / 0x1_0000_0000));
  view.setUint32(4, counter >>> 0);
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: HASH[algorithm] }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((mac[offset] ?? 0) & 0x7f) << 24) |
    ((mac[offset + 1] ?? 0) << 16) |
    ((mac[offset + 2] ?? 0) << 8) |
    (mac[offset + 3] ?? 0);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** The time step `atMs` falls in. */
export function totpCounter(atMs: number, periodSeconds: number = TOTP_DEFAULTS.periodSeconds): number {
  return Math.floor(atMs / 1000 / periodSeconds);
}

/** The code an authenticator app shows at `atMs` for a base32 secret. */
export function totp(secretBase32: string, atMs: number, options: TotpOptions = {}): Promise<string> {
  return hotp(base32ToBytes(secretBase32), totpCounter(atMs, options.periodSeconds), options);
}

/**
 * Checks a code against the steps around `atMs` (`window` steps either side: 1 tolerates a clock 30 s off and a
 * code typed as it rolled over). Answers the matching step, so a server can refuse a step it already accepted
 * (replay), or null.
 */
export async function verifyTotp(
  secretBase32: string,
  code: string,
  atMs: number,
  options: TotpOptions & { readonly window?: number } = {},
): Promise<number | null> {
  const digits = options.digits ?? TOTP_DEFAULTS.digits;
  if (!new RegExp(`^\\d{${String(digits)}}$`).test(code)) return null;
  const secret = base32ToBytes(secretBase32);
  const now = totpCounter(atMs, options.periodSeconds);
  const window = options.window ?? 1;
  for (let step = now - window; step <= now + window; step += 1) {
    if ((await hotp(secret, step, options)) === code) return step;
  }
  return null;
}

/** `otpauth://totp/…`: the Key Uri Format authenticator apps read from a QR code. */
export function otpauthUri(input: {
  readonly secret: string;
  readonly issuer: string;
  readonly accountName: string;
  readonly digits?: number;
  readonly periodSeconds?: number;
  readonly algorithm?: TotpAlgorithm;
}): string {
  const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.accountName)}`;
  const query = new URLSearchParams({
    secret: input.secret,
    issuer: input.issuer,
    algorithm: input.algorithm ?? TOTP_DEFAULTS.algorithm,
    digits: String(input.digits ?? TOTP_DEFAULTS.digits),
    period: String(input.periodSeconds ?? TOTP_DEFAULTS.periodSeconds),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}
