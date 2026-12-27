/**
 * Off state of the shell's optional essentials (config/capabilities.ts): with `commandPalette.enabled`,
 * `notifications.center` and `notifications.osNotifications` all false, the shell shows no Search control and no bell
 * (rail or compact header), Mod+K and "?" do nothing, no notification is ever requested, nobody subscribes to
 * realtime for them, and the settings dialog gets no system-notifications section. Navigation is unchanged.
 */
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeApi, createFakeLayoutController, createTestServices, renderRoutes } from './harness.tsx';
import { buildRoutes } from '../../../src/app/router.tsx';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { APP_FEATURES } from '../../../src/app/features/registry.ts';
import { railNav } from '../../../src/app/features/derive.ts';
import { t } from '../../../src/copy/index.ts';
import { createShortcutRegistry } from '../../../src/lib/keyboard.ts';
import type { LayoutClass } from '../../../src/lib/layout.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../config/capabilities.ts')>();
  return {
    CAPABILITIES: {
      ...actual.CAPABILITIES,
      commandPalette: { enabled: false },
      notifications: { center: false, osNotifications: false },
      lifecycle: { ...actual.CAPABILITIES.lifecycle, autoUpdate: false },
      // Desktop local mode's settings section (Settings › Local folders) is the other shell section.
      code: { ...actual.CAPABILITIES.code, localMode: false },
      // The platform essentials (Wave 9): no language row, no billing sections, no hosts.
      billing: { enabled: false, invoices: false, limits: false },
      i18n: { languagePicker: false },
      analytics: { events: false },
      flags: { remote: false },
      tours: { enabled: false },
    },
  };
});

// The Approvals tab's pending count (a nav badge, or the inbox button) asks for the counts and listens to realtime on
// every page, and so does the Attention tab's unread count: a feature's, not an essential, so those tabs are out of
// these tests. (`id` is a string: with a tab removed, FEATURES no longer has the literal and a comparison with it
// would not compile.)
vi.mock('../../../config/features.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../config/features.ts')>();
  return { ...actual, FEATURES: actual.FEATURES.filter((id: string) => id !== 'approvals' && id !== 'attention') };
});

/** A page that is no feature's (the shell's not-found page): these tests hold whichever tabs are removed. */
const SHELL_PAGE = '/no-such-page';

const detach: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const off of detach.splice(0)) off();
});

function setup(layout: LayoutClass) {
  const getNotificationCount = vi.fn(() => Promise.resolve({ unreadCount: 3 }));
  const listNotifications = vi.fn(() => Promise.resolve({ data: [], prevCursor: null, nextCursor: null }));
  const subscribe = vi.fn(() => () => undefined);
  const api = createFakeApi({
    getNotificationCount,
    listNotifications,
    subscribe,
  });
  const shortcuts = createShortcutRegistry({ runtime: 'web', os: 'linux' });
  detach.push(shortcuts.attach(document));
  renderRoutes(buildRoutes(false), {
    services: createTestServices({ api }),
    layout: createFakeLayoutController(layout),
    shortcuts,
    initialEntries: [SHELL_PAGE],
  });
  return { getNotificationCount, listNotifications, subscribe };
}

describe('shell essentials switched off', () => {
  it.each<LayoutClass>(['expanded', 'compact'])('%s: no search control, no bell, no requests', async (layout) => {
    const calls = setup(layout);
    await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') });
    expect(screen.queryByRole('button', { name: t('shell.palette.open') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('shell.notifications.open') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('shell.notifications.openRail') })).toBeNull();
    expect(calls.getNotificationCount).not.toHaveBeenCalled();
    expect(calls.listNotifications).not.toHaveBeenCalled();
    expect(calls.subscribe).not.toHaveBeenCalled();
    // The destinations are unchanged.
    if (layout === 'expanded') {
      const nav = screen.getByRole('navigation', { name: t('shell.primaryNav') });
      expect(
        within(nav)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(railNav(APP_FEATURES.nav).map((entry) => t(entry.titleKey)));
    }
  });

  it('Mod+K and "?" open nothing', async () => {
    const user = userEvent.setup();
    setup('expanded');
    await screen.findByRole('heading', { level: 1, name: t('shell.notFound.title') });
    await act(async () => {
      await user.keyboard('{Control>}k{/Control}');
      await user.keyboard('?');
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('contributes no system-notifications settings section', () => {
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).not.toContain('shell-system-notifications');
  });
});
