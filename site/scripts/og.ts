/**
 * The OpenGraph PNG: the brand's OG SVG (src/outputs.ts) rasterized by Playwright's Chromium (Apache-2.0, already
 * the repo's test browser) at 1200×630. Social sites do not read SVG, so the PNG is what pages name when it
 * exists. Without a Chromium (a host that never ran `pnpm exec playwright install chromium`), or with
 * SITE_OG_PNG=0, the build keeps the SVG and says so: pages then name /og.svg.
 */
import { OG_SIZE } from '../src/outputs.ts';

export async function renderOgPng(svg: string, env: NodeJS.ProcessEnv = process.env): Promise<Uint8Array | null> {
  if (env['SITE_OG_PNG'] === '0') {
    console.warn('[site] OpenGraph image: SITE_OG_PNG=0, kept the SVG (pages name /og.svg)');
    return null;
  }
  try {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { ...OG_SIZE }, deviceScaleFactor: 1 });
      await page.setContent(`<!doctype html><body style="margin:0">${svg}</body>`);
      const image = await page.locator('svg').first().screenshot({ type: 'png' });
      return new Uint8Array(image);
    } finally {
      await browser.close();
    }
  } catch (error) {
    console.warn(
      `[site] OpenGraph image: kept the SVG, no PNG (${error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error)})`,
    );
    return null;
  }
}
