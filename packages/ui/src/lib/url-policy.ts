/**
 * What the kit lets a link do on its own: the URL schemes that may be opened outside the page and the `mailto:`
 * parameters kept. These mirror the app's `EXTERNAL_URL_SCHEMES` / `MAILTO_ALLOWED_PARAMS` (config/app.config.ts, shared
 * with Rust); tests/unit/lib/url-policy.test.ts fails when the two drift. A host with a different policy passes it
 * to the helpers that take one.
 */
export const EXTERNAL_URL_SCHEMES = ['https:', 'http:', 'mailto:'] as const;
export const MAILTO_ALLOWED_PARAMS = ['subject', 'body'] as const;
