/**
 * cyrb53 — a fast, well-distributed 53-bit string hash (bryc, public domain). Used for content hashes
 * (render-cache keys, block identity), never for security: it is not collision-resistant against an
 * adversary. 53 bits keeps the result exact in a JS number, so no BigInt is needed and the base36 form
 * is at most 11 characters.
 *
 * Environment-neutral (main thread and workers).
 */

/** Numeric cyrb53 of the UTF-16 code units of `input`. Same input + seed → same output, everywhere. */
export function cyrb53(input: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** cyrb53 as a compact base36 string (≤ 11 chars) — the form used in cache keys and protocol fields. */
export function hashString(input: string, seed = 0): string {
  return cyrb53(input, seed).toString(36);
}

/**
 * Hash of several parts without concatenation ambiguity (`['ab','c']` ≠ `['a','bc']`): each part is
 * length-prefixed before hashing.
 */
export function hashParts(parts: readonly string[], seed = 0): string {
  let joined = '';
  for (const part of parts) joined += `${String(part.length)}:${part}`;
  return hashString(joined, seed);
}
