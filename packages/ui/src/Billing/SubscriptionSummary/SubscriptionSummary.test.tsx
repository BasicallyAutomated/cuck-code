import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { SubscriptionSummary } from './SubscriptionSummary.tsx';

afterEach(cleanup);

describe('SubscriptionSummary', () => {
  it('shows the plan, its status in words, the caption and actions', () => {
    render(
      <SubscriptionSummary
        planName="Plus"
        status="past_due"
        price={{ amountMinor: 2000, currency: 'USD' }}
        interval="month"
        caption={t('gallery.billing.subscriptionSummary.renews')}
        actions={[{ id: 'change', label: t('gallery.billing.subscriptionSummary.change'), onSelect: vi.fn() }]}
      />,
    );
    expect(screen.getByRole('region', { name: 'Plus' })).toBeInTheDocument();
    expect(screen.getByText(t('ui.subscription.status.past_due'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.priceTag.per.month'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.billing.subscriptionSummary.renews'))).toBeInTheDocument();
  });

  it('reads "Free" for a plan without a price', () => {
    render(<SubscriptionSummary planName="Starter" status="active" price={null} interval={null} />);
    expect(screen.getByText(t('ui.priceTag.free'))).toBeInTheDocument();
  });
});
