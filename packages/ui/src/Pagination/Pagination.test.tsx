import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Pagination } from './Pagination.tsx';
import { pageRange } from './range.ts';

afterEach(cleanup);

describe('pageRange', () => {
  it('lists every page when they fit', () => {
    expect(pageRange(3, 7, 1)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('keeps the first, the last and the window, with gaps for skipped runs (never for one page)', () => {
    expect(pageRange(1, 12, 1)).toEqual([1, 2, 3, 4, 5, 'gap-end', 12]);
    expect(pageRange(6, 12, 1)).toEqual([1, 'gap-start', 5, 6, 7, 'gap-end', 12]);
    expect(pageRange(12, 12, 1)).toEqual([1, 'gap-start', 8, 9, 10, 11, 12]);
    expect(pageRange(4, 12, 1)).toEqual([1, 2, 3, 4, 5, 'gap-end', 12]);
  });

  it('always shows the same number of entries as the page moves', () => {
    for (let page = 1; page <= 30; page += 1) expect(pageRange(page, 30, 2)).toHaveLength(9);
  });
});

function Harness({ variant }: { readonly variant?: 'pages' | 'compact' }) {
  const [page, setPage] = useState(1);
  return <Pagination page={page} pageCount={12} onPageChange={setPage} {...(variant ? { variant } : {})} />;
}

describe('Pagination', () => {
  it('is a named nav; the current page is aria-current and pages are named', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const nav = screen.getByRole('navigation', { name: t('ui.pagination.label') });
    const page1 = within(nav).getByRole('button', { name: t('ui.pagination.page', { page: '1' }) });
    expect(page1).toHaveAttribute('aria-current', 'page');
    await user.click(within(nav).getByRole('button', { name: t('ui.pagination.page', { page: '12' }) }));
    expect(within(nav).getByRole('button', { name: t('ui.pagination.page', { page: '12' }) })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('keeps Previous/Next focusable but inert at the ends, so focus never drops', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    render(<Pagination page={1} pageCount={3} onPageChange={onPageChange} />);
    const previous = screen.getByRole('button', { name: t('ui.pagination.previous') });
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    previous.focus();
    await user.keyboard('{Enter}');
    expect(onPageChange).not.toHaveBeenCalled();
    expect(previous).toHaveFocus();
    await user.click(screen.getByRole('button', { name: t('ui.pagination.next') }));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it('compact: Previous, a "Page n of m" status, Next', async () => {
    const user = userEvent.setup();
    render(<Harness variant="compact" />);
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.pagination.pageOf', { page: '1', count: '12' }));
    await user.click(screen.getByRole('button', { name: t('ui.pagination.next') }));
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.pagination.pageOf', { page: '2', count: '12' }));
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });
});
