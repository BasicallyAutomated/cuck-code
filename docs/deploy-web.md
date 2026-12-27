# Deploying the web build

`pnpm build:web` produces a static single-page app in `dist/web/`. It needs three things from the host:
an SPA fallback, the security headers and the caching rules.

## 1. SPA fallback

The app uses browser history routing (`/chat/<id>`, `/lab?view=test`, …). Unknown paths must serve
`index.html`, but missing **assets** must stay real 404s, so a stale or misnamed chunk fails loudly
instead of returning HTML as JavaScript.

```nginx
location /assets/ {
    try_files $uri =404;
}
location / {
    try_files $uri /index.html;
}
```

For nginx, use the generated blocks of section 2 instead: they are these two, with the headers. Netlify /
Cloudflare Pages: add a `_redirects` file with `/* /index.html 200`.

## 2. Security headers (CSP and friends)

The policy lives in one place, `config/csp.ts`. It is delivered as **HTTP response headers only**:
a `<meta>` CSP would not cover the app's Web Workers and cannot express `frame-ancestors`. Apply the
headers to every path, including `/assets/*.js` (the workers' own responses carry their policy).

- **Netlify / Cloudflare Pages:** `pnpm build:web` already writes `dist/web/_headers` (security and caching).
- **nginx:** generate both `location` blocks (SPA fallback, caching and every security header) from the same
  sources and paste them into the server block:

  ```sh
  node scripts/web-headers.ts --nginx
  ```

  Each block repeats the security headers on purpose: nginx inherits `add_header` from the `server` level only
  into a `location` that has no `add_header` of its own, and both set `Cache-Control`.

- **Anything else:** `node scripts/web-headers.ts --headers` prints the `_headers` rules (path, then name/value
  pairs).

When `config/app.config.ts` gains a real API origin (`API_ORIGINS`), the CSP `connect-src` follows
automatically. Rebuild and redeploy the headers together with the app.

## 3. Caching

One source, `config/web-cache.ts`, which `vite preview`, `_headers` and the nginx blocks all follow:

| Path                                                                                       | `Cache-Control`                       | Why                                                                                                                                            |
| ------------------------------------------------------------------------------------------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `/assets/*` (scripts, styles, fonts, images, workers, theme-boot, route-preload)           | `public, max-age=31536000, immutable` | Every name carries a content hash: a new build writes new names, so a cached copy stays right forever and a repeat visit asks for none of them |
| everything else: `index.html` (every app URL), `manifest.webmanifest`, `sw.js`, `/brand/*` | `no-cache`                            | Fixed names: revalidated on each use, so a deploy shows on the next load (an unchanged file answers 304)                                       |

A static host matches `_headers` rules by the REQUEST path, so an app URL served by the SPA fallback (`/chat`) gets
the host's default: on Netlify and Cloudflare Pages that is already `max-age=0, must-revalidate` (the same effect as
`no-cache`). The catch-all `/*` rule sets no `Cache-Control` of its own: both hosts join the values of a header that
several matching rules set. Behind a CDN, keep these headers end to end (do not let it override `no-cache` on
`index.html`, or a deploy waits for its TTL). The optional offline shell (`CAPABILITIES.offline.shellCache`,
[recipe](recipes/enable-the-offline-shell.md)) depends on it: its `sw.js` must be revalidated like `index.html`.

## 4. What is not in `dist/web`

Production builds contain no source maps, no Vite manifest and no development surfaces (component
gallery, `?mock=` scenario switch, dev probes). The hidden maps and the manifest are written to
`dist/web-meta/` for debugging. `pnpm check:threads` verifies all of this on every `pnpm check:host` run.

## 5. The landing and docs site

The marketing and docs site (`site/`) is a separate static build with its own, stricter headers and the same caching
rule: [customise-and-deploy-the-site](recipes/customise-and-deploy-the-site.md#deploy-it). Serve it on its own host,
apart from the app.
