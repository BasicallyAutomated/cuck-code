/**
 * The site's Vite config: a plain multi-page static build (no SSR server, no framework). `pnpm site:dev`,
 * `pnpm site:build` (→ site/dist), `pnpm site:preview`. Recipe: docs/recipes/customise-and-deploy-the-site.md.
 */
import path from 'node:path';
import { browserslistToTargets } from 'lightningcss';
import browserslist from 'browserslist';
import { defineConfig } from 'vite';
import { BROWSERSLIST } from '../config/targets.ts';
import { renderSite } from './src/render.ts';
import { sitePlugin, SITE_DIR } from './scripts/plugin.ts';

/** Ports of their own, so the site runs beside the app's dev server and e2e previews. */
export const SITE_DEV_PORT = 4620;
export const SITE_PREVIEW_PORT = Number(process.env['SITE_PORT'] ?? 4621);

export default defineConfig({
  base: '/',
  appType: 'mpa',
  publicDir: false,
  plugins: [sitePlugin({ renderSite })],
  css: {
    transformer: 'lightningcss',
    lightningcss: { targets: browserslistToTargets(browserslist(BROWSERSLIST)) },
  },
  build: {
    outDir: path.join(SITE_DIR, 'dist'),
    emptyOutDir: true,
    cssMinify: 'lightningcss',
    modulePreload: false,
  },
  server: { host: '0.0.0.0', port: SITE_DEV_PORT, strictPort: false, fs: { allow: [path.resolve(SITE_DIR, '..')] } },
  preview: { host: '0.0.0.0', port: SITE_PREVIEW_PORT, strictPort: true },
});
