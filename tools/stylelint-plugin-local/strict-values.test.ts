import { describe, expect, it } from 'vitest';
import {
  acceptsWord,
  isNeutralWord,
  isStrictProperty,
  STRICT_PROPERTIES,
  strictIgnoreValues,
} from './strict-values.ts';

describe('strict-values', () => {
  it('builds one complete ignoreValues list per pattern (the plugin does not merge lists)', () => {
    const ignoreValues = strictIgnoreValues();
    expect(Object.keys(ignoreValues)).toEqual(Object.keys(STRICT_PROPERTIES));
    for (const values of Object.values(ignoreValues)) expect(values).toContain('none');
  });

  it.each([
    ['z-index', true],
    ['border-inline-start-color', true],
    ['inset-block-start', true],
    ['font', true],
    ['inline-size', false],
    ['transform', false],
    ['--_x', false],
  ])('treats %s as strict: %s', (prop, strict) => {
    expect(isStrictProperty(prop)).toBe(strict);
  });

  it('requires a word to be accepted by every pattern matching the property, like declaration-strict-value', () => {
    // border-color matches /color$/ (no extras) and /^border/ (`thin`, `solid`, …).
    expect(acceptsWord('border-color', 'thin')).toBe(false);
    expect(acceptsWord('border-width', 'thin')).toBe(true);
    expect(acceptsWord('opacity', '1')).toBe(true);
    expect(acceptsWord('z-index', '1')).toBe(false);
    expect(acceptsWord('inset-inline-start', '50%')).toBe(true);
    expect(acceptsWord('border-radius', '50%')).toBe(false);
    expect(acceptsWord('transition', 'linear')).toBe(true);
    expect(acceptsWord('transition', 'ease-in')).toBe(false);
    expect(acceptsWord('font-family', 'Garamond')).toBe(false);
  });

  it('accepts anything for non-strict properties and only neutral words everywhere', () => {
    expect(acceptsWord('inline-size', '37rem')).toBe(true);
    expect(isNeutralWord('auto')).toBe(true);
    expect(isNeutralWord('thin')).toBe(false);
  });
});
