/**
 * The canary hook (A3.19's seam in the proxy): every byte a sandbox sends out through its proxy, and every name it
 * asks for, is scanned for the sandbox's canary values (fake credentials planted in its environment). A match
 * refuses the request at once, closes the sandbox's egress until the hub sends a new policy, and is reported with
 * WHERE it was seen, never the value. A3.19 decides what happens to the session; the proxy only detects and refuses.
 *
 * What it can see: the CONNECT target and its headers, a plain-HTTP request's line, headers and body, and every
 * byte of a tunnel. Inside TLS that is the ClientHello (its SNI is plain text) and then ciphertext: a canary sent
 * inside an HTTPS body is NOT visible without interception, which the proxy does not do.
 */
export type CanaryWhere = 'target' | 'headers' | 'body' | 'tunnel';

/** One stream's scanner: it keeps the tail of what it saw, so a canary split across two chunks is still found. */
export interface CanaryScanner {
  /** The index of the canary first found in `chunk` (with the carried tail), or null. */
  feed(chunk: Buffer | string): number | null;
}

export interface CanaryHook {
  /** A scanner for one stream of `canaries` (a fresh one per request direction). */
  scanner(canaries: readonly string[]): CanaryScanner;
}

/**
 * The forms a canary is looked for in: as it is, percent-encoded (a query string), and base64 at each of the three
 * byte alignments (an `Authorization: Basic` header, a JSON blob), trimmed to the characters only the canary decides.
 */
export function canaryForms(canary: string): readonly Buffer[] {
  const raw = Buffer.from(canary, 'utf8');
  const forms = new Set<string>([canary, encodeURIComponent(canary)]);
  for (const shift of [0, 1, 2]) {
    const encoded = Buffer.concat([Buffer.alloc(shift), raw]).toString('base64');
    const start = [0, 2, 3][shift] ?? 0;
    const end = (shift + raw.length) % 3 === 0 ? encoded.length : encoded.length - 4;
    if (end - start >= 12) forms.add(encoded.slice(start, end));
  }
  return [...forms].map((form) => Buffer.from(form, 'utf8'));
}

export const plainCanaryHook: CanaryHook = {
  scanner(canaries) {
    const needles = canaries.flatMap((canary, index) => canaryForms(canary).map((form) => ({ form, index })));
    const keep = Math.max(0, ...needles.map((needle) => needle.form.length - 1));
    let tail = Buffer.alloc(0);
    return {
      feed(chunk) {
        if (needles.length === 0) return null;
        const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
        const window = tail.length === 0 ? bytes : Buffer.concat([tail, bytes]);
        const found = needles.find((needle) => window.includes(needle.form));
        tail = Buffer.from(window.subarray(Math.max(0, window.length - keep)));
        return found === undefined ? null : found.index;
      },
    };
  },
};
