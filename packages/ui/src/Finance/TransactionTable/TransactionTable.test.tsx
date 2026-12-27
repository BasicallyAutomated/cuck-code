import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import type { TransactionRowData } from '../../types.ts';
import { TransactionTable } from './TransactionTable.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

const ROWS: readonly TransactionRowData[] = [
  {
    id: 'old',
    date: '2026-10-01',
    payee: 'Acme Corp',
    amount: { amountMinor: 520_000, currency: 'USD' },
    category: { id: 'salary', name: 'Salary', icon: 'income' },
    accountName: 'Everyday checking',
  },
  {
    id: 'new',
    date: '2026-10-14',
    payee: 'POS 4482 MKT',
    amount: { amountMinor: -2_350, currency: 'USD' },
    category: null,
    accountName: 'Everyday checking',
  },
  {
    id: 'split',
    date: '2026-10-10',
    payee: 'Green Basket Market',
    amount: { amountMinor: -8_600, currency: 'USD' },
    category: null,
    splits: [
      { id: 'g', name: 'Groceries', icon: 'groceries' },
      { id: 's', name: 'Shopping', icon: 'shopping' },
    ],
  },
];

function Selectable({ onOpen }: { readonly onOpen: (row: TransactionRowData) => void }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  return (
    <>
      <span data-testid="selected">{[...selected].join(',')}</span>
      <TransactionTable
        label={c('Transactions')}
        rows={ROWS}
        onOpen={onOpen}
        selection={{ selectedIds: selected, onChange: setSelected, rowLabel: (row) => c(`Select ${row.payee}`) }}
      />
    </>
  );
}

describe('TransactionTable', () => {
  it('lists newest first, with the payee as the row header and the category in words', () => {
    render(<TransactionTable label={c('Transactions')} rows={ROWS} />);
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
      expect.stringContaining('POS 4482 MKT'),
      expect.stringContaining('Green Basket Market'),
      expect.stringContaining('Acme Corp'),
    ]);
    expect(within(rows[0] as HTMLElement).getByText(t('ui.finance.category.none'))).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText('Groceries')).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText('Shopping')).toBeInTheDocument();
  });

  it('selects rows for bulk actions and opens one from its payee', async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<Selectable onOpen={onOpen} />);
    await user.click(screen.getByRole('checkbox', { name: 'Select Acme Corp' }));
    expect(screen.getByTestId('selected')).toHaveTextContent('old');
    await user.click(screen.getByRole('button', { name: 'POS 4482 MKT' }));
    expect(onOpen).toHaveBeenCalledWith(ROWS[1]);
  });

  it('shows only the columns asked for, and its empty state', () => {
    render(<TransactionTable label={c('Transactions')} rows={[]} columns={['date', 'payee', 'amount']} />);
    expect(screen.getAllByRole('columnheader')).toHaveLength(3);
    expect(screen.getByText(t('ui.finance.table.empty.title'))).toBeInTheDocument();
  });
});
