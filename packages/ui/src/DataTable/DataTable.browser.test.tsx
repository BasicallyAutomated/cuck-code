/**
 * DataTable and ProgressBar in a real engine (layout and focus order; jsdom has neither):
 *  - with `maxHeight` the region scrolls and the header row stays at its top (sticky) while the body moves;
 *  - Tab walks the table's controls in reading order: the scroll region, select-all, the sort buttons, then each
 *    row's checkbox, and Space/Enter act on them;
 *  - a ProgressBar's fill follows its value, and an indeterminate one draws a partial segment.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import type { DataTableColumn } from '../types.ts';
import { ProgressBar } from '../ProgressBar/ProgressBar.tsx';
import { DataTable } from './DataTable.tsx';

afterEach(async () => {
  await cleanup();
});

interface Row {
  readonly id: string;
  readonly n: number;
}

const ROWS: readonly Row[] = Array.from({ length: 14 }, (_, i) => ({ id: `r${String(i)}`, n: (i * 7) % 14 }));
const label = t('gallery.dataTable.label');
const COLUMNS: readonly DataTableColumn<Row>[] = [
  {
    id: 'name',
    header: t('gallery.dataTable.columns.name'),
    cell: (row) => String(row.n),
    sortValue: (row) => row.n,
    rowHeader: true,
  },
  { id: 'messages', header: t('gallery.dataTable.columns.messages'), cell: (row) => String(row.n * 3), align: 'end' },
];

function Members() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  return (
    <DataTable
      label={label}
      columns={COLUMNS}
      rows={ROWS}
      getRowId={(row) => row.id}
      maxHeight="sm"
      selection={{
        selectedIds: selected,
        onChange: setSelected,
        rowLabel: (row) => t('gallery.dataTable.selectRow', { name: String(row.n) }),
      }}
    />
  );
}

describe('DataTable', () => {
  it('scrolls its body under a header that stays at the top of the region', async () => {
    const screen = await render(<Members />);
    const region = screen.getByRole('region', { name: label }).element() as HTMLElement;
    expect(region.scrollHeight).toBeGreaterThan(region.clientHeight);
    const header = screen.getByRole('columnheader', { name: t('gallery.dataTable.columns.name') }).element();
    const top = () => header.getBoundingClientRect().top - region.getBoundingClientRect().top;
    const before = top();
    region.scrollTop = region.scrollHeight;
    await expect.poll(() => region.scrollTop).toBeGreaterThan(0);
    expect(Math.abs(top() - before)).toBeLessThan(1);
    // Nothing paints over the header: its centre hits the header itself.
    const box = header.getBoundingClientRect();
    expect(header.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))).toBe(true);
  });

  it('is operable by keyboard: Tab reaches select-all, the sort button and the row checkboxes in order', async () => {
    const screen = await render(<Members />);
    const region = screen.getByRole('region', { name: label }).element() as HTMLElement;
    region.focus();
    await userEvent.keyboard('{Tab}');
    const all = screen.getByRole('checkbox', { name: t('ui.dataTable.selectAll') }).element();
    expect(document.activeElement).toBe(all);
    await userEvent.keyboard('{Tab}');
    const sort = screen.getByRole('button', { name: t('gallery.dataTable.columns.name') }).element();
    expect(document.activeElement).toBe(sort);
    await userEvent.keyboard('{Enter}');
    expect(sort.closest('th')).toHaveAttribute('aria-sort', 'ascending');
    await userEvent.keyboard('{Tab}');
    const first = document.activeElement as HTMLElement;
    expect(first.getAttribute('role')).toBe('checkbox');
    expect(first.getAttribute('aria-label')).toBe(t('gallery.dataTable.selectRow', { name: '0' }));
    await userEvent.keyboard(' ');
    expect(first).toHaveAttribute('aria-checked', 'true');
    expect(all).toHaveAttribute('aria-checked', 'mixed');
  });
});

describe('ProgressBar', () => {
  it('fills to its value, and draws a partial drifting segment while indeterminate', async () => {
    const screen = await render(
      <>
        <ProgressBar label={t('gallery.progressBar.upload')} value={40} />
        <ProgressBar label={t('gallery.progressBar.export')} value={null} />
      </>,
    );
    const [determinate, indeterminate] = screen
      .getByRole('progressbar')
      .all()
      .map((bar) => bar.element());
    const parts = (bar: Element | undefined) => {
      const track = bar?.querySelector('[data-part="track"]');
      const fill = bar?.querySelector('[data-part="fill"]');
      if (!track || !fill) throw new Error('no track');
      return { fill, share: fill.getBoundingClientRect().width / track.clientWidth };
    };
    expect(parts(determinate).share).toBeCloseTo(0.4, 1);
    const drifting = parts(indeterminate);
    expect(drifting.share).toBeGreaterThan(0.2);
    expect(drifting.share).toBeLessThan(0.6);
    expect(getComputedStyle(drifting.fill).animationName).not.toBe('none');
  });
});
