/**
 * Link and image policy, applied to sanitized hast (rehype-sanitize already dropped disallowed schemes;
 * this is the stricter, explicit second line):
 *  - links: absolute `http:` / `https:` URLs without credentials, or `mailto:` with exactly one address,
 *    reduced to address + subject + body by the reduction the platform opens with (src/lib/mailto.ts);
 *    anything else (relative paths, in-page anchors, other schemes) renders as its text;
 *  - spoofed links — visible text that looks like a URL for a different host than the href — show the
 *    real destination as their text;
 *  - images: absolute `http:` / `https:` only, never inside a link (the image is replaced by its alt
 *    text); the adapter renders a "Load image" placeholder, nothing is fetched automatically;
 *  - no interactive element inside another: links/footnote anchors nested in a link become text.
 */
import type { Element, ElementContent, Root } from 'hast';
import { sanitizeMailto } from '../../lib/mailto.ts';

/**
 * One address; deliberately stricter than RFC 5322 (no quoted locals, comments or lists, no empty domain
 * labels). The domain is dot-separated labels that cannot contain a dot, so there is exactly one way to
 * split it: the match is linear (a class that included `.` let `+\.` split anywhere, quadratic on a long
 * run of dots), and anything longer than an address can be is rejected before the regex runs.
 */
const MAIL_ADDRESS = /^[^\s@<>()[\]\\,;:"]+@(?:[^\s@<>()[\]\\,;:".]+\.)+[^\s@<>()[\]\\,;:".]+$/;
/** RFC 5321's limit for a forward path (an address in a mailto: is never longer). */
export const MAX_MAIL_ADDRESS = 254;
/** Visible link text that reads as a URL or bare domain. */
const URL_LIKE_TEXT = /^(?:https?:\/\/)?(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}(?:[/:?#]\S*)?$/iu;

function parseAbsolute(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

/** Exactly one plain address (see MAIL_ADDRESS), checked by length first so the regex never sees more. */
const isMailAddress = (address: string): boolean => address.length <= MAX_MAIL_ADDRESS && MAIL_ADDRESS.test(address);

/** The href to render, or undefined when the link must render as text. */
export function safeHref(href: unknown): string | undefined {
  if (typeof href !== 'string') return undefined;
  const url = parseAbsolute(href.trim());
  if (!url) return undefined;
  if (url.protocol === 'http:' || url.protocol === 'https:') return url.username || url.password ? undefined : url.href;
  // The shared reduction (src/lib/mailto.ts, also the platform's external-URL policy), plus one address.
  if (url.protocol === 'mailto:') return sanitizeMailto(url, { acceptAddress: isMailAddress }) ?? undefined;
  return undefined;
}

/** The image URL to offer for loading, or undefined when the image must render as its alt text. */
export function safeImageSrc(src: unknown): string | undefined {
  if (typeof src !== 'string') return undefined;
  const url = parseAbsolute(src.trim());
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return undefined;
  return url.href;
}

const hostOf = (url: URL): string => url.hostname.replace(/^www\./, '').toLowerCase();

/** True when `text` looks like a URL for a different host than `href` (classic phishing shape). */
export function isSpoofedLinkText(text: string, href: string): boolean {
  const visible = text.trim();
  if (!URL_LIKE_TEXT.test(visible)) return false;
  const shown = parseAbsolute(/^https?:\/\//i.test(visible) ? visible : `https://${visible}`);
  const target = parseAbsolute(href);
  if (!shown || !target) return false;
  if (target.protocol === 'mailto:') return true;
  return hostOf(shown) !== hostOf(target);
}

/** Concatenated text of a subtree (iterative). */
export function textContent(node: ElementContent | Root): string {
  let text = '';
  const stack: (ElementContent | Root)[] = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) break;
    if (current.type === 'text') text += current.value;
    else if (current.type === 'element' || current.type === 'root') {
      for (let i = current.children.length - 1; i >= 0; i--) {
        const child = current.children[i];
        if (child && child.type !== 'doctype') stack.push(child);
      }
    }
  }
  return text;
}

const isFootnoteAnchor = (element: Element): boolean =>
  element.properties['dataFootnoteRef'] !== undefined || element.properties['dataFootnoteBackref'] !== undefined;

function displayHref(href: string): string {
  return href.startsWith('mailto:') ? (href.slice('mailto:'.length).split('?')[0] ?? href) : href;
}

/** Applies the policy in place. */
export function applyLinkPolicy(root: Root): void {
  const stack: { readonly parent: Root | Element; readonly inLink: boolean }[] = [{ parent: root, inLink: false }];
  while (stack.length > 0) {
    const entry = stack.pop();
    if (!entry) break;
    const { parent, inLink } = entry;
    const children = parent.children as ElementContent[];
    let index = 0;
    while (index < children.length) {
      const child = children[index];
      if (child?.type !== 'element') {
        index++;
        continue;
      }
      if (child.tagName === 'a') {
        const footnote = isFootnoteAnchor(child);
        const href = inLink ? undefined : footnote ? child.properties.href : safeHref(child.properties.href);
        if (href === undefined || typeof href !== 'string') {
          // Unwrap: the link's content takes its place and is examined in turn.
          children.splice(index, 1, ...child.children);
          continue;
        }
        if (!footnote) {
          child.properties.href = href;
          if (isSpoofedLinkText(textContent(child), href)) {
            child.children = [{ type: 'text', value: displayHref(href) }];
          }
        }
        stack.push({ parent: child, inLink: true });
        index++;
        continue;
      }
      if (child.tagName === 'img') {
        const src = inLink ? undefined : safeImageSrc(child.properties.src);
        if (src === undefined) {
          const alt = child.properties.alt;
          children.splice(index, 1, { type: 'text', value: typeof alt === 'string' ? alt : '' });
          index++;
          continue;
        }
        child.properties.src = src;
        index++;
        continue;
      }
      stack.push({ parent: child, inLink });
      index++;
    }
  }
}
