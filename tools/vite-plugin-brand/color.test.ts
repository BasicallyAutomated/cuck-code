import { describe, expect, it } from 'vitest';
import {
  composite,
  contrastRatio,
  mixOklab,
  mustParseColor,
  parseColor,
  rgbToOklab,
  toCssColor,
  toHex,
  toOklch,
} from './color.ts';

const hex = (input: string): string => toHex(mustParseColor(input));

describe('parseColor', () => {
  it.each([
    ['#fff', '#ffffff'],
    ['#FFF8', '#ffffff88'],
    ['#3b5bdb', '#3b5bdb'],
    ['#3b5bdb80', '#3b5bdb80'],
    ['rgb(59 91 219)', '#3b5bdb'],
    ['rgb(59, 91, 219)', '#3b5bdb'],
    ['rgba(59, 91, 219, 0.5)', '#3b5bdb80'],
    ['rgb(20 30 40 / 0.45)', '#141e2873'],
    ['rgb(100% 0% 50% / 50%)', '#ff008080'],
    ['hsl(120 100% 25%)', '#008000'],
    ['hsl(120deg, 100%, 25%)', '#008000'],
    ['hsla(0.5turn 100% 50% / 1)', '#00ffff'],
    ['hwb(0 0% 0%)', '#ff0000'],
    ['oklch(62.8% 0.2577 29.23)', '#ff0000'],
    ['oklab(0.628 0.2249 0.1258)', '#ff0000'],
    ['oklch(1 0 0)', '#ffffff'],
  ])('%s → %s', (input, expected) => {
    expect(hex(input)).toBe(expected);
  });

  it('keeps transparent readable and normalizes everything else to hex', () => {
    expect(toCssColor(mustParseColor('transparent'))).toBe('transparent');
    expect(toCssColor(mustParseColor('rgb(0 0 0 / 0)'))).toBe('transparent');
    expect(toCssColor(mustParseColor('RGB(255 255 255)'))).toBe('#ffffff');
  });

  it.each([
    'red',
    'currentColor',
    '#12345',
    '#ggg',
    'rgb(1 2)',
    'rgb(1, 2 3)',
    'rgb(1, 2%, 3)',
    'rgb(1 2 3 / 0.5 / 1)',
    'rgb(var(--x) 0 0)',
    'rgb(calc(1) 0 0)',
    'lab(50% 40 59)',
    'color(display-p3 1 0 0)',
    'oklch(from red l c h)',
    'hsl(none 100% 50%)',
    ' #fff',
    '#fff;color:red',
    '',
  ])('rejects %j', (input) => {
    expect(parseColor(input).ok).toBe(false);
  });

  it('flags oklch values outside sRGB and clips them on output', () => {
    const wide = mustParseColor('oklch(0.7 0.35 145)');
    expect(wide.inGamut).toBe(false);
    expect(toHex(wide)).toMatch(/^#[0-9a-f]{6}$/);
    expect(mustParseColor('#3b5bdb').inGamut).toBe(true);
  });
});

describe('color math', () => {
  it('round-trips through OKLab', () => {
    const lab = rgbToOklab(mustParseColor('#ff0000'));
    expect(lab.l).toBeCloseTo(0.628, 3);
    expect(lab.a).toBeCloseTo(0.2249, 3);
    expect(lab.b).toBeCloseTo(0.1258, 3);
  });

  it('mixes like color-mix(in oklab, base, other N%)', () => {
    const white = mustParseColor('#ffffff');
    const black = mustParseColor('#000000');
    expect(toHex(mixOklab(white, black, 0))).toBe('#ffffff');
    expect(toHex(mixOklab(white, black, 100))).toBe('#000000');
    // OKLab L is perceptual: the midpoint of black and white is ~#636363, not sRGB's #808080.
    expect(toHex(mixOklab(white, black, 50))).toBe('#636363');
    // Premultiplied alpha: mixing with a transparent color keeps the hue and interpolates alpha.
    expect(toHex(mixOklab(mustParseColor('#ff0000'), mustParseColor('transparent'), 50))).toBe('#ff000080');
  });

  it('composites source-over in sRGB', () => {
    expect(toHex(composite(mustParseColor('rgb(0 0 0 / 0.5)'), mustParseColor('#ffffff')))).toBe('#808080');
    expect(toHex(composite(mustParseColor('transparent'), mustParseColor('#123456')))).toBe('#123456');
  });

  it('computes WCAG 2.x contrast ratios', () => {
    expect(contrastRatio(mustParseColor('#000'), mustParseColor('#fff'))).toBeCloseTo(21, 5);
    expect(contrastRatio(mustParseColor('#fff'), mustParseColor('#fff'))).toBe(1);
    // Classic reference values: #767676 is the lightest grey passing 4.5:1 on white; #777 just fails.
    expect(contrastRatio(mustParseColor('#767676'), mustParseColor('#fff'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(mustParseColor('#777777'), mustParseColor('#fff'))).toBeLessThan(4.5);
  });
});

describe('toOklch', () => {
  it.each([
    ['#ffffff', 'oklch(100% 0 0)'],
    ['#000000', 'oklch(0% 0 0)'],
    ['#ff0000', 'oklch(62.8% 0.258 29.2)'],
    ['#0000ff80', 'oklch(45.2% 0.313 264.1 / 0.5)'],
  ])('%s → %s', (input, expected) => {
    expect(toOklch(mustParseColor(input))).toBe(expected);
  });
});
