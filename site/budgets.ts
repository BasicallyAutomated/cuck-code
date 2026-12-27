/**
 * The static site's size budgets, checked at the end of `pnpm site:build` (site/scripts/check-budgets.ts). Like the
 * app's (config/budgets.ts): measured + about 10 %, rounded up; raising one is a reviewed decision with a reason in
 * the commit. kB = 1000 bytes. Measured 2026-10-17 with the default brand and config.
 */
export interface SiteBudget {
  /** What it covers, in the build's own words. */
  readonly label: string;
  /** Files it measures (relative to site/dist, posix). */
  readonly match: RegExp;
  /** `gzip`: the bytes a browser downloads for text; `raw` for already-compressed files (images, fonts). */
  readonly measure: 'gzip' | 'raw';
  /** `total` of all matching files, or the `largest` single one. */
  readonly over: 'total' | 'largest';
  readonly kB: number;
}

export const SITE_BUDGETS: readonly SiteBudget[] = [
  // The site module (theme toggle + search; measured 1.4 kB) and the pre-paint theme script (0.5 kB). Content needs
  // neither: every page reads fully without JavaScript.
  { label: 'scripts', match: /\.js$/, measure: 'gzip', over: 'total', kB: 2.5 },
  // Tokens (the brand's, generated), the base, layout, component and docs styles; one file (measured 6.8 kB).
  { label: 'stylesheet', match: /\.css$/, measure: 'gzip', over: 'total', kB: 8 },
  // The heaviest page: the mail API reference, generated from the contract (measured 9.9 kB on 2026-11-17; it was
  // the agents reference at 5.9 kB until the contract grew).
  { label: 'largest page', match: /\.html$/, measure: 'gzip', over: 'largest', kB: 11 },
  // The docs search index, fetched by the search page only: measured 16.8 kB on 2026-11-17 before the quickstart,
  // install, releases, security and contributing pages joined the site, 25.3 kB with them (ledger AR.4).
  { label: 'search index', match: /^search-index\.json$/, measure: 'gzip', over: 'total', kB: 28 },
  // Screenshots (the gallery's committed baselines, light and dark, lazy: a visitor loads one scheme; measured
  // 951 kB for six), logos, the icon and the OpenGraph image (31 kB). A larger screenshot set raises this.
  { label: 'images', match: /\.(png|svg|webp|avif|jpe?g)$/, measure: 'raw', over: 'total', kB: 1050 },
  // One screenshot: the dark chat-kit gallery baseline, measured 278 kB on 2026-11-17 (226 kB on 2026-10-17, before
  // the chat kit's baselines were re-recorded). Crop or re-encode a bigger one before adding it.
  { label: 'largest image', match: /\.(png|webp|avif|jpe?g)$/, measure: 'raw', over: 'largest', kB: 310 },
  // The brand's font files (every subset Fontsource ships; a browser downloads only the subsets a page uses).
  // Measured 773 kB for the default brand's three families; a rebrand changes it.
  { label: 'fonts', match: /\.woff2?$/, measure: 'raw', over: 'total', kB: 850 },
];
