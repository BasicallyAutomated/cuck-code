/**
 * The documents a code app runs in. Both are ./frame-document.html (its strict CSP, then the bridge runtime, then
 * the content), as text:
 *  - `appFrameDocument(html)`: the app's whole document, for the mock / dev mode (`srcdoc` of a sandboxed frame);
 *  - `appRuntimePage()`: the runtime page a user-content origin (APPS_ORIGIN, config/app.config.ts) serves at
 *    APPS_RUNTIME_PATH, empty: the host sends the app's HTML into it after it reports `ready`.
 *
 * Serve the runtime page with these headers (docs/recipes/connect-app-hosting.md):
 *   Content-Security-Policy: the same directives as its meta tag, plus `frame-ancestors <the app's origin>` (so no
 *     other site can frame it and talk to it);
 *   X-Content-Type-Options: nosniff; Referrer-Policy: no-referrer; Cache-Control: no-cache;
 *   no cookies, no auth, nothing else on that origin.
 */
import template from './frame-document.html?raw';

const fill = (content: string): string => template.replace('%APP%', () => content);

/** A code app's whole document (the app's HTML after the CSP and the runtime). */
export function appFrameDocument(html: string): string {
  return fill(html);
}

/** The user-content origin's runtime page: the CSP and the runtime, waiting for the app's HTML. */
export function appRuntimePage(): string {
  return fill('');
}
