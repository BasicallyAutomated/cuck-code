/**
 * Inside AutoHUB, the account menu's Full screen setting (src/app/shell/hub-fullscreen.ts, `Platform.hub.fullscreen`):
 * a `menuitemcheckbox` ticked while the hub's fullscreen is on, that asks the hub to flip it from the person's click,
 * on the rail (desktop) and the header (a phone). While the menu is on screen the hub is told the toggle is offered (so
 * it draws no Exit over the app), and the offer ends when the menu unmounts. Negative controls: outside the hub build
 * (no `hub`), a hub without fullscreen and a hub page that says it is not available show no item and offer nothing.
 */
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUB } from '../../../config/hub.ts';
import { AccountControl } from '../../../src/app/shell/account/AccountControl.tsx';
import { t } from '../../../src/copy/index.ts';
import type { HubFullscreenState, PlatformHub, PlatformHubFullscreen } from '../../../src/platform/types.ts';
import { createFakePlatform, createTestServices, renderRoutes } from './harness.tsx';

const load = vi.hoisted(() => vi.fn(() => Promise.resolve(() => null)));
vi.mock('../../../src/features/settings/feature.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/features/settings/feature.ts')>()),
  loadSettingsDialog: load,
}));

afterEach(() => {
  cleanup();
  load.mockClear();
});

/** The hub's fullscreen as a test drives it: what the hub says, what the app asked, and the toggle's offers. */
function fakeFullscreen(initial: HubFullscreenState | null) {
  let state = initial;
  const listeners = new Set<() => void>();
  const asked: boolean[] = [];
  const offers = { made: 0, released: 0 };
  const fullscreen: PlatformHubFullscreen = {
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set: (on) => {
      asked.push(on);
    },
    offerToggle: () => {
      offers.made += 1;
      return () => {
        offers.released += 1;
      };
    },
  };
  const say = (next: HubFullscreenState): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  return { fullscreen, asked, offers, say };
}

function hubWith(fullscreen?: PlatformHubFullscreen): PlatformHub {
  return {
    apiBase: HUB.apiBase,
    csrfToken: () => null,
    refreshSession: () => Promise.resolve(true),
    pageLink: (path) => path,
    postPath: () => undefined,
    onPath: () => () => undefined,
    business: () => null,
    businessReady: () => Promise.resolve(),
    onBusiness: () => () => undefined,
    previewDoor: () => Promise.resolve({ ok: false, reason: 'unavailable' }),
    ...(fullscreen === undefined ? {} : { fullscreen }),
  };
}

function renderMenu(placement: 'rail' | 'header', hub: PlatformHub | undefined) {
  return renderRoutes([{ path: '*', Component: () => <AccountControl placement={placement} /> }], {
    services: createTestServices({ platform: createFakePlatform(hub === undefined ? {} : { hub }) }),
    initialEntries: ['/chat'],
  });
}

const fullscreenItem = () => screen.queryByRole('menuitemcheckbox', { name: t('shell.account.fullscreen') });

async function openMenu(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: t('shell.account.open') }));
  await screen.findByRole('menuitem', { name: t('shell.account.settings') });
}

describe('the account menu › Full screen (inside AutoHUB)', () => {
  it.each(['rail', 'header'] as const)('is a setting ticked while on, flipped from a click (%s)', async (placement) => {
    const user = userEvent.setup();
    const hub = fakeFullscreen({ on: false, available: true });
    const view = renderMenu(placement, hubWith(hub.fullscreen));
    expect(hub.offers).toEqual({ made: 1, released: 0 });

    await openMenu(user);
    const off = fullscreenItem();
    expect(off).not.toBeNull();
    expect(off).toHaveAttribute('aria-checked', 'false');
    await user.click(off as HTMLElement);
    expect(hub.asked).toEqual([true]);
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    // The hub says it is on: the item is ticked, and the same item turns it off.
    act(() => {
      hub.say({ on: true, available: true });
    });
    await openMenu(user);
    expect(fullscreenItem()).toHaveAttribute('aria-checked', 'true');
    await user.click(fullscreenItem() as HTMLElement);
    expect(hub.asked).toEqual([true, false]);

    view.unmount();
    expect(hub.offers).toEqual({ made: 1, released: 1 });
  });

  it('negative controls: no hub, a hub without fullscreen, or one not available show no item and offer nothing', async () => {
    const user = userEvent.setup();
    for (const hub of [undefined, hubWith()]) {
      const view = renderMenu('rail', hub);
      await openMenu(user);
      expect(fullscreenItem()).toBeNull();
      view.unmount();
    }
    const unavailable = fakeFullscreen({ on: false, available: false });
    const view = renderMenu('header', hubWith(unavailable.fullscreen));
    await openMenu(user);
    expect(fullscreenItem()).toBeNull();
    expect(unavailable.offers.made).toBe(0);
    // Before the hub has said anything there is no item either; once it says available, the item and the offer come.
    view.unmount();
    const silent = fakeFullscreen(null);
    renderMenu('header', hubWith(silent.fullscreen));
    expect(silent.offers.made).toBe(0);
    act(() => {
      silent.say({ on: false, available: true });
    });
    expect(silent.offers.made).toBe(1);
  });
});
