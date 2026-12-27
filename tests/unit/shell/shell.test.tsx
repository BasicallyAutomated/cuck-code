/**
 * AppShell behaviour: landmarks and nav per layout, RouteFocus rules, the document title, the skip control,
 * ShellSidebar placement per layout (without remounting its content) and drawer focus return.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ComponentType } from 'react';
import { useNavigate, useParams, type RouteObject } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMPACT_NAV_MAX_TABS } from '../../../config/features.ts';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { railNav, splitCompactNav, type NavEntry } from '../../../src/app/features/derive.ts';
import { APP_FEATURES } from '../../../src/app/features/registry.ts';
import { paths, ROUTE_SEGMENTS } from '../../../src/app/routes.ts';
import { AppShell } from '../../../src/app/shell/AppShell.tsx';
import { PageFallback } from '../../../src/app/shell/PageFallback.tsx';
import { ShellHeader, ShellSidebar, useShellLayout } from '../../../src/app/shell/index.ts';
import type { PageId, PageRouteHandle } from '../../../src/app/shell/route-handle.ts';
import { t, type CopyText, type PlainCopyKey } from '../../../src/copy/index.ts';
import type { LayoutClass } from '../../../src/lib/layout.ts';
import { Button } from '@cuckcode/ui';
import { createFakeLayoutController, createTestServices, renderRoutes } from './harness.tsx';

// The rail's links are the nav destinations only: the approvals inbox (`approvals.inbox`) would add one at its foot
// (tests/unit/features/approvals/capabilities-off.test.tsx covers that).
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { approvals: { inbox: false } }),
);

const SIDEBAR_LABEL = 'Conversations' as CopyText;
const SIDEBAR_ACTION = 'Close from inside' as CopyText;
const PAGE_ACTION = 'Page action' as CopyText;
const CHOOSE_OTHER = 'Open conversation b' as CopyText;

/**
 * A plain page with a tab: the first enabled nav feature other than chat (config/features.ts), so the test never
 * names a feature that could be removed. A chat-only app has none, so the test adds a stand-in tab of its own (a
 * core route's title): the shell is exercised the same way whatever FEATURES holds.
 */
const SAMPLE: NavEntry = APP_FEATURES.nav.find((candidate) => candidate.id !== 'chat') ?? {
  id: 'sample',
  to: '/sample',
  icon: 'routeSettings',
  titleKey: 'shell.routes.settings',
  navPriority: 50,
  end: false,
  secondary: false,
};
/** The tabs the shell under test lists: the app's, plus the stand-in when the app has no tab besides chat. */
const NAV: readonly NavEntry[] = APP_FEATURES.nav.includes(SAMPLE) ? APP_FEATURES.nav : [...APP_FEATURES.nav, SAMPLE];

/** Sidebar content with local state: proves the shell never remounts it when moving it around. */
function SidebarContent() {
  const { closeSidebar } = useShellLayout();
  const [clicks, setClicks] = useState(0);
  return (
    <>
      <Button
        onClick={() => {
          setClicks((count) => count + 1);
        }}
      >
        {`clicks:${String(clicks)}` as CopyText}
      </Button>
      <Button onClick={closeSidebar}>{SIDEBAR_ACTION}</Button>
    </>
  );
}

function ChatLikePage() {
  return (
    <>
      <ShellHeader title={t('shell.routes.chat')} />
      <ShellSidebar label={SIDEBAR_LABEL}>
        <SidebarContent />
      </ShellSidebar>
      <Button>{PAGE_ACTION}</Button>
    </>
  );
}

/**
 * Like the chat page: the header belongs to a view keyed by the open conversation, so choosing another one
 * in the sidebar (which keeps focus there) remounts the header — the drawer trigger with it.
 */
function KeyedHeaderPage() {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  return (
    <>
      <ShellHeader key={conversationId ?? 'none'} title={t('shell.routes.chat')} />
      <ShellSidebar label={SIDEBAR_LABEL}>
        <Button
          onClick={() => {
            void navigate('/keyed/b');
          }}
        >
          {CHOOSE_OTHER}
        </Button>
      </ShellSidebar>
    </>
  );
}

function PlainPage({ titleKey }: { readonly titleKey: PlainCopyKey }) {
  return (
    <>
      <ShellHeader title={t(titleKey)} />
      <Button>{PAGE_ACTION}</Button>
    </>
  );
}

/** A compact list→detail page: its header's back control returns to the list (the sample page here). */
function DetailPage() {
  return <ShellHeader title={t('shell.routes.gallery')} back={{ to: SAMPLE.to, label: t('shell.back') }} />;
}

const handle = (pageId: PageRouteHandle['pageId'], titleKey: PageRouteHandle['titleKey']): PageRouteHandle => ({
  pageId,
  titleKey,
});

const routes: RouteObject[] = [
  {
    id: 'root',
    path: '/',
    Component: () => <AppShell navEntries={NAV} />,
    children: [
      {
        id: 'page',
        children: [
          {
            id: 'chat',
            path: 'chat/:conversationId?',
            handle: handle('chat', 'shell.routes.chat'),
            Component: ChatLikePage,
          },
          {
            id: 'keyed',
            path: 'keyed/:conversationId',
            handle: handle('chat', 'shell.routes.chat'),
            Component: KeyedHeaderPage,
          },
          {
            id: 'sample',
            path: SAMPLE.to.slice(1),
            handle: handle(SAMPLE.id as PageId, SAMPLE.titleKey),
            Component: () => <PlainPage titleKey={SAMPLE.titleKey} />,
          },
          {
            id: 'detail',
            path: ROUTE_SEGMENTS.gallery,
            handle: handle('gallery', 'shell.routes.gallery'),
            Component: DetailPage,
          },
          {
            id: 'settings',
            path: 'settings',
            handle: handle('settings', 'shell.routes.settings'),
            Component: () => <PlainPage titleKey="shell.routes.settings" />,
          },
        ],
      },
    ],
  },
];

function setup(layout: LayoutClass, path: string) {
  const services = createTestServices();
  const controller = createFakeLayoutController(layout);
  const view = renderRoutes(routes, { services, layout: controller, initialEntries: [path] });
  return { ...view, services, controller };
}

const heading = (): HTMLElement => screen.getByRole('heading', { level: 1 });

afterEach(() => {
  cleanup();
  document.title = '';
});

describe('AppShell landmarks and navigation', () => {
  it.each<[LayoutClass, 'rail' | 'tabs']>([
    ['expanded', 'rail'],
    ['medium', 'rail'],
    ['compact', 'tabs'],
  ])('%s: one primary nav (%s) listing the registry routes, the current one marked', async (layout, placement) => {
    setup(layout, SAMPLE.to);
    await screen.findByRole('heading', { level: 1, name: t(SAMPLE.titleKey) });
    const nav = screen.getByRole('navigation', { name: t('shell.primaryNav') });
    expect(screen.getAllByRole('navigation')).toHaveLength(1);
    const links = within(nav).getAllByRole('link');
    // Derived from the enabled features (config/features.ts), in nav order; bottom tabs may overflow into "More".
    // The rail lists the primary places, the `end` ones last; the secondary ones are in the account menu (A2.40).
    const shown = placement === 'tabs' ? splitCompactNav(NAV, COMPACT_NAV_MAX_TABS).tabs : railNav(NAV);
    expect(links.map((link) => link.textContent)).toEqual(shown.map((entry) => t(entry.titleKey)));
    const current = links.filter((link) => link.getAttribute('aria-current') === 'page');
    const inBar = shown.some((entry) => entry.id === SAMPLE.id);
    expect(current.map((link) => link.textContent)).toEqual(inBar ? [t(SAMPLE.titleKey)] : []);
    expect(screen.getByRole('main')).toContainElement(heading());
  });

  it('sets the document title from the route (web)', async () => {
    const { router } = setup('expanded', SAMPLE.to);
    await waitFor(() => {
      expect(document.title).toBe(t('shell.pageTitle', { page: t(SAMPLE.titleKey) }));
    });
    await act(() => router.navigate(paths.route('settings')));
    expect(document.title).toBe(t('shell.pageTitle', { page: t('shell.routes.settings') }));
  });

  it('skip control moves focus to the page heading', async () => {
    const user = userEvent.setup();
    setup('expanded', SAMPLE.to);
    await screen.findByRole('heading', { level: 1 });
    await user.tab();
    const skip = screen.getByRole('button', { name: t('shell.skipToContent') });
    expect(skip).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(heading()).toHaveFocus();
  });
});

describe('RouteFocus', () => {
  it('never moves focus on the first render', async () => {
    setup('expanded', SAMPLE.to);
    await screen.findByRole('heading', { level: 1 });
    expect(document.body).toHaveFocus();
  });

  it('focuses the new page h1 when the route id changes, not when only params change', async () => {
    const { router } = setup('expanded', paths.conversation('a'));
    await screen.findByRole('heading', { level: 1, name: t('shell.routes.chat') });

    // Param change: same page, focus stays where the user put it.
    const action = screen.getByRole('button', { name: PAGE_ACTION });
    action.focus();
    await act(() => router.navigate(paths.conversation('b')));
    expect(action).toHaveFocus();

    // Route change: focus lands on the new page's h1.
    await act(() => router.navigate(SAMPLE.to));
    expect(heading()).toHaveTextContent(t(SAMPLE.titleKey));
    expect(heading()).toHaveFocus();

    await act(() => router.navigate(paths.route('settings')));
    expect(heading()).toHaveTextContent(t('shell.routes.settings'));
    expect(heading()).toHaveFocus();
  });
});

describe('ShellSidebar placement', () => {
  it('expanded: renders in a complementary column that toggles in one step and persists', async () => {
    const user = userEvent.setup();
    const { services } = setup('expanded', paths.route('chat'));
    const column = await screen.findByRole('complementary', { name: SIDEBAR_LABEL });
    expect(within(column).getByRole('button', { name: SIDEBAR_ACTION })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: t('shell.sidebar.toggle') });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggle);
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(JSON.parse(services.platform.storage.get(STORAGE_KEYS.sidebar) ?? 'null')).toEqual({
      v: 1,
      data: { open: false },
    });

    await user.click(toggle);
    expect(await screen.findByRole('complementary', { name: SIDEBAR_LABEL })).toBeInTheDocument();
  });

  it.each<LayoutClass>(['medium', 'compact'])(
    '%s: renders in a modal drawer opened from the header',
    async (layout) => {
      const user = userEvent.setup();
      setup(layout, paths.route('chat'));
      await screen.findByRole('heading', { level: 1 });
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: SIDEBAR_ACTION })).not.toBeInTheDocument();

      const trigger = screen.getByRole('button', { name: t('shell.sidebar.open') });
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await user.click(trigger);
      const drawer = await screen.findByRole('dialog', { name: SIDEBAR_LABEL });
      expect(within(drawer).getByRole('button', { name: SIDEBAR_ACTION })).toBeInTheDocument();
    },
  );

  it('reserves the column of a sidebar page while its module loads, and keeps it when the page arrives', async () => {
    let arrive: (component: ComponentType) => void = () => undefined;
    const pending = new Promise<ComponentType>((resolve) => {
      arrive = resolve;
    });
    const lazyRoutes: RouteObject[] = [
      {
        id: 'root',
        path: '/',
        Component: () => <AppShell navEntries={NAV} />,
        children: [
          {
            id: 'page',
            HydrateFallback: PageFallback,
            children: [
              {
                id: 'chat',
                path: 'chat',
                handle: { ...handle('chat', 'shell.routes.chat'), sidebarKey: 'chat.sidebar.label' },
                lazy: { Component: () => pending },
              },
            ],
          },
        ],
      },
    ];
    renderRoutes(lazyRoutes, {
      services: createTestServices(),
      layout: createFakeLayoutController('expanded'),
      initialEntries: [paths.route('chat')],
    });
    const label = t('chat.sidebar.label');
    const reserved = await screen.findByRole('complementary', { name: label });
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();

    await act(async () => {
      arrive(function Page() {
        return (
          <>
            <ShellHeader title={t('shell.routes.chat')} />
            <ShellSidebar label={label}>
              <Button>{PAGE_ACTION}</Button>
            </ShellSidebar>
          </>
        );
      });
      await pending;
    });
    await screen.findByRole('heading', { level: 1 });
    // The same column element: the main area never lost (or regained) its neighbour.
    expect(screen.getByRole('complementary', { name: label })).toBe(reserved);
    expect(within(reserved).getByRole('button', { name: PAGE_ACTION })).toBeInTheDocument();
  });

  it('pages without a sidebar get no toggle and no column', async () => {
    setup('expanded', SAMPLE.to);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: t('shell.sidebar.toggle') })).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('keeps the sidebar content mounted across layout changes and drawer toggles', async () => {
    const user = userEvent.setup();
    const { controller } = setup('expanded', paths.route('chat'));
    const column = await screen.findByRole('complementary', { name: SIDEBAR_LABEL });
    await user.click(within(column).getByRole('button', { name: 'clicks:0' }));
    await user.click(within(column).getByRole('button', { name: 'clicks:1' }));

    act(() => {
      controller.set('medium');
    });
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('shell.sidebar.open') }));
    const drawer = await screen.findByRole('dialog', { name: SIDEBAR_LABEL });
    // Same component instance: its state survived the move from the column into the drawer.
    expect(within(drawer).getByRole('button', { name: 'clicks:2' })).toBeInTheDocument();

    act(() => {
      controller.set('expanded');
    });
    // Crossing into expanded closes the drawer; the column takes over, still the same instance.
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    const again = screen.getByRole('complementary', { name: SIDEBAR_LABEL });
    expect(within(again).getByRole('button', { name: 'clicks:2' })).toBeInTheDocument();
  });
});

describe('ShellHeader back control', () => {
  it.each<LayoutClass>(['expanded', 'medium'])('%s: not rendered (both panes are visible)', async (layout) => {
    setup(layout, paths.route('gallery'));
    await screen.findByRole('heading', { level: 1, name: t('shell.routes.gallery') });
    expect(screen.queryByRole('button', { name: t('shell.back') })).not.toBeInTheDocument();
  });

  it('compact: a touch-sized icon button at the leading edge that navigates to its path', async () => {
    const user = userEvent.setup();
    const { router } = setup('compact', paths.route('gallery'));
    await screen.findByRole('heading', { level: 1, name: t('shell.routes.gallery') });
    const back = screen.getByRole('button', { name: t('shell.back') });
    // The UI library's IconButton carries the touch-target geometry (min 44 px under a coarse pointer).
    expect(back).toHaveAttribute('data-ui', 'icon-button');
    expect(back.closest('header')?.firstElementChild).toBe(back);

    await user.click(back);
    expect(await screen.findByRole('heading', { level: 1, name: t(SAMPLE.titleKey) })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(SAMPLE.to);
  });
});

describe('drawer focus', () => {
  it('returns focus to the trigger when the drawer closes from inside', async () => {
    const user = userEvent.setup();
    setup('medium', paths.route('chat'));
    await screen.findByRole('heading', { level: 1 });
    const trigger = screen.getByRole('button', { name: t('shell.sidebar.open') });
    await user.click(trigger);
    const drawer = await screen.findByRole('dialog', { name: SIDEBAR_LABEL });
    const close = within(drawer).getByRole('button', { name: SIDEBAR_ACTION });
    close.focus();
    await user.click(close);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(trigger).toHaveFocus();
    });
  });

  it('returns focus to the new trigger when the page remounted its header while the drawer was open', async () => {
    const user = userEvent.setup();
    const { router } = setup('medium', '/keyed/a');
    await screen.findByRole('heading', { level: 1 });
    const opener = screen.getByRole('button', { name: t('shell.sidebar.open') });
    await user.click(opener);
    const drawer = await screen.findByRole('dialog', { name: SIDEBAR_LABEL });
    const choose = within(drawer).getByRole('button', { name: CHOOSE_OTHER });
    await user.click(choose);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/keyed/b');
    });
    // Navigation in the sidebar keeps the drawer open and focus in it; the header behind it is a new one.
    expect(screen.getByRole('dialog', { name: SIDEBAR_LABEL })).toContainElement(choose);
    expect(choose).toHaveFocus();
    expect(opener).not.toBeInTheDocument();

    fireEvent.keyDown(choose, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    const trigger = screen.getByRole('button', { name: t('shell.sidebar.open') });
    await waitFor(() => {
      expect(trigger).toHaveFocus();
    });
  });

  it('Escape closes the drawer and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    setup('compact', paths.route('chat'));
    await screen.findByRole('heading', { level: 1 });
    const trigger = screen.getByRole('button', { name: t('shell.sidebar.open') });
    await user.click(trigger);
    const drawer = await screen.findByRole('dialog', { name: SIDEBAR_LABEL });
    // Focus moves into the drawer (Base UI: the first item of the content).
    await waitFor(() => {
      expect(drawer).toContainElement(document.activeElement as HTMLElement);
    });
    fireEvent.keyDown(document.activeElement ?? drawer, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(trigger).toHaveFocus();
    });
  });
});
