import { describe, expect, it } from 'vitest';
import {
  changedTree,
  configChanges,
  configFragment,
  isAtom,
  memberPath,
  propertyKey,
  stringLiteral,
  tsLiteral,
  variantSource,
} from './config-source.ts';

const base = {
  app: { name: 'A', windows: { upgradeCode: 'u' } },
  color: {
    bg: { light: 'L1', dark: 'D1' },
    fg: { light: 'L2', dark: 'D2' },
    syntax: { keyword: { light: 'k', dark: 'K' } },
  },
  space: { '0': '0', '0.5': '0.125rem', '1': '0.25rem' },
  icon: { size: { sm: '1rem' }, strokeWidth: 1.6, glyphs: 'brand' },
  fallback: ['a', 'b'],
};

describe('config source text', () => {
  it('writes strings single-quoted and escaped, keys bare or quoted', () => {
    expect(stringLiteral("it's \\ ok\n")).toBe("'it\\'s \\\\ ok\\n'");
    expect(propertyKey('surfaceRaised')).toBe('surfaceRaised');
    expect(propertyKey('0.5')).toBe("'0.5'");
    expect(propertyKey('2xl')).toBe("'2xl'");
    expect(memberPath('base', ['space', '0.5'])).toBe("base.space['0.5']");
  });

  it('keeps short values on one line and breaks long ones', () => {
    expect(tsLiteral({ light: '#ABC', dark: '#DEF' })).toBe("{ light: '#ABC', dark: '#DEF' }");
    expect(tsLiteral([1, true, null])).toBe('[1, true, null]');
    const long = tsLiteral({ a: 'x'.repeat(40), b: 'y'.repeat(40) });
    expect(long).toBe(`{\n  a: '${'x'.repeat(40)}',\n  b: '${'y'.repeat(40)}',\n}`);
    expect(() => tsLiteral(Number.NaN)).toThrow();
    expect(() => tsLiteral(() => 1)).toThrow();
  });

  it('treats objects of primitives as atoms', () => {
    expect(isAtom(base.color.bg)).toBe(true);
    expect(isAtom(base.space)).toBe(true);
    expect(isAtom(base.color)).toBe(false);
    expect(isAtom(base.icon)).toBe(false);
  });

  it('diffs down to the changed atoms, whole', () => {
    const next = {
      ...base,
      color: { ...base.color, fg: { light: 'X', dark: 'D2' } },
      icon: { ...base.icon, strokeWidth: 2 },
    };
    expect(configChanges(base, next)).toEqual([
      { path: ['color', 'fg'], kind: 'changed', before: base.color.fg, after: { light: 'X', dark: 'D2' } },
      { path: ['icon', 'strokeWidth'], kind: 'changed', before: 1.6, after: 2 },
    ]);
    expect(changedTree(base, next)).toEqual({ color: { fg: { light: 'X', dark: 'D2' } }, icon: { strokeWidth: 2 } });
    expect(configChanges(base, base)).toEqual([]);
  });

  it('reports added and removed fields', () => {
    const { fallback: _dropped, ...rest } = base;
    const next = { ...rest, extra: 1 };
    expect(configChanges(base, next).map((change) => [change.path.join('.'), change.kind])).toEqual([
      ['extra', 'added'],
      ['fallback', 'removed'],
    ]);
  });

  it('writes a fragment of the changed fields, nested', () => {
    const next = { ...base, color: { ...base.color, bg: { light: 'N', dark: 'D1' } } };
    expect(configFragment(base, next)).toBe("color: { bg: { light: 'N', dark: 'D1' } },");
    expect(configFragment(base, base)).toBe('');
  });

  it('writes a variant that spreads the main brand at every level it changes', () => {
    const next = {
      ...base,
      color: { ...base.color, syntax: { keyword: { light: 'n', dark: 'K' } } },
      space: { ...base.space, '0.5': '0.2rem' },
    };
    const text = variantSource('my-look', base, next);
    expect(text).toContain("import { brand as base } from '../brand.config.ts';");
    expect(text).toContain('Design variant "my-look"');
    expect(text).toContain(
      [
        'export const brand = defineBrand({',
        '  ...base,',
        '  color: {',
        '    ...base.color,',
        '    syntax: {',
        '      ...base.color.syntax,',
        "      keyword: { light: 'n', dark: 'K' },",
        '    },',
        '  },',
        "  space: { '0': '0', '0.5': '0.2rem', '1': '0.25rem' },",
        '});',
      ].join('\n'),
    );
    expect(() => variantSource('Not A Name', base, next)).toThrow(/kebab-case/);
  });
});
