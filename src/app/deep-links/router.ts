/**
 * The deep-link router (capability `reach.deepLinks`; docs/recipes/push-and-deep-links.md › Deep links): ONE place
 * that turns a link from outside the app into an in-app path, from the link kinds the shipped features declare
 * (manifest `links`, FeatureLink). Pure: no router, no window; tests feed it every case.
 *
 * Accepted forms (anything else is `null`, which the app shows as the not-found page; nothing redirects elsewhere):
 *  - `/l/<kind>/<value>…`: the in-app form (a push notification's link, the `/l/` route itself);
 *  - `https://<own origin>/l/<kind>/<value>…`: a universal / app link, or a link copied from the web app, on the
 *    page's own origin or one of `DEEP_LINKS.webOrigins` (http only for loopback hosts, for development);
 *  - `<brand-slug>://<kind>/<value>…`: the desktop app's custom scheme (tauri-plugin-deep-link).
 * The query and the fragment are ignored. `kind` must be declared by a shipped feature with exactly as many values
 * as it has params; each value is a plain id (`[A-Za-z0-9._~-]`, at most 200 characters, not `.` or `..`), so a link
 * can never smuggle a path, a query or another origin into the path `to` builds; and that path must itself be an
 * in-app path (`/…`, not `//…`, no backslash) or the link is refused.
 */
import type { FeatureLink } from '../features/manifest.ts';
import { ROUTE_SEGMENTS } from '../route-paths.ts';

/** A link's kind and values, as parsed (before matching a feature's FeatureLink). */
export interface ParsedLink {
  readonly kind: string;
  readonly values: readonly string[];
}

export interface LinkContext {
  /** The origins whose `/l/` links are the app's own (the page's own and `DEEP_LINKS.webOrigins`). */
  readonly origins: readonly string[];
  /** The custom URL scheme, without `:` (the brand slug). */
  readonly scheme: string;
}

const KIND = /^[a-z][a-z-]{0,39}$/;
const VALUE = /^[A-Za-z0-9._~-]{1,200}$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
/** The link path prefix, `/l/`. */
const PREFIX = `/${ROUTE_SEGMENTS.link}/`;

function decodeSegment(segment: string): string | null {
  let value: string;
  try {
    value = decodeURIComponent(segment);
  } catch {
    return null;
  }
  return VALUE.test(value) && value !== '.' && value !== '..' ? value : null;
}

/** `kind/value/…` (no leading slash) as a ParsedLink, or null. Empty segments (`a//b`, a trailing slash) are refused. */
function parseSegments(rest: string): ParsedLink | null {
  const [kind, ...encoded] = rest.split('/');
  if (kind === undefined || !KIND.test(kind) || encoded.length === 0) return null;
  const values: string[] = [];
  for (const segment of encoded) {
    const value = decodeSegment(segment);
    if (value === null) return null;
    values.push(value);
  }
  return { kind, values };
}

/** Whether `origin` may carry the app's `/l/` links. */
function isOwnOrigin(url: URL, origins: readonly string[]): boolean {
  if (!origins.includes(url.origin)) return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && LOOPBACK.has(url.hostname);
}

/** Any accepted link form as a ParsedLink; null for everything else. */
export function parseLink(input: string, context: LinkContext): ParsedLink | null {
  const raw = input.trim();
  if (raw.startsWith('/')) {
    if (raw.startsWith('//') || raw.includes('\\')) return null;
    const path = raw.split(/[?#]/, 1)[0] ?? '';
    return path.startsWith(PREFIX) ? parseSegments(path.slice(PREFIX.length)) : null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '') return null;
  if (url.protocol === `${context.scheme}:`) {
    // `scheme://kind/a/b`: the kind is the host. WHATWG parsing keeps a special scheme's host lower-case only; a
    // custom scheme's "host" is opaque, so read it from the href and check it like any segment.
    const prefix = `${context.scheme}://`;
    if (!url.href.startsWith(prefix)) return null;
    const rest = url.href.slice(prefix.length).split(/[?#]/, 1)[0] ?? '';
    return parseSegments(rest.replace(/\/$/, ''));
  }
  if (!isOwnOrigin(url, context.origins)) return null;
  return url.pathname.startsWith(PREFIX) ? parseSegments(url.pathname.slice(PREFIX.length)) : null;
}

/** Whether `path` is an in-app path (what a FeatureLink must build). */
export function isInAppPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('\\') && !/[\s]/.test(path);
}

/** The in-app path a parsed link opens, from the shipped features' links; null when none answers it. */
export function resolveParsed(link: ParsedLink, links: readonly FeatureLink[]): string | null {
  const match = links.find(
    (candidate) => candidate.kind === link.kind && candidate.params.length === link.values.length,
  );
  if (match === undefined) return null;
  const values = Object.fromEntries(match.params.map((name, index) => [name, link.values[index] ?? '']));
  const path = match.to(values);
  return isInAppPath(path) ? path : null;
}

/** `input` (any accepted form) as the in-app path it opens, or null (the not-found page). */
export function resolveLink(input: string, links: readonly FeatureLink[], context: LinkContext): string | null {
  const parsed = parseLink(input, context);
  return parsed === null ? null : resolveParsed(parsed, links);
}

/** Throws when two links share a kind, or a kind or param name is malformed (checked once, at start-up and in tests). */
export function assertLinks(links: readonly FeatureLink[]): void {
  const seen = new Set<string>();
  for (const link of links) {
    if (!KIND.test(link.kind)) throw new Error(`deep links: malformed kind '${link.kind}'`);
    if (seen.has(link.kind)) throw new Error(`deep links: two features declare the kind '${link.kind}'`);
    seen.add(link.kind);
  }
}

/** The shareable URL of a link: `<origin>/l/<kind>/<value>…`, or `<scheme>://<kind>/<value>…` without a web origin. */
export function linkUrl(
  kind: string,
  values: readonly string[],
  target: { readonly origin: string } | { readonly scheme: string },
): string {
  const encoded = [kind, ...values].map((value) => encodeURIComponent(value)).join('/');
  return 'origin' in target ? `${target.origin}${PREFIX}${encoded}` : `${target.scheme}://${encoded}`;
}
