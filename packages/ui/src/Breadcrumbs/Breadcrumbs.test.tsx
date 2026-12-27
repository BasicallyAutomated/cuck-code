import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { paths } from '../../../../src/app/route-paths.ts';
import { t } from '../../../../src/copy/index.ts';
import type { BreadcrumbItem } from '../types.ts';
import { Breadcrumbs } from './Breadcrumbs.tsx';

afterEach(cleanup);

const TRAIL: readonly BreadcrumbItem[] = [
  { id: 'files', label: t('gallery.breadcrumbs.files'), to: paths.route('gallery') },
  { id: 'projects', label: t('gallery.breadcrumbs.projects'), to: paths.route('gallery') },
  { id: 'launch', label: t('gallery.breadcrumbs.launch'), to: paths.route('settings') },
  { id: 'assets', label: t('gallery.breadcrumbs.assets'), to: paths.route('gallery') },
  { id: 'hero', label: t('gallery.breadcrumbs.hero') },
];

function Where() {
  return <p role="status">{useLocation().pathname}</p>;
}

describe('Breadcrumbs', () => {
  it('is a named nav of an ordered list; links up the trail, the current page plain and marked', () => {
    render(<Breadcrumbs items={TRAIL.slice(0, 3)} />);
    const nav = screen.getByRole('navigation', { name: t('ui.breadcrumbs.label') });
    const list = within(nav).getByRole('list');
    expect(list.tagName).toBe('OL');
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([t('gallery.breadcrumbs.files'), t('gallery.breadcrumbs.projects')]);
    const current = within(nav).getByText(t('gallery.breadcrumbs.launch'));
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current.closest('a')).toBeNull();
  });

  it('a long trail also renders the "…" menu of its middle steps, which navigates (shown on compact by CSS)', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/start']}>
        <Breadcrumbs items={TRAIL} />
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: t('ui.breadcrumbs.more') }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([t('gallery.breadcrumbs.projects'), t('gallery.breadcrumbs.launch')]);
    await user.click(within(menu).getByRole('menuitem', { name: t('gallery.breadcrumbs.launch') }));
    expect(screen.getByRole('status')).toHaveTextContent(paths.route('settings'));
  });

  it('a short trail has no "…" menu', () => {
    render(
      <MemoryRouter>
        <Breadcrumbs items={TRAIL.slice(0, 3)} label={t('gallery.breadcrumbs.caption')} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('navigation', { name: t('gallery.breadcrumbs.caption') })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
