import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCALE, t } from '../../../../../src/copy/index.ts';
import { formatMoney } from '../format.ts';
import { PriceTag } from './PriceTag.tsx';

afterEach(cleanup);

describe('PriceTag', () => {
  it('writes the amount in the locale, whole amounts without decimals, then the interval', () => {
    render(<PriceTag value={{ amountMinor: 2000, currency: 'USD' }} per="month" />);
    const whole = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
    expect(screen.getByText(whole.format(20))).toBeInTheDocument();
    expect(screen.getByText(t('ui.priceTag.per.month'))).toBeInTheDocument();
  });

  it('keeps cents when there are some, and reads "Free" for no price', () => {
    expect(formatMoney({ amountMinor: 1999, currency: 'USD' })).toBe(
      new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD' }).format(19.99),
    );
    render(<PriceTag value={null} per="month" />);
    expect(screen.getByText(t('ui.priceTag.free'))).toBeInTheDocument();
    expect(screen.queryByText(t('ui.priceTag.per.month'))).toBeNull();
  });
});
