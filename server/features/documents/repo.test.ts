/**
 * The documents' derived columns and checks (./repo.ts): the list's excerpt, the search text, and what a spreadsheet
 * may hold. Examples, then properties over any text.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { SheetContent } from '../../../src/api/contract/index.ts';
import { checkSheet, derived, excerptOf, sheetText } from './repo.ts';

const sheetWith = (cells: SheetContent['sheets'][number]['cells'], name = 'Sheet 1'): SheetContent => ({
  sheets: [{ id: 'sheet-1', name, rowCount: 100, columnCount: 26, cells }],
});

describe('documents repo', () => {
  it('excerpts the body as plain text: markers, link targets and fences dropped', () => {
    expect(excerptOf('# Search\n\nRank by **recency**.')).toBe('Search Rank by recency.');
    expect(excerptOf('- [x] done\n> quoted [a link](https://x.test)')).toBe('done quoted a link');
    expect(excerptOf('```ts\nconst a = 1;\n```')).toBe('const a = 1;');
    expect(excerptOf('word '.repeat(100)).endsWith('…')).toBe(true);
  });

  it('a sheet’s text is its typed inputs, formulas left out; search reads title, body and sheet text', () => {
    const sheet = sheetWith({ A1: { input: 'Quarterly total' }, B1: { input: '=SUM(B2:B3)' } });
    expect(sheetText(sheet)).toBe('Quarterly total');
    expect(derived('sheet', 'Budget', '', sheet)).toEqual({
      excerpt: 'Quarterly total',
      search_text: 'budget\n\nquarterly total',
    });
  });

  it('refuses a cell outside its sheet, and two sheets of one name (any case)', () => {
    expect(() => {
      checkSheet(sheetWith({ AA200: { input: 'x' } }));
    }).toThrow(/outside/);
    const twins: SheetContent = {
      sheets: [...sheetWith({}).sheets, { id: 'sheet-2', name: 'sheet 1', rowCount: 100, columnCount: 26, cells: {} }],
    };
    expect(() => {
      checkSheet(twins);
    }).toThrow(/named/);
    expect(() => {
      checkSheet(sheetWith({ B2: { input: '1' } }));
    }).not.toThrow();
  });

  it('property: an excerpt is one line of at most 141 characters, and search text is lower case', () => {
    fc.assert(
      fc.property(fc.string(), fc.string({ maxLength: 2000 }), (title, body) => {
        const { excerpt, search_text } = derived('markdown', title, body, null);
        expect(excerpt.length).toBeLessThanOrEqual(141);
        expect(excerpt).not.toMatch(/\s{2}|\n/);
        expect(search_text).toBe(search_text.toLocaleLowerCase());
        expect(search_text.startsWith(title.toLocaleLowerCase())).toBe(true);
      }),
    );
  });
});
