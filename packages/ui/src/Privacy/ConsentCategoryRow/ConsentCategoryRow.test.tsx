import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ConsentCategory } from '../../types.ts';
import { ConsentCategoryRow } from './ConsentCategoryRow.tsx';

afterEach(cleanup);

const optional: ConsentCategory = {
  id: 'analytics',
  title: t('gallery.privacy.category.analytics.title'),
  description: t('gallery.privacy.category.analytics.description'),
};

describe('ConsentCategoryRow', () => {
  it('an optional category: a switch named by its title, described, off until granted', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ConsentCategoryRow category={optional} granted={false} onChange={onChange} />);
    const toggle = screen.getByRole('switch', { name: optional.title });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(new RegExp(optional.description));
    await user.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('a required category: no switch, an "Always on" badge', () => {
    render(<ConsentCategoryRow category={{ ...optional, required: true }} granted onChange={vi.fn()} />);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText(t('ui.consentCategoryRow.alwaysOn'))).toBeInTheDocument();
  });

  it('a locked category: off and disabled whatever `granted` says, with the reason', () => {
    render(
      <ConsentCategoryRow
        category={{ ...optional, lockedReason: t('gallery.privacy.category.gpc') }}
        granted
        onChange={vi.fn()}
      />,
    );
    const toggle = screen.getByRole('switch', { name: optional.title });
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
    expect(screen.getByText(t('gallery.privacy.category.gpc'))).toBeInTheDocument();
  });
});
