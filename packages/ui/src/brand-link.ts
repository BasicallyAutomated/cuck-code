/**
 * `#brand` inside this package (package.json `imports`). A package's `imports` may only point inside the package,
 * so this one line links the app's brand file; Vite's `#brand` alias still wins at build time, which is what lets
 * BRAND_FILE swap the brand. A move-time seam: A1.11 takes the kit off the app's brand (tokens only), and this file
 * goes with it.
 */
// eslint-disable-next-line local/no-path-imports -- this IS the `#brand` target for the package; Vite's alias still wins
export * from '../../../brand/brand.config.ts';
