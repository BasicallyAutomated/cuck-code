import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { AppTile } from './AppTile.tsx';

afterEach(cleanup);

describe('AppTile', () => {
  it('a heading linking to the app, its description and meta, badges and its actions', async () => {
    const onSelect = vi.fn();
    render(
      <MemoryRouter>
        <ul>
          <AppTile
            title="Habits"
            description="Daily log"
            kind="code"
            to="/apps/a-1"
            meta={t('ui.appTile.code')}
            shared
            actions={[{ id: 'edit', label: t('ui.apps.builder.add'), onSelect }]}
          />
        </ul>
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Habits' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Habits' })).toHaveAttribute('href', '/apps/a-1');
    expect(screen.getByText('Daily log')).toBeVisible();
    expect(screen.getByText(t('ui.appTile.shared'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: t('ui.appTile.actions', { title: 'Habits' }) }));
    await userEvent.click(await screen.findByRole('menuitem', { name: t('ui.apps.builder.add') }));
    expect(onSelect).toHaveBeenCalled();
  });

  it('an untitled block app: the catalog title, no badges, no menu', () => {
    render(
      <MemoryRouter>
        <ul>
          <AppTile title=" " kind="blocks" to="/apps/a-2" />
        </ul>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: t('ui.appTile.untitled') })).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
