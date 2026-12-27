import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { InvoiceItem } from '../../types.ts';
import { formatMoney } from '../format.ts';
import { InvoiceList } from './InvoiceList.tsx';

afterEach(cleanup);

const usd = { amountMinor: 2000, currency: 'USD' };
const INVOICES: readonly InvoiceItem[] = [
  { id: 'a', number: 'INV-1', issuedAt: '2026-08-10T09:00:00Z', total: usd, status: 'paid' },
  { id: 'b', number: 'INV-2', issuedAt: '2026-09-10T09:00:00Z', total: usd, status: 'open' },
];

describe('InvoiceList', () => {
  it('lists invoices newest first with amount and status in words, and opens one', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<InvoiceList label={t('gallery.billing.invoiceList.label')} invoices={INVOICES} onOpen={onOpen} />);
    const table = screen.getByRole('table', { name: t('gallery.billing.invoiceList.label') });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('INV-2');
    expect(rows[0]).toHaveTextContent(t('ui.invoiceList.status.open'));
    expect(rows[1]).toHaveTextContent(formatMoney(usd));
    await user.click(within(rows[1] as HTMLElement).getByRole('button', { name: t('ui.invoiceList.view') }));
    expect(onOpen).toHaveBeenCalledWith(INVOICES[0]);
  });

  it('shows its empty state without invoices', () => {
    render(<InvoiceList label={t('gallery.billing.invoiceList.label')} invoices={[]} />);
    expect(screen.getByText(t('ui.invoiceList.empty.title'))).toBeInTheDocument();
  });
});
