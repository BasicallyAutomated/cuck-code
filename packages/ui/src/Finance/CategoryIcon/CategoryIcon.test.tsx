import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CATEGORY_ICONS, categoryIconName } from '../format.ts';
import { CategoryIcon } from './CategoryIcon.tsx';

afterEach(cleanup);

describe('CategoryIcon', () => {
  it('is decorative', () => {
    const { container } = render(<CategoryIcon icon="groceries" />);
    expect(container.querySelector('[data-ui="icon-tile"]')).toHaveAttribute('aria-hidden', 'true');
  });

  it('maps each registry key, and falls back to `other` for an unknown key or none', () => {
    expect(categoryIconName('groceries')).toBe(CATEGORY_ICONS['groceries']);
    expect(categoryIconName('no-such-key')).toBe('categoryOther');
    expect(categoryIconName(null)).toBe('categoryOther');
  });
});
