/** What a typed link address becomes (RichTextLinkEditor's Apply; the app may reuse it). */
import { isRichTextSafeUrl } from '../../lib/rich-text.ts';

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const DOMAIN_LIKE = /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?:[/?#:].*)?$/u;
const EMAIL_LIKE = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;

/**
 * What a typed address becomes: `example.com` → `https://example.com`, `a@b.example` → `mailto:a@b.example`; a relative path
 * or an in-page anchor stays; anything unsafe or empty is null.
 */
export function normalizeLinkHref(input: string): string | null {
  const value = input.trim();
  if (value === '') return null;
  if (!SCHEME.test(value)) {
    if (EMAIL_LIKE.test(value)) return `mailto:${value}`;
    if (DOMAIN_LIKE.test(value)) return `https://${value}`;
  }
  return isRichTextSafeUrl(value) ? value : null;
}
