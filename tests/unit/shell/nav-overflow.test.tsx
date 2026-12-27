/**
 * Compact nav overflow: with more nav features than COMPACT_NAV_MAX_TABS, the bottom bar keeps the highest-priority
 * ones and a "More" tab opens a sheet listing the rest (aria-current on the current page); following a link closes
 * it. The rail (medium/expanded) always lists every destination. Eight synthetic destinations stand in for features.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NavEntry } from '../../../src/app/features/derive.ts';
import { AppShell } from '../../../src/app/shell/AppShell.tsx';
import { ShellHeader } from '../../../src/app/shell/index.ts';
import type { PageId, PageRouteHandle } from '../../../src/app/shell/route-handle.ts';
import { t, type PlainCopyKey } from '../../../src/copy/index.ts';
import type { LayoutClass } from '../../../src/lib/layout.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from './harness.tsx';

// The rail's links are the nav destinations only: the approvals inbox (`approvals.inbox`) would add one at its foot
// (tests/unit/features/approvals/capabilities-off.test.tsx covers that).
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { approvals: { inbox: false } }),
);

/**
 * Eight destinations; titles reuse always-present shell catalog keys (distinct texts, never a removable feature's),
 * priorities are not in nav order.
 */
const TITLES: readonly PlainCopyKey[] = [
  'shell.routes.chat',
  'shell.routes.settings',
  'shell.routes.gallery',
  'shell.notFound.title',
  'shell.notFound.heading',
  'shell.pageError.title',
  'shell.loadingPage',
  'shell.back',
];
const PRIORITIES = [10, 80, 30, 70, 20, 60, 40, 50];

const EIGHT: readonly NavEntry[] = TITLES.map((titleKey, index) => ({
  id: `f${String(index + 1)}`,
  to: `/f${String(index + 1)}`,
  icon: 'collection',
  titleKey,
  navPriority: PRIORITIES[index] ?? 0,
  end: false,
  secondary: false,
}));

const title = (index: number): string => t(TITLES[index] ?? 'shell.routes.gallery');

function routesFor(entries: readonly NavEntry[], maxTabs: number): RouteObject[] {
  return [
    {
      id: 'root',
      path: '/',
      element: <AppShell navEntries={entries} maxTabs={maxTabs} />,
      children: entries.map((entry) => {
        const handle: PageRouteHandle = { pageId: entry.id as PageId, titleKey: entry.titleKey };
        return {
          id: entry.id,
          path: entry.to.slice(1),
          handle,
          Component: () => <ShellHeader title={t(entry.titleKey)} />,
        };
      }),
    },
  ];
}

function setup(layout: LayoutClass, entries: readonly NavEntry[], path: string, maxTabs = 5) {
  const services = createTestServices();
  const controller = createFakeLayoutController(layout);
  return renderRoutes(routesFor(entries, maxTabs), { services, layout: controller, initialEntries: [path] });
}

const nav = (): HTMLElement => screen.getByRole('navigation', { name: t('shell.primaryNav') });
const moreButton = (): HTMLElement => within(nav()).getByRole('button', { name: t('shell.navMore.label') });

afterEach(() => {
  cleanup();
});

describe('compact bottom tabs overflow', () => {
  it('up to the limit: every destination is a tab, no More', async () => {
    setup('compact', EIGHT.slice(0, 5), '/f1');
    await screen.findByRole('heading', { level: 1, name: title(0) });
    expect(
      within(nav())
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([0, 1, 2, 3, 4].map(title));
    expect(within(nav()).queryByRole('button', { name: t('shell.navMore.label') })).toBeNull();
  });

  it('over the limit: the four highest-priority tabs in nav order, then More', async () => {
    setup('compact', EIGHT, '/f1');
    await screen.findByRole('heading', { level: 1, name: title(0) });
    const links = within(nav()).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([1, 3, 5, 7].map(title));
    const items = within(nav()).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items.at(-1)).toContainElement(moreButton());
    expect(moreButton()).toHaveAttribute('aria-haspopup', 'dialog');
    expect(moreButton()).toHaveAttribute('aria-expanded', 'false');
    // The current page (f1) is in the overflow: no tab in the bar is the current page, More holds it.
    expect(links.filter((link) => link.getAttribute('aria-current') === 'page')).toEqual([]);
    expect(moreButton()).toHaveAttribute('aria-current', 'true');
  });

  it('More is current only while the current page is one of its entries', async () => {
    const { router } = setup('compact', EIGHT, '/f1');
    await screen.findByRole('heading', { level: 1, name: title(0) });
    expect(moreButton()).toHaveAttribute('aria-current', 'true');

    // f2 has its own tab: that tab is the current page and More is not current.
    await act(() => router.navigate('/f2'));
    await screen.findByRole('heading', { level: 1, name: title(1) });
    expect(moreButton()).not.toHaveAttribute('aria-current');
    expect(within(nav()).getByRole('link', { name: title(1) })).toHaveAttribute('aria-current', 'page');

    await act(() => router.navigate('/f3'));
    await screen.findByRole('heading', { level: 1, name: title(2) });
    expect(moreButton()).toHaveAttribute('aria-current', 'true');
  });

  it('More opens a sheet listing the rest, the current page marked; following a link navigates and closes it', async () => {
    const user = userEvent.setup();
    const { router } = setup('compact', EIGHT, '/f1');
    await screen.findByRole('heading', { level: 1, name: title(0) });
    const more = moreButton();
    await user.click(more);

    const sheet = await screen.findByRole('dialog', { name: t('shell.navMore.title') });
    // (The modal sheet hides the bar from the accessibility tree, so the button is held from before.)
    expect(more).toHaveAttribute('aria-expanded', 'true');
    const links = within(sheet).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([0, 2, 4, 6].map(title));
    expect(
      links.filter((link) => link.getAttribute('aria-current') === 'page').map((link) => link.textContent),
    ).toEqual([title(0)]);

    await user.click(within(sheet).getByRole('link', { name: title(4) }));
    expect(router.state.location.pathname).toBe('/f5');
    await screen.findByRole('heading', { level: 1, name: title(4) });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('shell.navMore.title') })).toBeNull();
    });
    expect(moreButton()).toHaveAttribute('aria-expanded', 'false');

    // A tab in the bar navigates as usual; reopening More shows the new current page.
    await act(() => router.navigate('/f3'));
    await user.click(moreButton());
    const again = await screen.findByRole('dialog', { name: t('shell.navMore.title') });
    expect(within(again).getByRole('link', { name: title(2) })).toHaveAttribute('aria-current', 'page');
  });

  it.each<LayoutClass>(['medium', 'expanded'])('%s: the rail lists every destination, no More', async (layout) => {
    setup(layout, EIGHT, '/f2');
    await screen.findByRole('heading', { level: 1, name: title(1) });
    expect(
      within(nav())
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(EIGHT.map((_, index) => title(index)));
    expect(within(nav()).queryByRole('button', { name: t('shell.navMore.label') })).toBeNull();
  });
});
