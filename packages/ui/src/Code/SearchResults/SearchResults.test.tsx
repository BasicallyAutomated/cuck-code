import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { CodeSearchMatch, SearchResultsProps } from '../../types.ts';
import { matchRanges } from './match-ranges.ts';
import { SearchResults } from './SearchResults.tsx';

afterEach(cleanup);

describe('matchRanges', () => {
  it('finds every occurrence of plain text, without case unless asked', () => {
    expect(matchRanges('Format the format', 'format')).toEqual([
      [0, 6],
      [11, 17],
    ]);
    expect(matchRanges('Format the format', 'format', { caseSensitive: true })).toEqual([[11, 17]]);
  });

  it('treats regex characters literally unless `regex`', () => {
    expect(matchRanges('a.b axb', 'a.b')).toEqual([[0, 3]]);
    expect(matchRanges('a.b axb', 'a.b', { regex: true })).toEqual([
      [0, 3],
      [4, 7],
    ]);
  });

  it('highlights nothing for an empty query, an invalid pattern or empty matches', () => {
    expect(matchRanges('anything', '')).toEqual([]);
    expect(matchRanges('anything (', '(', { regex: true })).toEqual([]);
    expect(matchRanges('aaa', 'b*', { regex: true })).toEqual([]);
  });
});

const label = t('gallery.codingFiles.searchResults.label');
const MATCHES: readonly CodeSearchMatch[] = [
  { path: 'src/format.ts', line: 3, column: 17, text: 'export function formatDuration(ms: number) {' },
  { path: 'src/format.ts', line: 9, column: 10, text: '  return format(ms);' },
  { path: 'src/index.ts', line: 1, column: 10, text: "export { formatDuration } from './format.ts';" },
];

function Harness(props: Partial<SearchResultsProps>) {
  return (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 30 }}>
      <SearchResults label={label} matches={MATCHES} query="format" onOpen={vi.fn()} {...props} />
    </VirtuosoMockContext.Provider>
  );
}

const matchesWord = (count: number): string =>
  count === 1
    ? t('ui.code.tree.search.matches.one', { count: String(count) })
    : t('ui.code.tree.search.matches.other', { count: String(count) });

describe('SearchResults', () => {
  it('groups matches by file, files open, with their counts and the line number in words', () => {
    render(<Harness />);
    const items = screen.getAllByRole('treeitem');
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveAttribute('aria-expanded', 'true');
    expect(items[0]).toHaveTextContent('format.ts');
    expect(items[0]).toHaveTextContent(matchesWord(2));
    expect(items[1]).toHaveTextContent(t('ui.code.tree.search.line', { line: '3' }));
    expect(items[3]).toHaveTextContent(matchesWord(1));
  });

  it('marks each occurrence of the query in a line', () => {
    const { container } = render(<Harness />);
    const marks = [...container.querySelectorAll('mark')].map((mark) => mark.textContent);
    expect(marks).toEqual(['format', 'format', 'format', 'format']);
  });

  it('marks nothing when the pattern does not compile', () => {
    const { container } = render(<Harness query="format(" regex />);
    expect(container.querySelectorAll('mark')).toHaveLength(0);
    expect(screen.getAllByRole('treeitem')).toHaveLength(5);
  });

  it('opens a match with Enter or a click, and toggles a file', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<Harness onOpen={onOpen} />);
    const [file, first] = screen.getAllByRole('treeitem');
    if (file === undefined || first === undefined) throw new Error('no rows');
    act(() => {
      first.focus();
    });
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith(MATCHES[0]);
    await user.click(file);
    expect(file).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByRole('treeitem')).toHaveLength(3);
  });

  it('says when the server stopped at its limit', () => {
    render(<Harness truncated />);
    expect(screen.getByText(t('ui.code.tree.search.truncated', { count: '3' }))).toBeInTheDocument();
  });
});
