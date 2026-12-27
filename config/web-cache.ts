/**
 * HTTP caching of the web build — the single source for every delivery path: the `vite preview` middleware
 * (vite.config.ts), dist/web/_headers and the nginx snippet (scripts/web-headers.ts, docs/deploy-web.md).
 *
 *  - Hashed build output (`/assets/*`: scripts, styles, fonts, images, workers, the theme-boot and route-preload
 *    scripts) never changes under its name: a year, `immutable`, so a repeat visit makes no request for it at all.
 *  - Everything else is served under a fixed name (index.html for every app URL, the web manifest, the service
 *    worker, `public/brand/*` icons): `no-cache`, so the browser revalidates it on every use and a deploy shows
 *    up on the next load, while an unchanged file still answers 304.
 *
 * Dependency-free: Node tooling and the build import it.
 */

/** Where the build writes hashed files (Vite's default `build.assetsDir`, under `base` '/'). */
export const HASHED_ASSET_PREFIX = '/assets/';

export const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';
export const CACHE_REVALIDATE = 'no-cache';

/**
 * The fixed-name paths `_headers` lists explicitly (static hosts match rules by request path, so app URLs served by
 * the SPA fallback keep the host's default, which on Netlify and Cloudflare Pages already revalidates).
 */
export const REVALIDATED_PATHS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/sw.js',
  '/brand/*',
  '/.well-known/*',
] as const;

/**
 * Fixed-name files whose type a host cannot tell from the name (no extension), with the type they must be served as:
 * the iOS universal links file (capability `reach.deepLinks`; tools/vite-plugin-brand/app-links.ts), which iOS
 * reads only as JSON and never through a redirect.
 */
export const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '/.well-known/apple-app-site-association': 'application/json',
};

/** The Cache-Control a response for `pathname` carries. */
export function webCacheControl(pathname: string): string {
  return pathname.startsWith(HASHED_ASSET_PREFIX) ? CACHE_IMMUTABLE : CACHE_REVALIDATE;
}
