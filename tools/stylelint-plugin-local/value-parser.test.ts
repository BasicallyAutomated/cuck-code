import { describe, expect, it } from 'vitest';
import { FULL_EXTENT_UNITS, LENGTH_UNITS, parseDimension, parseValue, splitArgs, walkValue } from './value-parser.ts';

describe('parseValue', () => {
  it('parses words, separators, strings and nested functions with source offsets', () => {
    const input = "calc(var(--a, 1rem) * -2) / 'x' url(a/b.png)";
    expect(parseValue(input)).toEqual([
      {
        type: 'function',
        name: 'calc',
        start: 0,
        end: 25,
        nodes: [
          {
            type: 'function',
            name: 'var',
            start: 5,
            end: 19,
            nodes: [
              { type: 'word', value: '--a', start: 9, end: 12 },
              { type: 'div', value: ',', start: 12, end: 13 },
              { type: 'word', value: '1rem', start: 14, end: 18 },
            ],
          },
          { type: 'div', value: '*', start: 20, end: 21 },
          { type: 'word', value: '-2', start: 22, end: 24 },
        ],
      },
      { type: 'div', value: '/', start: 26, end: 27 },
      { type: 'string', value: 'x', start: 28, end: 31 },
      {
        type: 'function',
        name: 'url',
        start: 32,
        end: 44,
        nodes: [{ type: 'word', value: 'a/b.png', start: 36, end: 43 }],
      },
    ]);
  });

  it('parses anonymous groups and skips comments', () => {
    const nodes = parseValue('calc((1 + /* note */ 2) * 3)');
    expect(nodes[0]).toMatchObject({ type: 'function', name: 'calc' });
    const inner = nodes[0]?.type === 'function' ? nodes[0].nodes[0] : undefined;
    expect(inner).toMatchObject({
      type: 'function',
      name: '',
      nodes: [{ value: '1' }, { value: '+' }, { value: '2' }],
    });
  });

  it('survives unbalanced input', () => {
    expect(() => parseValue('calc(var(--a')).not.toThrow();
    expect(() => parseValue('a) b "unterminated')).not.toThrow();
  });
});

describe('helpers', () => {
  it('walks depth-first and can skip children', () => {
    const seen: string[] = [];
    walkValue(parseValue('a(b(c)) d(e)'), (node) => {
      if (node.type === 'word') seen.push(node.value);
      if (node.type === 'function') {
        seen.push(`${node.name}()`);
        return node.name !== 'd';
      }
      return undefined;
    });
    expect(seen).toEqual(['a()', 'b()', 'c', 'd()']);
  });

  it('splits arguments on top-level commas', () => {
    const [fn] = parseValue('f(a b, c(d, e), f)');
    expect(fn?.type === 'function' ? splitArgs(fn.nodes).map((arg) => arg.length) : []).toEqual([2, 1, 1]);
  });

  it('parses dimensions', () => {
    expect(parseDimension('12')).toEqual({ number: 12, unit: '' });
    expect(parseDimension('-.5REM')).toEqual({ number: -0.5, unit: 'rem' });
    expect(parseDimension('50%')).toEqual({ number: 50, unit: '%' });
    expect(parseDimension('1e3ms')).toEqual({ number: 1000, unit: 'ms' });
    expect(parseDimension('--a')).toBeUndefined();
    expect(parseDimension('auto')).toBeUndefined();
  });

  it('classifies full-extent units as a subset of lengths', () => {
    expect([...FULL_EXTENT_UNITS].every((unit) => LENGTH_UNITS.has(unit))).toBe(true);
    expect(FULL_EXTENT_UNITS.has('dvh')).toBe(true);
    expect(FULL_EXTENT_UNITS.has('cqi')).toBe(true);
    expect(FULL_EXTENT_UNITS.has('rem')).toBe(false);
  });
});
