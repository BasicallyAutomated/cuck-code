import { describe, expect, it } from 'vitest';
import { DRAWINGS } from '@cuckcode/ui/internal/Icon/glyphs/drawings.ts';
import { GLYPH_GRID, GLYPH_SVG_ATTRIBUTES } from '@cuckcode/ui/internal/Icon/glyphs/render.ts';
import { ICON_NAMES } from '@cuckcode/ui/internal/Icon/names.ts';
import { BRAND_GLYPHS, ICON_GLYPHS } from '@cuckcode/ui/internal/Icon/registry.ts';
import { checkDrawing, checkIconSet, type IconSet } from './check-icons.ts';
import { decimals, parsePath, PathSyntaxError } from './lib/svg-path.ts';

const ok = { paths: [{ d: 'M4 12h16' }] };

describe('parsePath', () => {
  it('reads absolute, relative, shorthand and compact path data', () => {
    const { points } = parsePath('M3 3l2 2h1v1c1 1 2 1 3 0s1-1 2 0q1 1 2 0t2 0a1 1 0 0 1 2 0z');
    expect(points[0]).toEqual({ x: 3, y: 3 });
    expect(points.at(-1)).toEqual({ x: 3, y: 3 });
    expect(parsePath('M.5.5-1-1').points).toEqual([
      { x: 0.5, y: 0.5 },
      { x: -1, y: -1 },
    ]);
    // Arc flags may run together with the next number.
    expect(parsePath('M2 12a10 10 0 1120 0').points.at(-1)).toEqual({ x: 22, y: 12 });
  });

  it('samples the drawn curve, so an arc that bulges past its endpoints is seen', () => {
    // A half circle from (4,12) to (20,12) over the top reaches y = 4.
    const ys = parsePath('M4 12A8 8 0 0 1 20 12').points.map((point) => point.y);
    expect(Math.min(...ys)).toBeCloseTo(4, 5);
  });

  it('rejects malformed data', () => {
    expect(() => parsePath('L4 4')).toThrow(PathSyntaxError);
    expect(() => parsePath('M4 4L5')).toThrow(PathSyntaxError);
    expect(() => parsePath('M4 4X5 5')).toThrow(PathSyntaxError);
    expect(() => parsePath('M4 4a1 1 0 2 1 5 5')).toThrow(PathSyntaxError);
    expect(() => parsePath('')).toThrow(PathSyntaxError);
  });

  it('counts decimals as written', () => {
    expect(decimals('3')).toBe(0);
    expect(decimals('1.25')).toBe(2);
    expect(decimals('.125')).toBe(3);
    expect(decimals('1e-3')).toBe(3);
  });
});

describe('checkDrawing', () => {
  it('accepts a glyph that follows the grammar', () => {
    expect(checkDrawing('g', ok)).toEqual([]);
    expect(checkDrawing('g', { paths: [{ d: 'M2 2h20v20H2Z' }, { d: 'M8 12h8', accent: true }] })).toEqual([]);
  });

  it('enforces the 2–22 keyline on the drawn geometry, not just the endpoints', () => {
    expect(checkDrawing('g', { paths: [{ d: 'M1.5 12h10' }] })[0]).toMatch(/keyline/);
    // Endpoints inside, but the arc bulges up to y = 1.
    expect(checkDrawing('g', { paths: [{ d: 'M2 12A10 11 0 0 1 22 12' }] })[0]).toMatch(/keyline/);
    expect(checkDrawing('g', { paths: [{ d: 'M4 4C4 0 20 0 20 4' }] })[0]).toMatch(/keyline/);
  });

  it('allows at most four paths and one accent', () => {
    const five = { paths: Array.from({ length: 5 }, (_, i) => ({ d: `M4 ${String(4 + i)}h16` })) };
    expect(checkDrawing('g', five)).toEqual([expect.stringMatching(/5 paths, at most 4/)]);
    const twoAccents = {
      paths: [
        { d: 'M4 4h16', accent: true },
        { d: 'M4 8h16', accent: true },
      ],
    };
    expect(checkDrawing('g', twoAccents)).toEqual([expect.stringMatching(/2 accent paths, at most 1/)]);
  });

  it('is stroke-only: no fill, colour or width in the data', () => {
    expect(checkDrawing('g', { paths: [{ d: 'M4 4h16', fill: 'currentColor' }] })[0]).toMatch(/stroke-only/);
    expect(checkDrawing('g', { paths: [{ d: 'M4 4h16', stroke: 'red' }] })[0]).toMatch(/stroke-only/);
    expect(checkDrawing('g', { paths: [{ d: 'M4 4h16', accent: false }] })[0]).toMatch(/accent must be true/);
  });

  it('checks the small variant by the same rules, and rounds coordinates to two decimals', () => {
    expect(checkDrawing('g', { ...ok, small: [{ d: 'M0 0h4' }] })[0]).toMatch(/^g\.small\[0\]: crosses/);
    expect(checkDrawing('g', { paths: [{ d: 'M4.125 4h16' }] })[0]).toMatch(/2 decimals/);
    expect(checkDrawing('g', { paths: [], tint: 1 })).toEqual([
      expect.stringMatching(/unknown key 'tint'/),
      expect.stringMatching(/at least one path/),
    ]);
  });
});

describe('checkIconSet', () => {
  const svg = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  };
  const set = (over: Partial<IconSet>): IconSet => ({
    names: ['a', 'b'],
    base: { a: 1, b: 2 },
    brand: { a: ok },
    drawings: { line: ok },
    svg,
    grid: 24,
    ...over,
  });

  it('passes a complete set', () => {
    expect(checkIconSet(set({}))).toEqual([]);
  });

  it('requires every IconName to be mapped, and nothing else', () => {
    expect(checkIconSet(set({ base: { a: 1, c: 3 } }))).toEqual([
      expect.stringMatching(/^b: no base-set glyph/),
      expect.stringMatching(/^ICON_GLYPHS\.c: not an IconName/),
    ]);
  });

  it('requires brand mappings to name an IconName and a drawing', () => {
    expect(checkIconSet(set({ brand: { z: ok, b: { paths: [] } } }))).toEqual([
      expect.stringMatching(/^BRAND_GLYPHS\.z: not an IconName/),
      expect.stringMatching(/^BRAND_GLYPHS\.b: must point at a drawing/),
    ]);
  });

  it('requires round caps and joins, currentColor and the 24 grid from Icon', () => {
    const problems = checkIconSet(set({ svg: { ...svg, strokeLinecap: 'butt', strokeWidth: '2' }, grid: 16 }));
    expect(problems).toEqual([
      expect.stringMatching(/grid is 16/),
      expect.stringMatching(/strokeLinecap="butt"/),
      expect.stringMatching(/must not bake 'strokeWidth'/),
    ]);
  });

  it('the real icon set follows the grammar', () => {
    expect(
      checkIconSet({
        names: ICON_NAMES,
        base: ICON_GLYPHS,
        brand: BRAND_GLYPHS,
        drawings: DRAWINGS,
        svg: GLYPH_SVG_ATTRIBUTES,
        grid: GLYPH_GRID,
      }),
    ).toEqual([]);
  });
});
