import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AppCard } from './AppCard.tsx';

afterEach(cleanup);

describe('AppCard', () => {
  it('is a group named by what the reply did and the title, with the summary', () => {
    render(<AppCard title="Habit tracker" action="created" summary="Log and chart." onOpen={vi.fn()} />);
    const card = screen.getByRole('group', { name: t('ui.appCard.label.created', { title: 'Habit tracker' }) });
    expect(card).toHaveTextContent(t('ui.appCard.action.created'));
    expect(card).toHaveTextContent('Log and chart.');
  });

  it('Updated, Untitled, Open (described by the title, with its ref) and the optional link', async () => {
    const onOpen = vi.fn();
    const ref = createRef<HTMLButtonElement>();
    render(
      <MemoryRouter>
        <AppCard
          title=" "
          action="updated"
          onOpen={onOpen}
          openRef={ref}
          link={{ to: '/apps/a', label: t('ui.appTile.code') }}
        />
      </MemoryRouter>,
    );
    const untitled = t('ui.appCard.untitled');
    expect(screen.getByRole('group', { name: t('ui.appCard.label.updated', { title: untitled }) })).toBeVisible();
    const open = screen.getByRole('button', { name: t('ui.appCard.open') });
    expect(open).toHaveAccessibleDescription(untitled);
    expect(ref.current).toBe(open);
    await userEvent.click(open);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: t('ui.appTile.code') })).toHaveAttribute('href', '/apps/a');
  });
});
