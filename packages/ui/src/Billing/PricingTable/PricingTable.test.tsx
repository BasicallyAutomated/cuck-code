import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { PricingPlan } from '../../types.ts';
import { PricingTable } from './PricingTable.tsx';

afterEach(cleanup);

const usd = (amountMinor: number) => ({ amountMinor, currency: 'USD' });
const PLANS: readonly PricingPlan[] = [
  { id: 'free', name: 'Free', description: 'Try it.', price: null, highlights: [] },
  { id: 'plus', name: 'Plus', description: 'Work.', price: { month: usd(2000), year: usd(19200) }, highlights: [] },
];

describe('PricingTable', () => {
  it('lists one card per plan with the actions the caller gives, and marks the current plan', async () => {
    const user = userEvent.setup();
    const choose = vi.fn();
    render(
      <PricingTable
        label={t('gallery.billing.pricingTable.label')}
        plans={PLANS}
        interval="month"
        currentPlanId="free"
        actionsFor={(plan) => [
          {
            id: 'choose',
            label: t('gallery.billing.pricingTable.choose'),
            onSelect: () => {
              choose(plan.id);
            },
          },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.billing.pricingTable.label') });
    const cards = within(list).getAllByRole('article');
    expect(cards.map((card) => card.getAttribute('aria-labelledby') !== null)).toEqual([true, true]);
    expect(within(cards[0] as HTMLElement).getByText(t('ui.planCard.current'))).toBeInTheDocument();
    await user.click(within(cards[1] as HTMLElement).getByRole('button'));
    expect(choose).toHaveBeenCalledWith('plus');
    // No switch without onIntervalChange.
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('offers Monthly / Yearly when the caller handles it', async () => {
    const user = userEvent.setup();
    const onIntervalChange = vi.fn();
    render(
      <PricingTable
        label={t('gallery.billing.pricingTable.label')}
        plans={PLANS}
        interval="month"
        onIntervalChange={onIntervalChange}
        actionsFor={() => []}
      />,
    );
    await user.click(screen.getByText(t('ui.pricingTable.interval.year')));
    expect(onIntervalChange).toHaveBeenCalledWith('year');
  });
});
