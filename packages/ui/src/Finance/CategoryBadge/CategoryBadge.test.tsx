import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { CategoryBadge } from './CategoryBadge.tsx';

afterEach(cleanup);

describe('CategoryBadge', () => {
  it('shows the category’s name', () => {
    render(<CategoryBadge category={{ id: 'g', name: 'Groceries', icon: 'groceries' }} />);
    expect(screen.getByText('Groceries')).toBeInTheDocument();
  });

  it('says "Uncategorised" in words without a category', () => {
    render(<CategoryBadge category={null} />);
    expect(screen.getByText(t('ui.finance.category.none'))).toBeInTheDocument();
  });
});
