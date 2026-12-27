import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { TransactionRowData } from '../../types.ts';
import { TransactionPayee } from './TransactionPayee.tsx';

afterEach(cleanup);

const row: TransactionRowData = {
  id: 't',
  date: '2026-10-12',
  payee: 'Luna Café',
  amount: { amountMinor: -1_480, currency: 'USD' },
  category: { id: 'd', name: 'Dining out', icon: 'dining' },
};

describe('TransactionPayee', () => {
  it('shows the payee as text without onOpen', () => {
    render(<TransactionPayee transaction={row} />);
    expect(screen.getByText('Luna Café')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says its facts in words: pending, split, notes, receipts', () => {
    render(
      <TransactionPayee
        transaction={{
          ...row,
          pending: true,
          hasNotes: true,
          receiptCount: 2,
          splits: [{ id: 'g', name: 'Groceries', icon: 'groceries' }],
        }}
      />,
    );
    expect(screen.getByText(t('ui.finance.transaction.pending'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.finance.transaction.split'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.finance.transaction.notes'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.finance.transaction.receipts.other', { count: '2' }))).toBeInTheDocument();
  });

  it('opens the transaction from its payee button', async () => {
    const onOpen = vi.fn();
    render(<TransactionPayee transaction={row} onOpen={onOpen} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Luna Café' }));
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
