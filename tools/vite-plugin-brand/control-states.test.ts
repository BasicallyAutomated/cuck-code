/**
 * The disabled and off looks the kit paints, in token values: what the stylesheets read (pressable.module.css,
 * Switch.module.css), resolved with the brand's own colours in each scheme, for the main brand and the themes a
 * person may pick (dusk, high contrast).
 *  - A disabled filled or outlined control (button, checkbox box, switch track) sits on a fill NEARER the ink than an
 *    enabled one, in both schemes, so its label loses contrast instead of gaining it; that label (subtle ink) keeps
 *    the app's 4.5:1 (UI-SPEC: tertiary ink is the disabled ink), well under an enabled label's (but in high contrast).
 *  - An off switch shows its track and knob: the track's edge and the solid knob (borderStrong) are >= 3:1 against
 *    the surfaces a switch sits on and against the track (resting and hovered).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { brand as main } from '../../brand/brand.config.ts';
import { brand as dusk } from '../../brand/variants/dusk.ts';
import { brand as highContrast } from '../../brand/variants/high-contrast.ts';
import type { BrandConfig, SchemeColor } from '../../brand/types.ts';
import { contrastRatio, mustParseColor, type Rgba } from './color.ts';
import { derivedShade } from './shades.ts';

type Scheme = keyof SchemeColor;
const SCHEMES: readonly Scheme[] = ['light', 'dark'];
/** Each brand, and whether its disabled label is quieted (high contrast keeps every text at 7:1, disabled too). */
const BRANDS: readonly (readonly [string, BrandConfig, boolean])[] = [
  ['main', main, true],
  ['dusk', dusk, true],
  ['high contrast', highContrast, false],
];

/** A selector list's selectors: split on its top-level commas (not those inside :is() or :not()), spaces collapsed. */
function selectorsOf(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of list) {
    if (char === ',' && depth === 0) {
      out.push(current);
      current = '';
      continue;
    }
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    current += char;
  }
  out.push(current);
  return out.map((selector) => selector.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim());
}

/** The `background-color` of the rule whose selector list holds `selector` (comments stripped). */
function backgroundOf(file: string, selector: string): string {
  const css = readFileSync(path.resolve(import.meta.dirname, '../../packages/ui/src', file), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );
  for (const [, selectors = '', body = ''] of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    if (!selectorsOf(selectors).includes(selector)) continue;
    const value = /(?:^|;)\s*background-color:\s*([^;]+);/.exec(body)?.[1];
    if (value !== undefined) return value.trim();
  }
  throw new Error(`${file}: no background-color for ${selector}`);
}

const tokenOf = (value: string): string => /^var\(--cc-color-([a-z-]+)\)$/.exec(value)?.[1] ?? value;

const role = (
  brand: BrandConfig,
  name: 'fg' | 'fgSubtle' | 'borderStrong' | 'bg' | 'surface' | 'surfaceRaised',
  scheme: Scheme,
): Rgba => mustParseColor(brand.color[name][scheme]);

describe('the stylesheets read the tokens these values are checked for', () => {
  it('a disabled filled, outlined or control palette takes the raised surface’s pressed shade', () => {
    for (const selector of [
      '.primary:disabled',
      ".secondary[aria-disabled='true']",
      '.danger:disabled',
      '.control:disabled',
    ]) {
      expect(tokenOf(backgroundOf('primitives/pressable.module.css', selector)), selector).toBe(
        'surface-raised-active',
      );
    }
  });

  it('a pressed toggle that is disabled keeps the sunken well (its neutral "on")', () => {
    expect(
      tokenOf(
        backgroundOf(
          'primitives/pressable.module.css',
          ":is(.ghost[aria-pressed='true'], .segment:is([aria-pressed='true'], [aria-checked='true'])):is(:disabled, [aria-disabled='true'])",
        ),
      ),
    ).toBe('surface-sunken');
  });

  it('an operable off switch has a solid knob in the track edge’s ink', () => {
    expect(tokenOf(backgroundOf('Switch/Switch.module.css', '.thumb:not([data-checked], [data-disabled])'))).toBe(
      'border-strong',
    );
  });
});

describe.each(BRANDS)('%s brand', (_name, brand, quiet) => {
  describe.each(SCHEMES)('%s', (scheme) => {
    const fg = role(brand, 'fg', scheme);
    const subtle = role(brand, 'fgSubtle', scheme);
    const raised = role(brand, 'surfaceRaised', scheme);
    const disabledFill = derivedShade(brand, 'surfaceRaised', 'active', scheme);

    it('a disabled control’s fill is nearer the ink than an enabled one’s, and its label keeps 4.5:1', () => {
      expect(contrastRatio(fg, disabledFill)).toBeLessThan(contrastRatio(fg, raised));
      expect(contrastRatio(subtle, disabledFill)).toBeGreaterThanOrEqual(4.5);
      // Well under an enabled label's contrast on its chip (the old dark sunken fill gave half of it: 7.9 of 15.3).
      if (quiet) expect(contrastRatio(subtle, disabledFill)).toBeLessThan(contrastRatio(fg, raised) * 0.45);
    });

    it('an off switch’s edge and knob are >= 3:1 against its surfaces and its track', () => {
      const strong = role(brand, 'borderStrong', scheme);
      const grounds = [role(brand, 'bg', scheme), role(brand, 'surface', scheme), raised];
      for (const ground of grounds) expect(contrastRatio(strong, ground)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(strong, raised)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(strong, derivedShade(brand, 'surfaceRaised', 'hover', scheme))).toBeGreaterThanOrEqual(3);
    });
  });
});
