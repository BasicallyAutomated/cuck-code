import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { budgetLevel, formatAmount } from '../format.ts';
import { BudgetMeter } from './BudgetMeter.tsx';

afterEach(cleanup);

const usd = (amountMinor: number) => ({ amountMinor, currency: 'USD' });
const dining = { id: 'd', name: 'Dining out', icon: 'dining' };

describe('BudgetMeter', () => {
  it('says what is left while under the limit, and exposes a meter', () => {
    render(<BudgetMeter category={dining} spent={usd(10_000)} limit={usd(25_000)} />);
    expect(screen.getByRole('meter', { name: 'Dining out' })).toHaveAttribute(
      'aria-valuetext',
      t('ui.finance.budget.spentOf', { spent: formatAmount(usd(10_000)), limit: formatAmount(usd(25_000)) }),
    );
    expect(screen.getByText(t('ui.finance.budget.left', { amount: formatAmount(usd(15_000)) }))).toBeInTheDocument();
  });

  it('says "Nearly spent" in words from warnAt', () => {
    render(<BudgetMeter category={dining} spent={usd(22_000)} limit={usd(25_000)} />);
    expect(screen.getByText(t('ui.finance.budget.nearly'))).toBeInTheDocument();
  });

  it('says how much it is over, never by colour alone', () => {
    const { container } = render(<BudgetMeter category={dining} spent={usd(28_000)} limit={usd(25_000)} />);
    expect(screen.getByText(t('ui.finance.budget.over', { amount: formatAmount(usd(3_000)) }))).toBeInTheDocument();
    expect(container.querySelector('[data-ui="budget-meter"]')).toHaveAttribute('data-level', 'over');
  });

  it('levels: ok, warning from the threshold, over past the limit', () => {
    expect(budgetLevel(50, 100)).toBe('ok');
    expect(budgetLevel(85, 100)).toBe('warning');
    expect(budgetLevel(100, 100)).toBe('warning');
    expect(budgetLevel(101, 100)).toBe('over');
    expect(budgetLevel(60, 100, 0.5)).toBe('warning');
  });
});
