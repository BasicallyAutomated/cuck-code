/**
 * The one `mailto:` reduction, shared by the markdown worker's link policy (src/workers/markdown/policy.ts:
 * what a rendered link may point to) and the external-URL policy (src/lib/external-url.ts, the platform adapters':
 * what may be opened). Rust's `sanitize_mailto` (src-tauri/src/navigation.rs) mirrors it rule for rule, and
 * tests/unit/lib/mailto.test.ts runs its cases:
 *  - the address is percent-decoded as UTF-8 and refused when it holds a control character (a CR/LF
 *    smuggles mail headers into a naive client) or is not UTF-8; it is kept as the URL parser left it;
 *  - only the allowed parameters (MAILTO_ALLOWED_PARAMS: subject, body; names case-insensitive, emitted
 *    lower-case) survive, so cc/bcc/attach never do; each value is decoded and re-encoded like
 *    `encodeURIComponent`, and a value that is not UTF-8 drops its parameter, not the URL.
 * mailto (RFC 6068) uses plain percent-encoding: `+` is a literal plus and a space is `%20`. Form encoding
 * (URLSearchParams) would turn an encoded space into `+`, which every later reader — this function, Rust's
 * guard, the mail client — reads back as a plus sign; so the query is parsed and rebuilt by hand.
 *
 * Environment-neutral (main thread and workers).
 */
import { MAILTO_ALLOWED_PARAMS } from './url-policy.ts';

export const MAILTO_SCHEME = 'mailto:';

const PERCENT_ESCAPE = /^[0-9A-Fa-f]{2}$/;
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });
const UTF8 = new TextEncoder();

/**
 * Rust's `percent_decode_str(s).decode_utf8()`: every valid `%XX` becomes its byte, anything else (a lone or
 * malformed `%`) stays literal, and the bytes must be valid UTF-8 (null otherwise). `decodeURIComponent`
 * differs: it throws on a malformed `%`, which would refuse URLs Rust accepts.
 */
export function percentDecodeUtf8(input: string): string | null {
  // Linear, with one encode per literal run (not per character): links in model output can be huge.
  const parts: Uint8Array[] = [];
  let length = 0;
  const push = (bytes: Uint8Array): void => {
    parts.push(bytes);
    length += bytes.length;
  };
  let literalFrom = 0;
  let i = input.indexOf('%');
  while (i !== -1) {
    const escape = input.slice(i + 1, i + 3);
    if (PERCENT_ESCAPE.test(escape)) {
      // Runs end at a '%', never inside a surrogate pair (the URL parser leaves components ASCII anyway).
      if (i > literalFrom) push(UTF8.encode(input.slice(literalFrom, i)));
      push(Uint8Array.of(Number.parseInt(escape, 16)));
      literalFrom = i + 3;
      i = input.indexOf('%', literalFrom);
    } else {
      i = input.indexOf('%', i + 1);
    }
  }
  if (literalFrom < input.length) push(UTF8.encode(input.slice(literalFrom)));
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  try {
    return STRICT_UTF8.decode(bytes);
  } catch {
    return null;
  }
}

/** Unicode general category Cc — exactly Rust's `char::is_control`. */
const CONTROL_CHARACTER = /\p{Cc}/u;

export interface MailtoOptions {
  /**
   * A further check on the decoded address (the markdown link policy accepts exactly one plain address;
   * the external-URL policy, like Rust, any address without control characters).
   */
  readonly acceptAddress?: (address: string) => boolean;
}

/** The reduced `mailto:` URL (see the module comment), or null when it is refused or not a mailto at all. */
export function sanitizeMailto(url: URL, options: MailtoOptions = {}): string | null {
  if (url.protocol !== MAILTO_SCHEME) return null;
  const address = percentDecodeUtf8(url.pathname);
  if (address === null || CONTROL_CHARACTER.test(address)) return null;
  if (options.acceptAddress && !options.acceptAddress(address)) return null;
  const kept: string[] = [];
  for (const pair of url.search.slice(1).split('&')) {
    const separator = pair.indexOf('=');
    const name = (separator < 0 ? pair : pair.slice(0, separator)).toLowerCase();
    if (!(MAILTO_ALLOWED_PARAMS as readonly string[]).includes(name)) continue;
    const value = percentDecodeUtf8(separator < 0 ? '' : pair.slice(separator + 1));
    if (value === null) continue;
    kept.push(`${name}=${encodeURIComponent(value)}`);
  }
  return `${MAILTO_SCHEME}${url.pathname}${kept.length > 0 ? `?${kept.join('&')}` : ''}`;
}
