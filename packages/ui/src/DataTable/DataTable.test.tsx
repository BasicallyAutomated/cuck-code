import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import type { DataTableColumn, DataTableProps } from '../types.ts';
import { DataTable } from './DataTable.tsx';

afterEach(cleanup);

interface Row {
  readonly id: 'ada' | 'grace' | 'linus';
  readonly messages: number;
}

const ROWS: readonly Row[] = [
  { id: 'grace', messages: 942 },
  { id: 'ada', messages: 1280 },
  { id: 'linus', messages: 87 },
];

const name = (row: Row) => t(`gallery.people.${row.id}`);

const COLUMNS: readonly DataTableColumn<Row>[] = [
  { id: 'name', header: t('gallery.dataTable.columns.name'), cell: name, sortValue: name, rowHeader: true },
  { id: 'role', header: t('gallery.dataTable.columns.role'), cell: () => t('gallery.dataTable.roles.member') },
  {
    id: 'messages',
    header: t('gallery.dataTable.columns.messages'),
    cell: (row) => String(row.messages),
    sortValue: (row) => row.messages,
    align: 'end',
  },
];

const label = t('gallery.dataTable.label');
const getRowId = (row: Row) => row.id;

/** The row headers (names), top to bottom. */
function order(): (string | null)[] {
  const [, body] = screen.getAllByRole('rowgroup');
  if (body === undefined) throw new Error('no table body');
  return within(body)
    .getAllByRole('rowheader')
    .map((cell) => cell.textContent);
}

function Selectable(props: Partial<DataTableProps<Row>>) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  return (
    <DataTable
      label={label}
      columns={COLUMNS}
      rows={ROWS}
      getRowId={getRowId}
      selection={{
        selectedIds: selected,
        onChange: setSelected,
        rowLabel: (row) => t('gallery.dataTable.selectRow', { name: name(row) }),
      }}
      {...props}
    />
  );
}

describe('DataTable sorting', () => {
  it('sorts by a header button, sets aria-sort on that header only, and flips direction', async () => {
    const onSortChange = vi.fn();
    render(<DataTable label={label} columns={COLUMNS} rows={ROWS} getRowId={getRowId} onSortChange={onSortChange} />);
    expect(screen.getByRole('table', { name: label })).toBeInTheDocument();
    expect(order()).toEqual(['Grace Hopper', 'Ada Lovelace', 'Linus Pauling']);
    // A column without sortValue has no button and no aria-sort.
    expect(
      within(screen.getByRole('columnheader', { name: t('gallery.dataTable.columns.role') })).queryByRole('button'),
    ).toBeNull();

    const byMessages = screen.getByRole('button', { name: t('gallery.dataTable.columns.messages') });
    await userEvent.click(byMessages);
    expect(order()).toEqual(['Linus Pauling', 'Grace Hopper', 'Ada Lovelace']);
    const header = screen.getByRole('columnheader', { name: t('gallery.dataTable.columns.messages') });
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getAllByRole('columnheader').filter((cell) => cell.hasAttribute('aria-sort'))).toHaveLength(1);

    // Keyboard: the header button is in the tab order and Enter flips the direction.
    byMessages.focus();
    await userEvent.keyboard('{Enter}');
    expect(order()).toEqual(['Ada Lovelace', 'Grace Hopper', 'Linus Pauling']);
    expect(header).toHaveAttribute('aria-sort', 'descending');
    expect(onSortChange).toHaveBeenLastCalledWith({ columnId: 'messages', direction: 'descending' });
  });

  it('sorts strings in locale order and honours a controlled sort', () => {
    render(
      <DataTable
        label={label}
        columns={COLUMNS}
        rows={ROWS}
        getRowId={getRowId}
        sort={{ columnId: 'name', direction: 'descending' }}
      />,
    );
    expect(order()).toEqual(['Linus Pauling', 'Grace Hopper', 'Ada Lovelace']);
  });
});

describe('DataTable selection', () => {
  it('selects rows by their named checkboxes; select-all is mixed, then selects and clears every row', async () => {
    render(<Selectable />);
    const all = screen.getByRole('checkbox', { name: t('ui.dataTable.selectAll') });
    const ada = screen.getByRole('checkbox', { name: t('gallery.dataTable.selectRow', { name: 'Ada Lovelace' }) });
    expect(all).toHaveAttribute('aria-checked', 'false');

    await userEvent.click(ada);
    expect(ada).toHaveAttribute('aria-checked', 'true');
    expect(all).toHaveAttribute('aria-checked', 'mixed');
    expect(ada.closest('tr')).toHaveAttribute('data-selected');

    await userEvent.click(all);
    expect(screen.getAllByRole('checkbox').every((box) => box.getAttribute('aria-checked') === 'true')).toBe(true);

    all.focus();
    await userEvent.keyboard(' ');
    expect(screen.getAllByRole('checkbox').every((box) => box.getAttribute('aria-checked') === 'false')).toBe(true);
  });
});

describe('DataTable states', () => {
  it('shows the empty state across the body when there are no rows', () => {
    render(
      <DataTable
        label={label}
        columns={COLUMNS}
        rows={[]}
        getRowId={getRowId}
        empty={{ title: t('gallery.dataTable.emptyTitle') }}
      />,
    );
    const cell = screen.getByText(t('gallery.dataTable.emptyTitle')).closest('td');
    expect(cell).toHaveAttribute('colSpan', String(COLUMNS.length));
  });

  it('is busy while loading, named as loading, with decorative skeleton rows', () => {
    render(<Selectable rows={[]} loading />);
    const table = screen.getByRole('table', { name: t('ui.dataTable.loading', { label }) });
    expect(table).toHaveAttribute('aria-busy', 'true');
    expect(within(table).queryAllByRole('checkbox')).toHaveLength(1);
    expect(table.querySelectorAll('tbody tr')).toHaveLength(4);
  });
});
