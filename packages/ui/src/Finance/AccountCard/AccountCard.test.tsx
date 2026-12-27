import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { formatAmount } from '../format.ts';
import { AccountCard } from './AccountCard.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

describe('AccountCard', () => {
  it('shows the name as its heading, the kind, the balance, badges, status and actions', () => {
    const onSync = vi.fn();
    render(
      <AccountCard
        name="Everyday checking"
        kindLabel={c('Checking')}
        balance={{ amountMinor: 482_210, currency: 'USD' }}
        badges={[{ id: 'linked', label: c('Linked') }]}
        status={{ tone: 'success', label: c('Synced') }}
        actions={[{ id: 'sync', label: c('Sync now'), onSelect: onSync }]}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Everyday checking' })).toBeInTheDocument();
    expect(screen.getByText('Checking')).toBeInTheDocument();
    expect(screen.getByText(formatAmount({ amountMinor: 482_210, currency: 'USD' }))).toBeInTheDocument();
    expect(screen.getByText('Linked')).toBeInTheDocument();
    expect(screen.getByText('Synced')).toBeInTheDocument();
    screen.getByRole('button', { name: 'Sync now' }).click();
    expect(onSync).toHaveBeenCalledOnce();
  });

  it('shows a foreign balance’s converted value', () => {
    render(
      <AccountCard
        name="Euro account"
        kindLabel={c('Checking')}
        balance={{ amountMinor: 100_000, currency: 'EUR' }}
        converted={{ amountMinor: 108_700, currency: 'USD' }}
      />,
    );
    expect(screen.getByText(/about/)).toHaveTextContent(formatAmount({ amountMinor: 108_700, currency: 'USD' }));
  });
});
