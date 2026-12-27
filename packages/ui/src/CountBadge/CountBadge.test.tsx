import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { IconButton } from '../IconButton/IconButton.tsx';
import { NavAction } from '../NavAction/NavAction.tsx';
import { NavItem } from '../NavItem/NavItem.tsx';
import { CountBadge } from './CountBadge.tsx';

afterEach(cleanup);

describe('CountBadge', () => {
  it('draws the digits for sight and reads a worded description with the count', () => {
    const { container } = render(<CountBadge count={3} />);
    expect(screen.getByText('3')).toHaveAttribute('aria-hidden', 'true');
    expect(container).toHaveTextContent(t('ui.countBadge.unread.other', { count: '3' }));
  });

  it('caps the digits at 99+ but describes the real count', () => {
    const { container } = render(<CountBadge count={120} />);
    expect(screen.getByText(t('ui.countBadge.overflow', { max: '99' }))).toHaveAttribute('aria-hidden', 'true');
    expect(container).toHaveTextContent(t('ui.countBadge.unread.other', { count: '120' }));
  });

  it('takes a custom cap and description', () => {
    const description = t('gallery.countBadge.total', { count: 12 });
    render(<CountBadge count={12} max={9} description={description} />);
    expect(screen.getByText(t('ui.countBadge.overflow', { max: '9' }))).toBeInTheDocument();
    expect(screen.getByText(description)).toBeInTheDocument();
  });

  it('renders nothing for zero or less', () => {
    const { container } = render(
      <>
        <CountBadge count={0} />
        <CountBadge count={-2} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('badges on controls', () => {
  const label = t('gallery.countBadge.messages');

  it('IconButton: the name stays the label; the count is its description', () => {
    render(<IconButton icon="routeChat" label={label} badge={5} tooltip={false} />);
    const button = screen.getByRole('button', { name: label });
    expect(button).toHaveAccessibleDescription(t('ui.countBadge.unread.other', { count: '5' }));
    expect(screen.getByText('5').closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('IconButton: keeps a caller description alongside the count', () => {
    render(
      <>
        <span id="hint">{label}</span>
        <IconButton icon="routeChat" label={label} badge={1} aria-describedby="hint" tooltip={false} />
      </>,
    );
    const button = screen.getByRole('button', { name: label });
    expect(button.getAttribute('aria-describedby')?.split(' ')).toHaveLength(2);
  });

  it('IconButton: no badge, no description and no extra markup', () => {
    render(<IconButton icon="routeChat" label={label} badge={0} tooltip={false} />);
    const button = screen.getByRole('button', { name: label });
    expect(button).not.toHaveAttribute('aria-describedby');
    expect(button.children).toHaveLength(1);
  });

  it('NavAction: describes the button by its count, as a NavItem does', () => {
    render(<NavAction label={label} icon="routeChat" placement="rail" badge={2} />);
    expect(screen.getByRole('button', { name: label })).toHaveAccessibleDescription(
      t('ui.navItem.badge.other', { count: '2' }),
    );
  });

  it('NavItem caps its digits at 99+', () => {
    render(<NavItem to="/chat" icon="routeChat" label={label} current={false} placement="rail" badge={300} />);
    expect(screen.getByText(t('ui.countBadge.overflow', { max: '99' }))).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('link', { name: label })).toHaveAccessibleDescription(
      t('ui.navItem.badge.other', { count: '300' }),
    );
  });
});
