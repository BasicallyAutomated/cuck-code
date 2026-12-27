import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { NavItem } from './NavItem.tsx';

afterEach(cleanup);

const label = t('gallery.navigation.rail');

describe('NavItem badge', () => {
  it('keeps the destination as the name and exposes the count as a described, worded description', () => {
    render(<NavItem to="/chat" icon="routeChat" label={label} current={false} placement="rail" badge={3} />);
    const link = screen.getByRole('link', { name: label });
    expect(link).toHaveAccessibleDescription(t('ui.navItem.badge.other', { count: '3' }));
    // The visible digits are decoration for assistive technology (the description says what they count).
    expect(screen.getByText('3')).toHaveAttribute('aria-hidden', 'true');
  });

  it('uses the singular form for one', () => {
    render(<NavItem to="/chat" icon="routeChat" label={label} current placement="drawer" badge={1} />);
    expect(screen.getByRole('link', { name: label })).toHaveAccessibleDescription(
      t('ui.navItem.badge.one', { count: '1' }),
    );
  });

  it('has no description without a positive count', () => {
    render(<NavItem to="/chat" icon="routeChat" label={label} current={false} placement="tabs" badge={0} />);
    const link = screen.getByRole('link', { name: label });
    expect(link).not.toHaveAttribute('aria-describedby');
    expect(link).toHaveAccessibleDescription('');
  });
});
