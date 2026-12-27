/**
 * What a preview or a published page may send and receive through the hub. Both are someone's code answering on the
 * HUB'S OWN ADDRESS, so every response is made safe here, whatever the project's server or bundle says:
 *
 *  - `Content-Security-Policy: sandbox …` without `allow-same-origin`: the document runs at an opaque origin (A0.6),
 *    so it cannot read the hub's cookies, storage or DOM, or call the API as the viewer.
 *  - No cookie ever comes back from the project (`Set-Cookie` dropped, on 101 handshakes too): a sandboxed page's
 *    response would otherwise still set cookies on the hub's origin.
 *  - Its own assets get `Access-Control-Allow-Origin: *` (never with credentials), so module, WebAssembly and
 *    `fetch` loads from the opaque origin work; the API's CORS (server/core/http/cors.ts) never names `null`.
 *  - No referrer leaves (a capability path must not leak into another site's logs).
 *  - An answer that names no caching of its own (a plain static server's `Last-Modified` alone) is revalidated
 *    (`no-cache`), so the browser never shows a page from before an edit by heuristic freshness (2026-12-07, a
 *    stale game after idling). A page's own service worker cannot take control here: the document runs at an opaque
 *    origin, where registering one is refused, and `Service-Worker-Allowed` is dropped. `Clear-Site-Data` is dropped
 *    too and never sent: it would act on the hub's own origin (the person's sign-in, the app's caches).
 *
 * Requests going IN never carry the viewer's credentials: `Cookie`, `Authorization` and proxy headers are dropped.
 */
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';

/** The sandbox tokens (A0.6's measured set): scripts, pointer lock, popups (they inherit the sandbox), forms. */
export const SANDBOX_CSP = 'sandbox allow-scripts allow-pointer-lock allow-popups allow-forms';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/** Request headers never forwarded into a sandbox. */
const DROP_IN = new Set(['cookie', 'authorization', 'forwarded', 'x-real-ip', 'host']);

/** Response headers never passed back to the viewer. */
const DROP_OUT = new Set([
  'set-cookie',
  'set-cookie2',
  'clear-site-data',
  'service-worker-allowed',
  'strict-transport-security',
  'alt-svc',
  'public-key-pins',
]);

/** The headers every sandboxed response carries (after the project's own, which they override). */
export function safetyHeaders(options: { readonly isolated?: boolean } = {}): Record<string, string> {
  return {
    'content-security-policy': SANDBOX_CSP,
    'access-control-allow-origin': '*',
    'cross-origin-resource-policy': 'cross-origin',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    ...(options.isolated === true
      ? { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' }
      : {}),
  };
}

/** The viewer's request headers as the sandboxed server sees them (`host` set to its own loopback port). */
export function inboundHeaders(headers: IncomingHttpHeaders, port: number): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    // `x-cuck-*` are this process's own marks (the forwarder's, the hub link's): never handed to project code.
    if (
      value === undefined ||
      HOP_BY_HOP.has(lower) ||
      DROP_IN.has(lower) ||
      lower.startsWith('x-forwarded-') ||
      lower.startsWith('x-cuck-')
    )
      continue;
    out[lower] = value;
  }
  out.host = `localhost:${String(port)}`;
  return out;
}

/** The project's response headers, filtered, with the safety headers on top. */
export function outboundHeaders(
  headers: IncomingHttpHeaders | Readonly<Record<string, string | readonly string[] | number | undefined>>,
  options: { readonly isolated?: boolean } = {},
): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (value === undefined || HOP_BY_HOP.has(lower) || DROP_OUT.has(lower) || lower.startsWith('access-control-')) {
      continue;
    }
    out[lower] = typeof value === 'number' ? String(value) : (value as string | string[]);
  }
  if (out['cache-control'] === undefined && out.expires === undefined) out['cache-control'] = 'no-cache';
  return { ...out, ...safetyHeaders(options) };
}

/** A raw HTTP head (request line or status line, then headers) as text, for the WebSocket splice. */
export function serializeHead(firstLine: string, headers: OutgoingHttpHeaders): string {
  const lines = [firstLine];
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    for (const one of Array.isArray(value) ? value : [value]) {
      const text = String(one);
      // Never let a header value end the head early (CR/LF injection).
      if (/[\r\n]/.test(text) || /[\r\n:]/.test(name)) continue;
      lines.push(`${name}: ${text}`);
    }
  }
  return `${lines.join('\r\n')}\r\n\r\n`;
}

/** Parses a raw response head (`HTTP/1.1 101 …` and its headers) into its status line and headers. */
export function parseHead(head: string): { readonly statusLine: string; readonly headers: Record<string, string[]> } {
  const [statusLine = '', ...rest] = head.split('\r\n');
  const headers: Record<string, string[]> = {};
  for (const line of rest) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    (headers[name] ??= []).push(line.slice(colon + 1).trim());
  }
  return { statusLine, headers };
}

/** The viewer's WebSocket handshake as the sandboxed server sees it: as `inboundHeaders`, plus the upgrade itself. */
export function inboundUpgradeHeaders(headers: IncomingHttpHeaders, port: number): OutgoingHttpHeaders {
  return { ...inboundHeaders(headers, port), connection: 'Upgrade', upgrade: headers.upgrade ?? 'websocket' };
}

/**
 * A redirect the project's server sent, kept under the capability path: `/x` (its own root) becomes `<base>x`, a
 * relative or absolute URL elsewhere is left alone (the page is sandboxed wherever it goes).
 */
export function rewriteLocation(location: string, base: string): string {
  if (!location.startsWith('/') || location.startsWith('//')) return location;
  return `${base.replace(/\/$/, '')}${location}`;
}
