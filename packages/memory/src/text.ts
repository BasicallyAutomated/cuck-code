/** Small text helpers the engine shares: tokens, token estimates, similarity, a stable string hash. Pure. */

const STOP = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'of',
  'to',
  'in',
  'on',
  'for',
  'is',
  'are',
  'was',
  'were',
  'be',
  'it',
  'its',
  'this',
  'that',
  'with',
  'as',
  'at',
  'by',
  'we',
  'i',
  'you',
  'they',
  'he',
  'she',
  'our',
  'their',
  'my',
  'your',
]);

/**
 * A deliberately light suffix stripper (plurals, -ed, -ing, -ies): enough that "approves" meets "approved" and
 * "invoices" meets "invoice" in the JS full-text paths. The old hosted database stems with its own `english` configuration instead.
 */
export function stem(token: string): string {
  if (token.length <= 4) return token;
  let t = token;
  if (t.endsWith('ies') && t.length > 5) t = `${t.slice(0, -3)}y`;
  else if (t.endsWith('ing') && t.length > 6) t = t.slice(0, -3);
  else if (t.endsWith('ed') && t.length > 5) t = t.slice(0, -2);
  else if (t.endsWith('es') && t.length > 5) t = t.slice(0, -2);
  else if (t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
  if (t.endsWith('e') && t.length > 4) t = t.slice(0, -1);
  return t;
}

/** Lower-case alphanumeric tokens, stop words dropped, stemmed unless `stemmed` is false (the old hosted database stems itself). */
export function tokenize(text: string, stemmed = true): string[] {
  const out: string[] = [];
  for (const match of text.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0];
    if (token.length > 1 && !STOP.has(token)) out.push(stemmed ? stem(token) : token);
  }
  return out;
}

/** A rough token count (4 characters a token): the budget's unit, never a billing figure. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim();
}

export function jaccard(a: string, b: string): number {
  const left = new Set(tokenize(a));
  const right = new Set(tokenize(b));
  if (left.size === 0 && right.size === 0) return 1;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/** FNV-1a (32 bit, twice with different offsets): a stable, dependency-free digest for "did the input change". */
export function stableHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

export function anchorKey(anchor: { readonly kind: string; readonly id: string }): string {
  return `${anchor.kind}:${anchor.id}`;
}
