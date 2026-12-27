import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { GoalCard } from './GoalCard.tsx';

afterEach(cleanup);

const usd = (amountMinor: number) => ({ amountMinor, currency: 'USD' });

describe('GoalCard', () => {
  it('shows saved against the target as a meter, and the target date', () => {
    render(<GoalCard name="Emergency fund" saved={usd(640_000)} target={usd(1_000_000)} targetDate="2027-06-12" />);
    expect(screen.getByRole('heading', { name: 'Emergency fund' })).toBeInTheDocument();
    const meter = screen.getByRole('meter', { name: t('ui.finance.goal.saved') });
    expect(meter).toHaveAttribute('aria-valuenow', '6400');
    expect(meter).toHaveAttribute('aria-valuemax', '10000');
    expect(screen.getByText(/2027/)).toBeInTheDocument();
    expect(screen.queryByText(t('ui.finance.goal.reached'))).not.toBeInTheDocument();
  });

  it('says "Reached" in words once the target is met', () => {
    render(<GoalCard name="New laptop" saved={usd(180_000)} target={usd(180_000)} />);
    expect(screen.getByText(t('ui.finance.goal.reached'))).toBeInTheDocument();
  });
});
