import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { PricingPlan } from '../../types.ts';
import { formatMoney } from '../format.ts';
import { PlanCard } from './PlanCard.tsx';

afterEach(cleanup);

const plan: PricingPlan = {
  id: 'plus',
  name: 'Plus',
  description: 'For everyday work.',
  price: { month: { amountMinor: 2000, currency: 'USD' }, year: null },
  highlights: ['1,000 messages a month'],
  recommended: true,
};

describe('PlanCard', () => {
  it('is an article named by the plan, with its price, highlights, badge and actions', () => {
    render(
      <PlanCard
        plan={plan}
        interval="month"
        actions={[{ id: 'go', label: t('gallery.billing.planCard.choose'), onSelect: vi.fn() }]}
      />,
    );
    expect(screen.getByRole('article', { name: 'Plus' })).toBeInTheDocument();
    expect(screen.getByText(formatMoney({ amountMinor: 2000, currency: 'USD' }))).toBeInTheDocument();
    expect(screen.getByRole('list', { name: t('ui.planCard.includes', { plan: 'Plus' }) })).toBeInTheDocument();
    expect(screen.getByText(t('ui.planCard.recommended'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('gallery.billing.planCard.choose') })).toBeInTheDocument();
  });

  it('says "Current plan" for the current one, and shows no price for an interval it is not sold in', () => {
    render(<PlanCard plan={plan} interval="year" current />);
    expect(screen.getByText(t('ui.planCard.current'))).toBeInTheDocument();
    expect(screen.queryByText(formatMoney({ amountMinor: 2000, currency: 'USD' }))).toBeNull();
  });
});
