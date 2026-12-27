/**
 * The brand under test reaches the rendered app. Regular runs check the default brand; `pnpm check:rebrand`
 * builds with a fixture brand (BRAND_FILE=tests/fixtures/brands/rebrand.ts, lane '<lane>-rebrand') and runs
 * this spec, boot.spec.ts (title, lang) and the gallery (axe, data-ui, forced colors; its screenshot
 * baselines are the default brand's, so the config ignores them) against it:
 *  - the web manifest and the theme-color metas carry the brand's identity and background;
 *  - the theme tokens resolve to the brand's colors in light and dark, and the UI font is the brand's;
 *  - the linked icon is the one generated (or overridden) for this brand, and a rebrand links no PNG
 *    rasterized from another brand's icon;
 *  - under a rebrand, nothing the build emitted contains a literal of the default brand (brand-audit's
 *    needles, minus those the two brands share).
 * Expected values come from the brand file through the same generators the build uses — never retyped.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { brandNeedles } from '../../../scripts/brand-audit.ts';
import { isNoticesText, readNotices } from '../../../scripts/lib/notices.ts';
import { iconSvg, type ReadAsset } from '../../../tools/vite-plugin-brand/assets.ts';
import { DEFAULT_BRAND_FILE, brand, brandFile, defaultBrand, isRebrand } from '../brand.ts';
import { expect, test } from '../fixtures.ts';
import { resolveE2eServer } from '../server.ts';

const readAssetOf =
  (file: string): ReadAsset =>
  (relative) =>
    readFileSync(path.join(path.dirname(file), 'assets', relative), 'utf8');

/** Emitted files whose text the default brand must stay out of (binary formats carry no literals). */
const TEXT_FILE = /\.(?:html|js|mjs|css|svg|json|webmanifest|map|txt|xml)$/;

function emittedTextFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && TEXT_FILE.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/**
 * A chunk built only from installed packages (every source its map names is under node_modules): third-party code,
 * which cannot name this brand, and whose own literals may equal one of its colours by chance (CodeMirror's light
 * gutter colour equals the default brand's dark ink since brand B).
 */
function isVendorChunk(file: string): boolean {
  const mapFile = file.endsWith('.map') ? file : `${file}.map`;
  if (!existsSync(mapFile)) return false;
  const { sources } = JSON.parse(readFileSync(mapFile, 'utf8')) as { readonly sources?: readonly string[] };
  return sources !== undefined && sources.length > 0 && sources.every((source) => source.includes('/node_modules/'));
}

/** In-page: what `color` resolves to (computed), for a CSS color value or a `var(--token)`. */
function resolveColors(values: readonly string[]): string[] {
  const probe = document.createElement('div');
  document.body.append(probe);
  const out = values.map((value) => {
    probe.style.color = '';
    probe.style.color = value;
    return getComputedStyle(probe).color;
  });
  probe.remove();
  return out;
}

async function linkedIcons(page: Page): Promise<{ readonly href: string; readonly type: string }[]> {
  return page
    .locator('link[rel~="icon"], link[rel="apple-touch-icon"]')
    .evaluateAll((links) =>
      links.map((link) => ({ href: link.getAttribute('href') ?? '', type: link.getAttribute('type') ?? '' })),
    );
}

test.describe('brand in the rendered app', { tag: '@skip-variants' }, () => {
  test('manifest and theme-color metas carry the brand', async ({ page, scenario }) => {
    await scenario.goto('root');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).not.toBeNull();
    const response = await page.request.get(new URL(href ?? '', page.url()).href);
    expect(response.ok()).toBe(true);
    const manifest = (await response.json()) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      name: brand.app.name,
      short_name: brand.app.name,
      description: brand.app.description.short,
      lang: brand.app.locale,
    });
    const metas = await page
      .locator('meta[name="theme-color"]')
      .evaluateAll((elements) => elements.map((meta) => meta.getAttribute('content') ?? ''));
    expect(metas).toHaveLength(2);
    // theme-boot rewrites the metas for the resolved theme; whichever it chose, they are the brand's bg.
    const [light, dark, ...served] = await page.evaluate(resolveColors, [
      brand.color.bg.light,
      brand.color.bg.dark,
      ...metas,
      String(manifest['theme_color']),
      String(manifest['background_color']),
    ]);
    for (const value of served) expect([light, dark]).toContain(value);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`theme tokens and the UI font are the brand's (${scheme})`, async ({ page, scenario }) => {
      await scenario.goto('root');
      // After the navigation: Firefox loses an emulated scheme across the app's COOP boundary.
      await page.emulateMedia({ colorScheme: scheme });
      const roles = ['accent', 'bg', 'fg', 'border', 'danger'] as const;
      const expected = roles.map((role) => brand.color[role][scheme]);
      const tokens = roles.map((role) => `var(--color-${role})`);
      const [ownValues, tokenValues] = await Promise.all([
        page.evaluate(resolveColors, expected),
        page.evaluate(resolveColors, tokens),
      ]);
      expect(tokenValues).toEqual(ownValues);
      const family = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
      expect(family.toLowerCase()).toContain(brand.typography.fonts.sans.family.toLowerCase());
    });
  }

  test("the linked icon is this brand's", async ({ page, scenario }) => {
    await scenario.goto('root');
    const icons = await linkedIcons(page);
    const svg = icons.find((icon) => icon.type === 'image/svg+xml');
    expect(svg, 'an SVG icon link').toBeDefined();
    const served = await (await page.request.get(new URL(svg?.href ?? '', page.url()).href)).text();
    expect(served).toBe(iconSvg(brand, readAssetOf(brandFile)));
    if (isRebrand) {
      expect(served).not.toBe(iconSvg(defaultBrand, readAssetOf(DEFAULT_BRAND_FILE)));
      // The committed PNGs are rasterized from the default icon (brand:sync): a rebrand must not link them.
      expect(icons.filter((icon) => icon.type === 'image/png')).toEqual([]);
    }
  });

  test('no emitted file contains a literal of the default brand', () => {
    test.skip(!isRebrand, 'Only a rebrand build can leak the default brand (BRAND_FILE; pnpm check:rebrand)');
    const shared = new Set(brandNeedles(brand).map((needle) => needle.pattern.source + needle.pattern.flags));
    const needles = brandNeedles(defaultBrand).filter(
      (needle) => !shared.has(needle.pattern.source + needle.pattern.flags),
    );
    expect(needles.length).toBeGreaterThan(0);
    const { repoRoot, outDir } = resolveE2eServer();
    const files = emittedTextFiles(path.join(repoRoot, outDir));
    expect(files.length).toBeGreaterThan(0);
    const leaks: string[] = [];
    // The third-party notices list package.json's dependencies, the default brand's font packages included, until a
    // rebrand removes them and runs `pnpm licenses:gen` (docs/rebranding.md): third-party text, not a brand leak.
    const notices = readNotices(repoRoot);
    for (const file of files) {
      if (isVendorChunk(file)) continue;
      const text = readFileSync(file, 'utf8');
      for (const needle of needles) {
        const match = new RegExp(needle.pattern).exec(text);
        if (match && !isNoticesText(text, notices, needle.pattern))
          leaks.push(`${path.relative(repoRoot, file)}: ${needle.label} "${match[0]}"`);
      }
    }
    expect(leaks).toEqual([]);
  });
});
