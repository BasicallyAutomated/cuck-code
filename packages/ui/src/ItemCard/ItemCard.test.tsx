import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ItemCard } from './ItemCard.tsx';

afterEach(cleanup);

describe('ItemCard', () => {
  it('composes the header, description, facts and named actions', async () => {
    const check = vi.fn();
    render(
      <ItemCard
        title="Linear"
        description={t('gallery.agents.sample.linearDescription')}
        icon="connector"
        status={{ tone: 'success', label: t('gallery.agents.sample.connected') }}
        meta={[{ id: 'tools', label: t('gallery.agents.sample.tools') }]}
        actionsLabel={t('gallery.agents.sample.actionsFor', { name: 'Linear' })}
        actions={[{ id: 'check', label: t('gallery.agents.sample.check'), onSelect: check }]}
      />,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Linear' })).toBeInTheDocument();
    expect(screen.getByText(t('gallery.agents.sample.linearDescription'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.agents.sample.connected'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.agents.sample.tools'))).toBeInTheDocument();
    const bar = screen.getByRole('group', { name: t('gallery.agents.sample.actionsFor', { name: 'Linear' }) });
    await userEvent.setup().click(within(bar).getByRole('button', { name: t('gallery.agents.sample.check') }));
    expect(check).toHaveBeenCalledOnce();
  });

  it('moves a status with progress under the facts as a bar', () => {
    render(
      <ItemCard
        title="Handbook"
        status={{ tone: 'accent', label: t('gallery.agents.sample.indexing'), progress: 0.65 }}
      />,
    );
    expect(screen.getByRole('progressbar', { name: t('gallery.agents.sample.indexing') })).toBeInTheDocument();
  });

  it('inline and outlined: a named group, a text title, a button described by it and a link action', () => {
    render(
      <MemoryRouter>
        <ItemCard
          layout="inline"
          variant="outline"
          icon="routeApps"
          title="Habits"
          titleId="habits-title"
          headingLevel={null}
          badges={<span>New</span>}
          label={t('ui.appCard.label.created', { title: 'Habits' })}
          actions={[
            { id: 'open', label: t('ui.appCard.open'), onSelect: vi.fn(), describedBy: 'habits-title' },
            { id: 'apps', label: t('chat.apps.openInApps'), to: '/apps/a-1' },
          ]}
        />
      </MemoryRouter>,
    );
    const card = screen.getByRole('group', { name: t('ui.appCard.label.created', { title: 'Habits' }) });
    expect(within(card).queryByRole('heading')).toBeNull();
    expect(card).toHaveTextContent('New');
    expect(within(card).getByRole('button', { name: t('ui.appCard.open') })).toHaveAccessibleDescription('Habits');
    expect(within(card).getByRole('link', { name: t('chat.apps.openInApps') })).toHaveAttribute('href', '/apps/a-1');
  });

  it('without actions there is no action bar', () => {
    render(<ItemCard icon="document" title="Notes" />);
    expect(document.querySelector('[data-ui="action-bar"]')).toBeNull();
  });
});
