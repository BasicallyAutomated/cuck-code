# Customise and deploy the landing and docs site

`site/` is a static website for the app: a landing page (hero, features, screenshots, pricing, questions, downloads)
and a docs site (user guides, the API reference, the command-line tools, search). It is its own pnpm workspace
package (`@cuckcode/site`), built into plain HTML, CSS and a little JavaScript in `site/dist`, which any static host
serves. It needs no server of its own.

It is built from the app's own sources, so it follows them:

| Source                                         | What the site takes from it                                                                               |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `brand/brand.config.ts` (or `BRAND_FILE`)      | Name, description, copyright, colours, type, spacing, logo, icon, breakpoints                             |
| `config/features.ts`, `config/capabilities.ts` | Which features the landing page advertises: a removed tab or a switched-off capability disappears from it |
| `docs/openapi.json`                            | The API reference (one page per tag)                                                                      |
| `src/mocks/billing.mock.ts`                    | The default pricing (the billing catalog's `Plan` shape), while `billing.enabled` is on                   |
| `tests/e2e/gallery/gallery.spec.ts-snapshots`  | The default screenshots (the gallery's committed baselines, light and dark)                               |

The site's own files:

| File                       | What it holds                                                                                 |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| `site/site.config.ts`      | THE site config: URL, feature cards, screenshots, pricing, downloads, legal links, docs pages |
| `site/copy/en.ts`          | Every word on the site, under the app's voice rules                                           |
| `site/content/guides/*.md` | The user guides (`{appName}` is filled in)                                                    |
| `site/src/components/`     | The site's component set (header, hero, cards, pricing, FAQ, docs navigation, …)              |
| `site/src/styles/`         | Its styles: brand tokens only                                                                 |
| `site/budgets.ts`          | Size budgets, checked at the end of every build                                               |

## Commands

```sh
pnpm site:dev       # http://localhost:4620, re-rendered on every request (edit, reload)
pnpm site:build     # → site/dist, then the size budgets
pnpm site:preview   # serve site/dist like a static host (port 4621): headers, 404 page, /docs/x → /docs/x/
pnpm check:links    # every internal link, #anchor and asset in site/dist resolves; one h1 per page
pnpm site:smoke     # build, preview, then Playwright (desktop + phone): axe in light and dark, theme, search, 404
```

## Customise it

1. **Rebrand first** ([rebrand](rebrand.md)). The site has no colours, fonts or names of its own: rebuild it after
   `pnpm brand:sync` and it carries the new brand, logo and icon. The OpenGraph image is drawn from the brand too.
2. **Set the URL:** `siteUrl` in `site/site.config.ts` (default: the brand's `app.homepage`). Canonical links, the
   sitemap, `robots.txt` and OpenGraph use it. Set `indexable: false` for a staging copy.
3. **Feature cards:** each entry names its copy, an icon (a lucide file name, the app's base icon set), the tab it
   advertises (`feature`) and, optionally, the capability it needs (`when`). Add a card for a new tab; you never
   remove one by hand for a removed tab, the build drops it.
4. **Words:** edit `site/copy/en.ts`. Follow [02 Voice and copy](../design-bible/02-voice-and-copy.md): sentence
   case, `’`, `…`, no exclamation marks, the name only as `{appName}`. `site/tests/copy.test.ts` checks the
   mechanical rules.
5. **Screenshots:** list PNG files (light and, optionally, dark). A missing file shows a placeholder. The defaults
   are the gallery baselines; for marketing shots, commit your own and keep each under the image budget.
6. **Pricing:** `pricing` is `{ kind: 'plans', plans }` (the contract's `Plan` shape: point it at your real
   catalog) or `{ kind: 'off' }`.
7. **Downloads and legal links:** URLs, `{version}` and `{name}` filled in; `null` hides a button or a link. The
   legal links default to the app's `/legal/*` pages.
8. **Docs:** `docs.files` lists the markdown pages (a guide in `site/content/guides/`, or any file of the repo, like
   `docs/recipes/verify-your-backend.md` for the CLI page) with their slug and group. Links between listed files
   become site links; links to other repo files go to `repoUrl` (or render as text when it is null). `docs.openapi`
   names the OpenAPI file; `docs.hiddenTags` leaves tags out.
9. **Components and styles:** add a component in `site/src/components/` (a function returning `html`), its styles in
   `site/src/styles/` with tokens only (`var(--color-surface)`, `var(--space-4)`, …; `@media (--medium)` is the
   brand's medium breakpoint).

## Why it is built this way

- **Plain Vite, multi-page, no framework.** The pages are rendered at build time by plain TypeScript functions with
  an auto-escaping `html` tagged template (`site/src/html.ts`), then Vite bundles the one site module, its CSS and
  hashes the assets. No static-site generator, no React server rendering, no new dependency: every package it uses
  (Vite, unified/remark, lowlight, lucide) is already the app's, all MIT or ISC. It is the lightest option that is
  still correct: escaping by default, content-hashed assets, the same token pipeline as the app.
- **Its own small component set, not the app's React library.** The app's components (`packages/ui/src`) are interactive
  React components on Base UI, typed for the app's copy catalog (`CopyText`), styled by CSS modules and meant to be
  hydrated. A marketing page needs static HTML that reads fully without JavaScript, so rendering them statically
  would ship either dead controls or a hydration bundle. The site shares what makes the two look alike instead: the
  brand file, the generated tokens (`tools/vite-plugin-brand/tokens.ts`, the same function as the app), the icon
  set, the syntax colours (`src/workers/markdown/highlight.ts`) and the voice rules.
- **Minimal JavaScript.** Content needs none. One module (~2 kB) shows the theme toggle and runs the docs search;
  a classic pre-paint script applies the saved theme. Without JavaScript the page follows the system theme and the
  search page lists every page.
- **Search without a library.** A static index (`/search-index.json`, built with the site) and a small scorer
  (`site/src/search.ts`): every word must start a word of the page; titles and headings rank first.
- **OpenGraph image:** an SVG drawn from the brand, rasterized to `/og.png` at build time by Playwright's Chromium
  (Apache-2.0, already the repo's test browser). Without a Chromium (or with `SITE_OG_PNG=0`) the build keeps
  `/og.svg` and says so; most social sites need the PNG.
- **Reduced motion:** the site uses the brand's duration tokens, which the token layer zeroes when the user asks
  for less motion, and the theme script sets `data-reduced-motion` on the root for anything that needs to know.

## Deploy it

1. `pnpm site:build`, then publish `site/dist` to any static host (Netlify, Cloudflare Pages, GitHub Pages, S3 +
   CloudFront, nginx).
2. **Headers.** The build writes `site/dist/_headers` (Netlify and Cloudflare Pages read it): a strict CSP (only
   same-origin scripts, styles, fonts and images; the search form submits to the site), nosniff, a referrer policy,
   COOP and a Permissions-Policy. Hosts without `_headers` need the same values in their own config; they are
   `site/src/outputs.ts` › `siteSecurityHeaders`.
3. **Caching** is the app's rule ([deploy-web › Caching](../deploy-web.md#3-caching)): hashed `/assets/*` for a year,
   `immutable`; everything else revalidated (`no-cache`): the pages, `search-index.json`, `og.png`, `sitemap.xml`.
4. **Pretty URLs and 404.** Pages are `<path>/index.html`; serve directories with their index, redirect `/docs/x` to
   `/docs/x/`, and answer unknown paths with `/404.html` and a 404 status (Netlify, Cloudflare Pages and GitHub
   Pages do this by default). Do not add an SPA fallback: the site is not a single-page app.
5. **Its own origin.** Serve the site on its own host (`www.`) and the web app on another (`app.`): their CSPs
   differ, and the app's offline shell (when on) must never control the site's pages.

## Tests to add

- A new component or page: a case in `site/tests/render.test.ts` (it renders, escapes, one h1).
- A new config option: a case showing the site follows it (on and off).
- New copy: nothing; `site/tests/copy.test.ts` covers every string.
- `pnpm site:build`, `pnpm check:links` and `pnpm site:smoke` pass.

**Done when:** `pnpm verify` is green, and `pnpm site:build`, `pnpm check:links` and `pnpm site:smoke` pass.
