import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { RowList } from '../../RowList/RowList.tsx';
import { formatAmount } from '../format.ts';
import { RecurringRow } from './RecurringRow.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

describe('RecurringRow', () => {
  it('shows the payee, the kind, how often, when next and the signed amount', () => {
    render(
      <RowList label={c('Recurring')}>
        <RecurringRow
          payee="Streamly"
          category={{ id: 's', name: 'Subscriptions', icon: 'subscriptions' }}
          amount={{ amountMinor: -1_549, currency: 'USD' }}
          cadenceLabel={c('Monthly')}
          dueDate="2026-10-21"
          badge={{ id: 'kind', label: c('Subscription') }}
        />
      </RowList>,
    );
    const row = screen.getAllByRole('listitem')[0] as HTMLElement;
    expect(row).toHaveTextContent('Streamly');
    expect(row).toHaveTextContent('Subscription');
    expect(row).toHaveTextContent('Monthly');
    expect(row).toHaveTextContent('Oct 21, 2026');
    expect(row).toHaveTextContent(formatAmount({ amountMinor: -1_549, currency: 'USD' }, { signed: true }));
  });
});
