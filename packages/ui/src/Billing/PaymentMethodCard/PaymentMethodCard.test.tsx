import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PaymentMethodCard } from './PaymentMethodCard.tsx';

afterEach(cleanup);

describe('PaymentMethodCard', () => {
  it('names the card by brand and last four digits, with its expiry and actions', () => {
    render(
      <PaymentMethodCard
        method={{ brand: 'visa', last4: '4242', expMonth: 8, expYear: 2028 }}
        actions={[{ id: 'update', label: t('gallery.billing.paymentMethodCard.update'), onSelect: vi.fn() }]}
      />,
    );
    expect(screen.getByRole('region', { name: t('ui.paymentMethod.title') })).toBeInTheDocument();
    expect(screen.getByText(t('ui.paymentMethod.card', { brand: 'Visa', last4: '4242' }))).toBeInTheDocument();
    expect(screen.getByText(t('ui.paymentMethod.expires', { month: '08', year: '2028' }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('gallery.billing.paymentMethodCard.update') })).toBeInTheDocument();
  });

  it('says when there is none', () => {
    render(<PaymentMethodCard method={null} />);
    expect(screen.getByText(t('ui.paymentMethod.none'))).toBeInTheDocument();
  });
});
