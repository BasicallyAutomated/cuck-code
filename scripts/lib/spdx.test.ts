import { describe, expect, it } from 'vitest';
import { cheapestChoice, parseSpdx, SpdxParseError, termsOf, type SpdxNode } from './spdx.ts';

/** The tree as a compact string: `(a OR (b AND c))`. */
function show(node: SpdxNode): string {
  if (node.kind === 'term') return node.term;
  return `(${show(node.left)} ${node.kind.toUpperCase()} ${show(node.right)})`;
}

const CANONICAL = new Map(
  ['MIT', 'Apache-2.0', 'BSD-3-Clause', 'LLVM-exception', 'Unlicense'].map((id) => [id.toLowerCase(), id]),
);
const parse = (expression: string): string => show(parseSpdx(expression, (id) => CANONICAL.get(id)));

describe('parseSpdx', () => {
  it('reads single ids, in their canonical spelling when known', () => {
    expect(parse('MIT')).toBe('MIT');
    expect(parse('mit')).toBe('MIT');
    expect(parse('  Apache-2.0 ')).toBe('Apache-2.0');
    expect(parse('LicenseRef-Proprietary')).toBe('LicenseRef-Proprietary');
  });

  it('binds AND tighter than OR, and parentheses override both', () => {
    expect(parse('MIT OR Apache-2.0 AND BSD-3-Clause')).toBe('(MIT OR (Apache-2.0 AND BSD-3-Clause))');
    expect(parse('(MIT OR Apache-2.0) AND BSD-3-Clause')).toBe('((MIT OR Apache-2.0) AND BSD-3-Clause)');
    expect(parse('((MIT))')).toBe('MIT');
    expect(parse('Zlib OR Apache-2.0 OR MIT')).toBe('((Zlib OR Apache-2.0) OR MIT)');
  });

  it('keeps WITH exceptions and + suffixes on the term', () => {
    expect(parse('Apache-2.0 WITH LLVM-exception OR MIT')).toBe('(Apache-2.0 WITH LLVM-exception OR MIT)');
    expect(parse('apache-2.0 with llvm-exception')).toBe('Apache-2.0 WITH LLVM-exception');
    expect(parse('GPL-2.0+')).toBe('GPL-2.0+');
  });

  it('accepts what registries contain: lower-case operators and the legacy slash', () => {
    expect(parse('mit or apache-2.0')).toBe('(MIT OR Apache-2.0)');
    expect(parse('MIT/Apache-2.0')).toBe('(MIT OR Apache-2.0)');
    expect(parse('Apache-2.0 / MIT')).toBe('(Apache-2.0 OR MIT)');
    expect(parse('Unlicense/MIT')).toBe('(Unlicense OR MIT)');
    expect(parse('(MIT AND Zlib)')).toBe('(MIT AND Zlib)');
  });

  it('refuses what is not an expression', () => {
    for (const bad of [
      '',
      '   ',
      'SEE LICENSE IN LICENSE.md',
      '(MIT',
      'MIT)',
      'MIT OR',
      'AND MIT',
      'MIT WITH',
      'MIT Apache-2.0',
      'MIT, Apache-2.0',
      'Apache 2.0',
    ]) {
      expect(() => parseSpdx(bad), bad).toThrow(SpdxParseError);
    }
  });
});

describe('termsOf / cheapestChoice', () => {
  const price: Record<string, number> = { MIT: 0, 'Apache-2.0': 7, 'MPL-2.0': 100 };
  const cost = (term: string): number | undefined => price[term];

  it('lists every term once', () => {
    expect(termsOf(parseSpdx('MIT OR (Apache-2.0 AND MIT)'))).toEqual(['MIT', 'Apache-2.0']);
  });

  it('picks the cheaper side of an OR, either order', () => {
    expect(cheapestChoice(parseSpdx('MIT OR Apache-2.0'), cost)?.terms).toEqual(['MIT']);
    expect(cheapestChoice(parseSpdx('Apache-2.0 OR MIT'), cost)?.terms).toEqual(['MIT']);
    expect(cheapestChoice(parseSpdx('MPL-2.0 OR Apache-2.0'), cost)?.terms).toEqual(['Apache-2.0']);
  });

  it('skips an unacceptable side of an OR', () => {
    expect(cheapestChoice(parseSpdx('GPL-3.0-or-later OR MIT'), cost)?.terms).toEqual(['MIT']);
    expect(cheapestChoice(parseSpdx('MIT OR GPL-3.0-or-later'), cost)?.terms).toEqual(['MIT']);
  });

  it('needs both sides of an AND', () => {
    expect(cheapestChoice(parseSpdx('MIT AND Apache-2.0'), cost)).toEqual({ terms: ['MIT', 'Apache-2.0'], cost: 7 });
    expect(cheapestChoice(parseSpdx('MIT AND GPL-2.0-only'), cost)).toBeNull();
    expect(cheapestChoice(parseSpdx('(MIT OR GPL-2.0-only) AND (GPL-3.0-only OR Apache-2.0)'), cost)?.terms).toEqual([
      'MIT',
      'Apache-2.0',
    ]);
  });

  it('returns null when nothing is acceptable', () => {
    expect(cheapestChoice(parseSpdx('GPL-2.0-only OR AGPL-3.0-only'), cost)).toBeNull();
  });
});
