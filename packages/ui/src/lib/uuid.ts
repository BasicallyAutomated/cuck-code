/**
 * UUIDv7 (RFC 9562): 48-bit Unix-ms timestamp + version + 12-bit counter + variant + 62 random bits.
 * Used for client-generated ids (e.g. `clientMessageId`), so ids sort by creation time.
 *
 * Built on `crypto.getRandomValues` only: `crypto.randomUUID` is v4 and needs a secure context, which
 * plain-http dev hosts and some embedded webviews do not provide.
 *
 * Monotonic within a session (RFC 9562 §6.2, method 1): ids created in the same millisecond increment a
 * counter in `rand_a` that starts at a random 11-bit value (leaving headroom); if it overflows, or the
 * clock steps backwards, the timestamp is advanced past the last one used instead of going back in time.
 *
 * Environment-neutral (main thread and workers).
 */

const COUNTER_MAX = 0xfff;
const HEX: readonly string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

let lastMs = -1;
let counter = 0;

export const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function uuidv7(): string {
  const random = new Uint8Array(10);
  crypto.getRandomValues(random);
  const rnd = (i: number): number => random[i] ?? 0;
  const seed = ((rnd(0) & 0x07) << 8) | rnd(1);

  let ms = Date.now();
  if (ms > lastMs) {
    lastMs = ms;
    counter = seed;
  } else {
    counter++;
    if (counter > COUNTER_MAX) {
      lastMs++;
      counter = seed;
    }
    ms = lastMs;
  }

  const bytes = new Uint8Array(16);
  // 48-bit big-endian timestamp; beyond 2^32, so division instead of bit shifts.
  let remaining = ms;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }
  bytes[6] = 0x70 | (counter >> 8);
  bytes[7] = counter & 0xff;
  bytes[8] = 0x80 | (rnd(2) & 0x3f);
  for (let i = 9; i < 16; i++) bytes[i] = rnd(i - 6);

  let out = '';
  for (let i = 0; i < 16; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) out += '-';
    out += HEX[bytes[i] ?? 0] ?? '00';
  }
  return out;
}

export function isUuidV7(value: string): boolean {
  return UUID_V7_PATTERN.test(value);
}

/** The Unix-ms timestamp embedded in a UUIDv7 (NaN for anything else). */
export function uuidv7Timestamp(id: string): number {
  if (!isUuidV7(id)) return Number.NaN;
  return Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}
