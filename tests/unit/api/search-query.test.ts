/**
 * The shared search grammar (src/api/contract/search-query.ts): words, quoted phrases, declared operators, negation,
 * value checks with offsets for chips, and formatting back to text.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  formatSearchQuery,
  normalizeSearchDate,
  parseSearchQuery,
  searchOperatorValues,
  type SearchOperatorTable,
} from '../../../src/api/contract/index.ts';

const OPS = {
  from: { kind: 'text' },
  is: { kind: 'enum', values: ['unread', 'starred'] },
  after: { kind: 'date' },
} as const satisfies SearchOperatorTable;

describe('parseSearchQuery', () => {
  it('splits words, phrases and declared operators, with offsets', () => {
    const input = 'launch "release notes" from:sam is:Unread';
    const { tokens, issues } = parseSearchQuery(input, OPS);
    expect(issues).toEqual([]);
    expect(tokens).toEqual([
      { kind: 'term', text: 'launch', negated: false, quoted: false, start: 0, end: 6 },
      { kind: 'term', text: 'release notes', negated: false, quoted: true, start: 7, end: 22 },
      { kind: 'operator', name: 'from', value: 'sam', negated: false, quoted: false, valid: true, start: 23, end: 31 },
      { kind: 'operator', name: 'is', value: 'unread', negated: false, quoted: false, valid: true, start: 32, end: 41 },
    ]);
    for (const token of tokens) expect(input.slice(token.start, token.end)).not.toMatch(/^\s|\s$/);
  });

  it('reads quoted values, negation, and names case-insensitively', () => {
    const { tokens } = parseSearchQuery('-FROM:"Dana Whitfield" -"out of office" -', OPS);
    expect(tokens).toEqual([
      expect.objectContaining({ kind: 'operator', name: 'from', value: 'Dana Whitfield', negated: true, quoted: true }),
      expect.objectContaining({ kind: 'term', text: 'out of office', negated: true, quoted: true }),
      expect.objectContaining({ kind: 'term', text: '-', negated: false }),
    ]);
  });

  it('keeps undeclared names as plain words (URLs, times)', () => {
    const { tokens, issues } = parseSearchQuery('https://example.com 10:30 label:x', OPS);
    expect(issues).toEqual([]);
    expect(tokens.map((token) => token.kind)).toEqual(['term', 'term', 'term']);
    expect(tokens.map((token) => (token.kind === 'term' ? token.text : ''))).toEqual([
      'https://example.com',
      '10:30',
      'label:x',
    ]);
  });

  it('marks invalid values and says why, without dropping the token', () => {
    const { tokens, issues } = parseSearchQuery('is:maybe after:2026/02/30 from: "open', OPS);
    expect(tokens.flatMap((token) => (token.kind === 'operator' ? [token.valid] : []))).toEqual([false, false, false]);
    expect(issues.map((issue) => issue.code)).toEqual([
      'invalid_value',
      'invalid_date',
      'empty_value',
      'unclosed_quote',
    ]);
  });

  it('normalises dates written with slashes or dashes', () => {
    expect(normalizeSearchDate('2026/1/5')).toBe('2026-01-05');
    expect(normalizeSearchDate('2026-10-31')).toBe('2026-10-31');
    expect(normalizeSearchDate('2026-02-29')).toBeNull();
    expect(normalizeSearchDate('yesterday')).toBeNull();
    const { tokens } = parseSearchQuery('after:2026/10/01', OPS);
    expect(searchOperatorValues({ tokens, issues: [] }, 'after')).toEqual(['2026-10-01']);
  });

  it('collects the valid, non-negated values of one operator', () => {
    const parsed = parseSearchQuery('from:a -from:b from:c is:nope', OPS);
    expect(searchOperatorValues(parsed, 'from')).toEqual(['a', 'c']);
    expect(searchOperatorValues(parsed, 'is')).toEqual([]);
  });
});

describe('formatSearchQuery', () => {
  it('writes tokens back as text that parses to the same tokens', () => {
    const input = 'launch "release notes" -from:"Dana W" is:unread after:2026-10-01';
    const parsed = parseSearchQuery(input, OPS);
    const text = formatSearchQuery(parsed.tokens);
    expect(text).toBe(input);
    const strip = (tokens: typeof parsed.tokens) => tokens.map(({ start: _s, end: _e, ...rest }) => rest);
    expect(strip(parseSearchQuery(text, OPS).tokens)).toEqual(strip(parsed.tokens));
  });

  it('round-trips arbitrary words and values (property)', () => {
    const word = fc.stringMatching(/^[a-z0-9@.]{1,8}$/);
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.constantFrom('term', 'from'), word, fc.boolean(), fc.boolean()), { maxLength: 6 }),
        (parts) => {
          const text = parts
            .map(([kind, value, negated, quoted]) => {
              const shown = quoted ? `"${value} x"` : value;
              return `${negated ? '-' : ''}${kind === 'term' ? shown : `from:${shown}`}`;
            })
            .join(' ');
          const once = parseSearchQuery(text, OPS);
          const twice = parseSearchQuery(formatSearchQuery(once.tokens), OPS);
          const strip = (tokens: typeof once.tokens) => tokens.map(({ start: _s, end: _e, ...rest }) => rest);
          expect(strip(twice.tokens)).toEqual(strip(once.tokens));
        },
      ),
    );
  });
});
