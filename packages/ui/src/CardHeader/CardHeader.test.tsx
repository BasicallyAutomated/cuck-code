import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Badge } from '../Badge/Badge.tsx';
import { CardHeader } from './CardHeader.tsx';

afterEach(cleanup);

describe('CardHeader', () => {
  it('renders the title as a heading at its level, with eyebrow, subtitle and badges', () => {
    render(
      <CardHeader
        headingLevel={4}
        titleId="head"
        eyebrow={t('gallery.cards.cardHeader.eyebrow')}
        title={t('gallery.cards.cardHeader.title')}
        subtitle={t('gallery.cards.cardHeader.subtitle')}
        badges={<Badge>{t('gallery.cards.cardHeader.badge')}</Badge>}
      />,
    );
    const heading = screen.getByRole('heading', { level: 4, name: t('gallery.cards.cardHeader.title') });
    expect(heading).toHaveAttribute('id', 'head');
    expect(screen.getByText(t('gallery.cards.cardHeader.eyebrow'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.cards.cardHeader.subtitle'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.cards.cardHeader.badge'))).toBeInTheDocument();
  });

  it('shows the status word; with a null level the title is text, not a heading', () => {
    render(
      <CardHeader
        title="Linear"
        headingLevel={null}
        icon="connector"
        status={{ tone: 'success', label: t('gallery.agents.sample.connected') }}
      />,
    );
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByText('Linear')).toBeInTheDocument();
    expect(screen.getByText(t('gallery.agents.sample.connected'))).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('makes the title a described button inside the heading with onOpen', async () => {
    const open = vi.fn();
    render(<CardHeader title="Linear" onOpen={open} openLabel={t('gallery.agents.sample.open')} />);
    const button = screen.getByRole('button', { name: 'Linear' });
    expect(button).toHaveAccessibleDescription(t('gallery.agents.sample.open'));
    expect(screen.getByRole('heading', { level: 3 })).toContainElement(button);
    await userEvent.setup().click(button);
    expect(open).toHaveBeenCalledOnce();
  });
});
