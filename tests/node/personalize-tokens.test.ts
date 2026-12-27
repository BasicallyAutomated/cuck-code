/**
 * Personalisation tokens (tools/vite-plugin-brand/personalize.ts, config/personalize.ts): every user-selectable theme
 * passes the brand's own checks, every theme's derived high-contrast set meets the higher bar, and the generated
 * blocks answer each root attribute.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { brand as mainBrand } from '../../brand/brand.config.ts';
import { validateBrand } from '../../brand/brand.schema.ts';
import type { BrandConfig } from '../../brand/types.ts';
import { HIGH_CONTRAST_BAR, TEXT_SIZES } from '../../config/personalize.ts';
import { contrastRatio, mustParseColor } from '../../tools/vite-plugin-brand/color.ts';
import { contrastReport } from '../../tools/vite-plugin-brand/contrast.ts';
import { deriveHighContrast, themesModuleCode, type LoadedTheme } from '../../tools/vite-plugin-brand/personalize.ts';
import { generateTokensCss } from '../../tools/vite-plugin-brand/tokens.ts';
import { brand as reference } from '../fixtures/brands/reference.ts';
import { brand as rebrand } from '../fixtures/brands/rebrand.ts';

const VARIANTS = path.resolve(import.meta.dirname, '../../brand/variants');
/** The main brand as the general type, so the assertions hold for any brand file (optional fields may be absent). */
const brand: BrandConfig = mainBrand;

async function selectableThemes(): Promise<LoadedTheme[]> {
  const names = brand.personalization?.themes ?? [];
  const variants = await Promise.all(
    names.map(async (name) => {
      const module = (await import(pathToFileURL(path.join(VARIANTS, `${name}.ts`)).href)) as { brand: BrandConfig };
      return { id: name, brand: module.brand };
    }),
  );
  return [{ id: 'default', brand }, ...variants];
}

describe('user-selectable themes', () => {
  it('names only variants that exist, and each passes brand:check (schema, contrast, fonts)', async () => {
    const themes = await selectableThemes();
    expect(themes.length).toBe((brand.personalization?.themes?.length ?? 0) + 1);
    for (const theme of themes) {
      const result = validateBrand(theme.brand);
      expect(result.errors, theme.id).toEqual([]);
      expect(
        contrastReport(theme.brand).filter((row) => !row.pass),
        theme.id,
      ).toEqual([]);
    }
  });

  it.each([
    ['the reference fixture', reference],
    ['the rebrand fixture', rebrand],
  ])('derives a high-contrast set for %s that meets the higher bar', (_name, fixture) => {
    const result = deriveHighContrast(fixture);
    expect(result.misses).toEqual([]);
    expect(contrastReport(result.brand, HIGH_CONTRAST_BAR).every((row) => row.pass)).toBe(true);
  });

  it('derives a high-contrast set for every selectable theme that meets the higher bar and beats the theme', async () => {
    for (const theme of await selectableThemes()) {
      const { brand: hc, misses } = deriveHighContrast(theme.brand);
      expect(misses, theme.id).toEqual([]);
      for (const row of contrastReport(hc, HIGH_CONTRAST_BAR)) {
        expect(row.ratio, `${theme.id} ${row.scheme} ${row.fg} on ${row.bg}`).toBeGreaterThanOrEqual(row.min);
      }
      // Text really is stronger than the theme's own: body ink on the page, in both schemes.
      for (const scheme of ['light', 'dark'] as const) {
        const ratio = (b: BrandConfig) =>
          contrastRatio(mustParseColor(b.color.fgSubtle[scheme]), mustParseColor(b.color.bg[scheme]));
        expect(ratio(hc), `${theme.id} ${scheme}`).toBeGreaterThan(ratio(theme.brand));
        expect(ratio(hc)).toBeGreaterThanOrEqual(HIGH_CONTRAST_BAR.text);
      }
    }
  });
});

describe('generateTokensCss › personalisation blocks', () => {
  it('overrides only what a theme changes, previews every theme, and keeps colours out of forced colors', async () => {
    const themes = await selectableThemes();
    const css = generateTokensCss(brand, { themes, accessibility: true, readingFont: true });
    for (const theme of themes.slice(1)) {
      expect(css).toContain(`:root[data-brand-theme='${theme.id}'] {`);
    }
    for (const theme of themes) expect(css).toContain(`[data-theme-scope='${theme.id}'] {`);
    // A theme block never touches type or spacing (they stay the main brand's).
    const themeBlocks = [...css.matchAll(/:root\[data-brand-theme='[\w-]+'\] \{([^}]*)\}/g)].map((m) => m[1] ?? '');
    for (const body of themeBlocks) expect(body).not.toMatch(/--(font|space|line-height|layout)-/);
    // Colours sit inside `(forced-colors: none)`, and forced colors stay last.
    expect(css.indexOf('@media (forced-colors: active)')).toBeGreaterThan(
      css.lastIndexOf('@media (forced-colors: none)'),
    );
  });

  it('scales every type step for each text size, emphasises the focus ring and swaps in the reading font', () => {
    const css = generateTokensCss(brand, {
      themes: [{ id: 'default', brand }],
      accessibility: true,
      readingFont: true,
    });
    for (const step of TEXT_SIZES.filter((s) => s.scale !== 1)) {
      const start = css.indexOf(`:root[data-text-size='${step.id}'] {`);
      expect(start).toBeGreaterThan(0);
      const body = css.slice(start, css.indexOf('}', start));
      for (const [name, value] of Object.entries(brand.typography.scale)) {
        expect(body).toContain(`--font-size-${name}: calc(${value.size} * ${String(step.scale)});`);
        expect(body).toContain(`--line-height-${name}: calc(${value.lineHeight} * ${String(step.scale)});`);
      }
    }
    expect(css).toContain(":root[data-focus-emphasis='true'] {");
    expect(css).toContain(":root[data-high-contrast='true'] {");
    const reading = brand.personalization?.readingFont;
    if (reading !== undefined) expect(css).toContain(":root[data-font='reading'] {");
  });

  it('builds nothing personal without the options (the main brand only)', () => {
    const css = generateTokensCss(brand);
    for (const marker of ['data-brand-theme', 'data-theme-scope', 'data-text-size', "data-high-contrast='true'"])
      expect(css).not.toContain(marker);
  });
});

describe('virtual:brand-themes', () => {
  it('lists the themes with their page colours and lazy-loads the reading font only when offered', async () => {
    const themes = await selectableThemes();
    const code = themesModuleCode(themes, true);
    expect(code).toContain('export const THEMES = ');
    for (const theme of themes) expect(code).toContain(`"id":"${theme.id}"`);
    const reading = brand.personalization?.readingFont;
    if (reading?.source.kind === 'fontsource') expect(code).toContain(`import("${reading.source.package}/`);
    expect(themesModuleCode(themes, false)).toContain('export const loadReadingFont = null;');
  });
});
