import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { convertMoney, formatAmount, moneyToNumber, numberToMinor } from '../format.ts';
import { MoneyText } from './MoneyText.tsx';

afterEach(cleanup);

const usd = (amountMinor: number) => ({ amountMinor, currency: 'USD' });

describe('MoneyText', () => {
  it('writes every minor digit, no sign by default', () => {
    render(<MoneyText value={usd(120_450)} />);
    expect(screen.getByText(formatAmount(usd(120_450)))).toBeInTheDocument();
    expect(formatAmount(usd(120_450))).toMatch(/1,204\.50/);
  });

  it('writes the sign out when signed: money in and out never rely on colour', () => {
    const { container } = render(
      <>
        <MoneyText value={usd(4_000)} variant="signed" />
        <MoneyText value={usd(-4_000)} variant="signed" />
        <MoneyText value={usd(0)} variant="signed" />
      </>,
    );
    const amounts = [...container.querySelectorAll('[data-direction]')];
    expect(amounts.map((each) => each.getAttribute('data-direction'))).toEqual(['in', 'out', 'none']);
    expect(amounts[0]?.textContent).toMatch(/^\+/);
    expect(amounts[1]?.textContent).toMatch(/^-/);
    expect(amounts[2]?.textContent).not.toMatch(/^[+-]/);
  });

  it('adds the converted value, said as "about" for screen readers', () => {
    render(<MoneyText value={{ amountMinor: 150_000, currency: 'EUR' }} converted={usd(163_043)} />);
    expect(screen.getByText(/about/)).toHaveTextContent(formatAmount(usd(163_043)));
  });

  it('skips a converted value in the same currency', () => {
    const { container } = render(<MoneyText value={usd(100)} converted={usd(100)} />);
    expect(container.textContent).toBe(formatAmount(usd(100)));
  });
});

describe('finance format helpers', () => {
  it('moves between minor units and numbers by the currency’s digits', () => {
    expect(moneyToNumber(usd(1_999))).toBe(19.99);
    expect(numberToMinor(19.99, 'USD')).toBe(1_999);
    expect(numberToMinor(500, 'JPY')).toBe(500);
  });

  it('converts through the base currency for display, or answers null without a rate', () => {
    const rates = [
      { currency: 'USD', perBase: 1 },
      { currency: 'EUR', perBase: 0.92 },
    ];
    expect(convertMoney(usd(10_000), 'EUR', rates)).toEqual({ amountMinor: 9_200, currency: 'EUR' });
    expect(convertMoney(usd(10_000), 'GBP', rates)).toBeNull();
  });
});
