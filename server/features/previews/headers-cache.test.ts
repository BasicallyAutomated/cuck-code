/**
 * A stale preview after idling (backlog preview-broken-user-report, stale-service-worker-cache, 2026-12-07): the live
 * preview's dev server is the project's own, and a plain static server (`python -m http.server`, `npx serve`) answers
 * with `Last-Modified` and no `Cache-Control`, which a browser may keep as fresh by heuristic and show again after
 * an edit. The proxy now asks for a revalidation (`no-cache`) when the project's server named no caching of its own.
 * A page's own service worker cannot take control under a preview path at all: the document runs at an opaque origin
 * (the sandbox CSP has no `allow-same-origin`), where registering one is refused, and `Service-Worker-Allowed` never
 * reaches the viewer, so no worker's scope can be widened past its path.
 */
import { describe, expect, it } from 'vitest';
import { outboundHeaders, SANDBOX_CSP } from './headers.ts';

describe('what a live preview answer says about caching', () => {
  it('asks the browser to revalidate an answer that named no caching (no heuristic freshness)', () => {
    const headers = outboundHeaders({
      'content-type': 'text/html',
      'last-modified': 'Mon, 07 Dec 2026 10:00:00 GMT',
    });
    expect(headers['cache-control']).toBe('no-cache');
  });

  it('keeps the project’s own caching (a dev server’s immutable deps, its own no-store), and an Expires', () => {
    expect(outboundHeaders({ 'cache-control': 'max-age=31536000,immutable' })['cache-control']).toBe(
      'max-age=31536000,immutable',
    );
    expect(outboundHeaders({ 'Cache-Control': 'no-store' })['cache-control']).toBe('no-store');
    const expires = outboundHeaders({ expires: 'Tue, 08 Dec 2026 10:00:00 GMT' });
    expect(expires['cache-control']).toBeUndefined();
  });

  it('never lets a page’s service worker widen its scope, and runs the page where none can register', () => {
    const headers = outboundHeaders({ 'service-worker-allowed': '/', 'clear-site-data': '"*"' });
    expect(headers['service-worker-allowed']).toBeUndefined();
    // Clear-Site-Data would act on the hub's own origin (the person's sign-in and the app's caches): never passed on.
    expect(headers['clear-site-data']).toBeUndefined();
    expect(SANDBOX_CSP).not.toContain('allow-same-origin');
  });
});
