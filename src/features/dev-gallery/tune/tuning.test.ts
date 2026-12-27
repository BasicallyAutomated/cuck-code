import { brand as activeBrand } from '#brand';
import { describe, expect, it } from 'vitest';
import type { BrandConfig } from '../../../../brand/types.ts';
import {
  contrastCheck,
  isNeutral,
  loadedFamilies,
  NEUTRAL_TUNE,
  opaqueHex,
  readTuneState,
  scaleDuration,
  scaleLength,
  scaleShadow,
  tunableRoles,
  tunedBrand,
  tunedFragment,
  tunedTokensCss,
  tunedVariant,
  variantNameFrom,
  withColor,
  withRadiusRole,
} from './tuning.ts';

const base: BrandConfig = activeBrand;
// A colour that is surely not the brand's (test data, not a design value).
const PICK = '#123456';

describe('tuning: the neutral state', () => {
  it('changes nothing', () => {
    expect(isNeutral(base, NEUTRAL_TUNE)).toBe(true);
    expect(tunedBrand(base, NEUTRAL_TUNE)).toEqual(base);
    expect(tunedFragment(base, tunedBrand(base, NEUTRAL_TUNE))).toBe('');
  });
});

describe('tuning: colours', () => {
  it('overrides one scheme of one role, and drops the override when the brand value is picked again', () => {
    const state = withColor(base, NEUTRAL_TUNE, 'accent', 'light', PICK);
    const tuned = tunedBrand(base, state);
    expect(opaqueHex(tuned.color.accent.light)).toBe(PICK);
    expect(tuned.color.accent.dark).toBe(base.color.accent.dark);
    const brandHex = opaqueHex(base.color.accent.light) ?? '';
    expect(withColor(base, state, 'accent', 'light', brandHex).colors).toEqual({});
  });

  it('only offers opaque roles to the colour pickers', () => {
    const roles = tunableRoles(base);
    expect(roles).toContain('fg');
    for (const role of roles) {
      expect(opaqueHex(base.color[role].light)).toBeDefined();
      expect(opaqueHex(base.color[role].dark)).toBeDefined();
    }
  });

  it('runs the brand:check contrast policy on the tuned colours', () => {
    expect(contrastCheck(base).failing).toEqual([]);
    const bg = opaqueHex(base.color.bg.light) ?? '';
    const check = contrastCheck(tunedBrand(base, withColor(base, NEUTRAL_TUNE, 'fg', 'light', bg)));
    expect(check.total).toBeGreaterThan(0);
    expect(check.failing.some((row) => row.fg === 'fg' && row.bg === 'bg' && row.scheme === 'light')).toBe(true);
    // Worst first.
    const margins = check.failing.map((row) => row.ratio / row.min);
    expect([...margins].sort((a, b) => a - b)).toEqual(margins);
  });

  it('repaints through the generated token stylesheet (both schemes in light-dark())', () => {
    const css = tunedTokensCss(tunedBrand(base, withColor(base, NEUTRAL_TUNE, 'accent', 'dark', PICK)));
    expect(css).toMatch(new RegExp(`--color-accent: light-dark\\(#[0-9a-f]{6}, ${PICK}\\);`));
    expect(css).toContain('@layer tokens');
  });
});

describe('tuning: scales', () => {
  it('scales lengths, durations and shadow opacities', () => {
    expect(scaleLength('0.5rem', 1.5)).toBe('0.75rem');
    expect(scaleLength('0', 2)).toBe('0');
    expect(scaleLength('auto', 2)).toBe('auto');
    expect(scaleDuration('240ms', 2)).toBe('120ms');
    expect(scaleDuration('2.8s', 0.5)).toBe('5.6s');
    expect(scaleShadow('0 1px 2px rgb(1 2 3 / 0.2), 0 0 0 rgb(0 0 0 / 0.8)', 2)).toBe(
      '0 1px 2px rgb(1 2 3 / 0.4), 0 0 0 rgb(0 0 0 / 1)',
    );
  });

  it('applies every slider to the brand', () => {
    const tuned = tunedBrand(base, {
      ...NEUTRAL_TUNE,
      typeSize: 1.2,
      spaceScale: 0.5,
      radiusScale: 2,
      shadowStrength: 0,
      motionSpeed: 2,
      iconStroke: 2.2,
      glyphs: 'base',
    });
    expect(tuned.typography.scale.md.size).toBe(scaleLength(base.typography.scale.md.size, 1.2));
    expect(tuned.space['4']).toBe(scaleLength(base.space['4'], 0.5));
    expect(tuned.radius.md).toBe(scaleLength(base.radius.md, 2));
    expect(tuned.radius.full).toBe(base.radius.full);
    expect(tuned.shadow.md.light).not.toBe(base.shadow.md.light);
    expect(tuned.motion.duration.base).toBe(scaleDuration(base.motion.duration.base, 2));
    expect(tuned.icon).toEqual({ ...base.icon, strokeWidth: 2.2, glyphs: 'base' });
  });

  it('spreads the type steps around md with the ratio, md itself unchanged', () => {
    const tuned = tunedBrand(base, { ...NEUTRAL_TUNE, typeRatio: 1.5 });
    expect(tuned.typography.scale.md).toEqual(base.typography.scale.md);
    const size = (value: string): number => Number.parseFloat(value);
    expect(size(tuned.typography.scale['3xl'].size)).toBeGreaterThan(size(base.typography.scale['3xl'].size));
    expect(size(tuned.typography.scale.xs.size)).toBeLessThan(size(base.typography.scale.xs.size));
  });

  it('maps a corner role to another step, and the brand step drops the override', () => {
    const state = withRadiusRole(base, NEUTRAL_TUNE, 'control', 'full');
    expect(tunedBrand(base, state).radiusRoles.control).toBe('full');
    expect(withRadiusRole(base, state, 'control', base.radiusRoles.control).radiusRoles).toEqual({});
  });

  it('swaps a font role for another loaded family', () => {
    const families = loadedFamilies(base);
    const other = families.find((role) => role.family !== base.typography.fonts.sans.family);
    if (other === undefined) return; // a single-family brand has nothing to swap
    const tuned = tunedBrand(base, { ...NEUTRAL_TUNE, fonts: { sans: other.family } });
    expect(tuned.typography.fonts.sans).toEqual(other);
  });
});

describe('tuning: output', () => {
  const state = withRadiusRole(base, withColor(base, NEUTRAL_TUNE, 'accent', 'light', PICK), 'panel', 'none');
  const tuned = tunedBrand(base, state);

  it('copies the changed fields as a config fragment', () => {
    const fragment = tunedFragment(base, tuned);
    expect(fragment).toMatch(/^color: \{ accent: \{ light: '#[0-9a-fA-F]{6}', dark: '[^']+' \} \},$/m);
    expect(fragment).toMatch(/^radiusRoles: \{[\s\S]*panel: 'none'/m);
    expect(fragment.toLowerCase()).toContain(PICK);
  });

  it('downloads a variant that spreads the main brand', () => {
    const text = tunedVariant('my-look', base, tuned);
    expect(text).toContain("import { brand as base } from '../brand.config.ts';");
    expect(text).toContain('...base.color,');
    expect(text).toContain("panel: 'none'");
  });

  it('turns any typed name into a variant name', () => {
    expect(variantNameFrom('  My Dusk Look! ')).toBe('my-dusk-look');
    expect(variantNameFrom('***')).toBe('');
  });
});

describe('tuning: stored state', () => {
  it('keeps what is valid and drops the rest', () => {
    const state = readTuneState({
      colors: { accent: { light: PICK, dark: 'nonsense' }, nope: { light: PICK }, overlay: { light: 'transparent' } },
      fonts: { sans: 'Some Family', display: 3 },
      radiusRoles: { control: 'full', panel: 'huge' },
      typeSize: 9,
      spaceScale: 1.25,
      iconStroke: 2,
      glyphs: 'other',
    });
    expect(state).toEqual({
      ...NEUTRAL_TUNE,
      colors: { accent: { light: PICK } },
      fonts: { sans: 'Some Family' },
      radiusRoles: { control: 'full' },
      spaceScale: 1.25,
      iconStroke: 2,
    });
    expect(readTuneState('junk')).toBeUndefined();
  });
});
