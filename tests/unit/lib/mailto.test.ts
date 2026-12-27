/**
 * The one mailto: reduction (src/lib/mailto.ts), on its own and through both of its users: the markdown
 * worker's link policy (what a rendered link points to) and the platform's external-URL policy (what is
 * opened). Rust's `sanitize_mailto` (src-tauri/src/navigation.rs) implements the same rules; the cases
 * marked "Rust" are its unit cases.
 */
import { describe, expect, it } from 'vitest';
import { percentDecodeUtf8, sanitizeMailto } from '../../../src/lib/mailto.ts';
import { toAllowedExternalUrl } from '../../../src/lib/external-url.ts';
import { safeHref } from '../../../src/workers/markdown/policy.ts';

const reduce = (raw: string): string | null => sanitizeMailto(new URL(raw));

describe('sanitizeMailto', () => {
  it('keeps an encoded space as %20 (RFC 6068), never form-encoded as "+"', () => {
    expect(reduce('mailto:a@example.com?subject=Hello%20world&body=Line%201%0D%0ALine%202')).toBe(
      'mailto:a@example.com?subject=Hello%20world&body=Line%201%0D%0ALine%202',
    );
  });

  it('reads "+" as a literal plus and keeps it one (Rust: re-encoded as %2B)', () => {
    expect(reduce('mailto:a@example.com?subject=a+b')).toBe('mailto:a@example.com?subject=a%2Bb');
  });

  it('keeps only subject and body, names case-insensitive (Rust)', () => {
    expect(reduce('mailto:a@example.com?SUBJECT=x&cc=c@example.com&Body=y&bcc=b@example.com&attach=/etc/passwd')).toBe(
      'mailto:a@example.com?subject=x&body=y',
    );
  });

  it('refuses control characters in the decoded address, drops non-UTF-8 values (Rust)', () => {
    expect(reduce('mailto:a@example.com%0D%0ABcc:evil@example.com')).toBeNull();
    expect(reduce('mailto:a@example.com?subject=%FF&body=ok')).toBe('mailto:a@example.com?body=ok');
  });

  it('is not a mailto reduction for other schemes', () => {
    expect(reduce('https://example.com/?subject=x')).toBeNull();
  });

  it('applies a caller-supplied address check to the decoded address', () => {
    const url = new URL('mailto:a%40b@example.com');
    expect(sanitizeMailto(url, { acceptAddress: (address) => address === 'a@b@example.com' })).toBe(
      'mailto:a%40b@example.com',
    );
    expect(sanitizeMailto(url, { acceptAddress: () => false })).toBeNull();
  });

  it('is idempotent: its output reduces to itself', () => {
    for (const raw of [
      'mailto:a@example.com?subject=Hello%20world&body=a+b%0A%C3%A9',
      'mailto:A@Example.com?Subject=x&subject=y',
      'mailto:?body=only',
    ]) {
      const once = reduce(raw);
      expect(once, raw).not.toBeNull();
      expect(reduce(once ?? ''), raw).toBe(once);
    }
  });
});

describe('percentDecodeUtf8', () => {
  it('decodes valid escapes, leaves malformed ones literal, refuses invalid UTF-8 (Rust percent_decode_str)', () => {
    expect(percentDecodeUtf8('caf%C3%A9%20x')).toBe('café x');
    expect(percentDecodeUtf8('50%')).toBe('50%');
    expect(percentDecodeUtf8('a%zz')).toBe('a%zz');
    expect(percentDecodeUtf8('%FF')).toBeNull();
    expect(percentDecodeUtf8('+')).toBe('+');
  });
});

describe('markdown link policy → external-URL policy', () => {
  it('a rendered mailto link opens with the subject and body the author wrote (no "+" for spaces)', () => {
    const href = safeHref('mailto:a@example.com?subject=Hello%20world&body=Line%201%0D%0ALine%202');
    expect(href).toBe('mailto:a@example.com?subject=Hello%20world&body=Line%201%0D%0ALine%202');
    // What the platform (and Rust's guard, by the same rules) opens is exactly what the link carries.
    expect(toAllowedExternalUrl(href ?? '')).toBe(href);
  });

  it('agrees with the platform on every allowed mailto it renders', () => {
    for (const raw of [
      'mailto:someone@example.com?subject=Hi&body=Yo&cc=evil@x.example',
      'mailto:x.y@sub.example.org?subject=a+b',
      'mailto:a@example.com?body=caf%C3%A9%20%26%20cr%C3%A8me',
      'mailto:a@example.com?subject=%FF&body=kept',
    ]) {
      const href = safeHref(raw);
      expect(href, raw).toBeDefined();
      expect(toAllowedExternalUrl(href ?? ''), raw).toBe(href);
    }
  });

  it('renders as text what the platform would refuse, and more (one plain address only)', () => {
    expect(safeHref('mailto:a@example.com%0D%0ABcc:evil@example.com')).toBeUndefined();
    expect(safeHref('mailto:a@b.example,c@d.example')).toBeUndefined();
    expect(toAllowedExternalUrl('mailto:a@b.example,c@d.example')).toBe('mailto:a@b.example,c@d.example');
  });
});
