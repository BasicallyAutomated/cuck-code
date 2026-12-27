/**
 * The notification center (capability `notifications.center`, on by default) in the shell: the rail's bell carries
 * the unread count and opens the list; marking one or all read updates list and count; a live
 * `notification.created` raises the count. Plus the system-notification rule and its settings toggle, and the
 * web adapter. The real router and the MockBackend run in-process.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppNotification } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import { buildRoutes } from '../../../../src/app/router.tsx';
import {
  readSystemNotifications,
  shouldShowSystemNotification,
} from '../../../../src/app/shell/notifications/system-notifications.ts';
import { SystemNotificationsSection } from '../../../../src/app/shell/notifications/SystemNotificationsSection.tsx';
import { t } from '../../../../src/copy/index.ts';
import type { NotificationPermissionState, PlatformNotifications } from '../../../../src/platform/types.ts';
import { createWebNotifications, type NotificationApi } from '../../../../src/platform/web-notifications.ts';
import {
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
  renderRoutes,
  TestProviders,
  withApiEvents,
} from '../harness.tsx';

// Pins the switches these tests exercise, so they hold whatever config/capabilities.ts ships
// (`pnpm check:capabilities` runs them with each switch flipped).
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { notifications: { center: true } }),
);

/** A page that is no feature's (the shell's not-found page): these tests hold whichever tabs are removed. */
const SHELL_PAGE = '/no-such-page';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

/** The in-process client, with `subscribe` taken over so the test can push events. */
function setup() {
  const apiHandle = createInProcessApiClient({
    scenario: { global: null, endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  const { api, emit } = withApiEvents(apiHandle.client);
  const services = createTestServices({ api, apiHandle });
  const view = renderRoutes(buildRoutes(false), {
    services,
    layout: createFakeLayoutController('expanded'),
    initialEntries: [SHELL_PAGE],
  });
  return { ...view, emit };
}

/** The bell in the page header (every layout since A2.40; these tests run the expanded one). */
const bell = () => screen.findByRole('button', { name: t('shell.notifications.open') });
const unreadDescription = (count: number) =>
  count === 1 ? t('ui.countBadge.unread.one', { count }) : t('ui.countBadge.unread.other', { count });

describe('notification center', () => {
  it('the bell carries the unread count; marking one, then all, read updates list and count', async () => {
    const user = userEvent.setup();
    setup();
    const control = await bell();
    await waitFor(() => {
      expect(control).toHaveAccessibleDescription(unreadDescription(2));
    });
    await user.click(control);
    const panel = await screen.findByRole('dialog', { name: t('shell.notifications.title') });
    const list = await within(panel).findByRole('list', { name: t('shell.notifications.listLabel') });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    // Newest first, the two unread ones say so.
    const rows = within(list).getAllByRole('button', { name: new RegExp(`^${t('ui.notificationList.unread')} `) });
    expect(rows).toHaveLength(2);

    await user.click(
      within(list).getByRole('button', {
        name: t('ui.notificationList.markRead', { title: 'Jordan Okafor mentioned you' }),
      }),
    );
    await waitFor(() => {
      expect(control).toHaveAccessibleDescription(unreadDescription(1));
    });
    // Focus moved to the row, never to the page.
    expect(document.activeElement).not.toBe(document.body);

    await user.click(within(panel).getByRole('button', { name: t('shell.notifications.markAllRead') }));
    await waitFor(() => {
      expect(control).not.toHaveAccessibleDescription(unreadDescription(1));
    });
    expect(
      within(list).queryAllByRole('button', { name: new RegExp(`^${t('ui.notificationList.unread')} `) }),
    ).toHaveLength(0);
  });

  it('a live notification.created raises the count and joins the open list', async () => {
    const user = userEvent.setup();
    const { emit } = setup();
    const control = await bell();
    await waitFor(() => {
      expect(control).toHaveAccessibleDescription(unreadDescription(2));
    });
    await user.click(control);
    const panel = await screen.findByRole('dialog', { name: t('shell.notifications.title') });
    await within(panel).findByRole('list', { name: t('shell.notifications.listLabel') });
    const created: AppNotification = {
      id: 'ntf-live',
      kind: 'reply',
      title: 'Kai replied to you',
      body: 'Sounds good.',
      createdAt: new Date().toISOString(),
      readAt: null,
    };
    emit({ type: 'notification.created', notification: created });
    await waitFor(() => {
      expect(control).toHaveAccessibleDescription(unreadDescription(3));
    });
    expect(
      await within(panel).findByRole('button', { name: `${t('ui.notificationList.unread')} Kai replied to you` }),
    ).toBeInTheDocument();
  });
});

describe('system notifications', () => {
  it('show only when switched on, permitted, in the background, and the capability is on', () => {
    const base = { capability: true, enabled: true, permission: 'granted' as const, hidden: true };
    expect(shouldShowSystemNotification(base)).toBe(true);
    expect(shouldShowSystemNotification({ ...base, capability: false })).toBe(false);
    expect(shouldShowSystemNotification({ ...base, enabled: false })).toBe(false);
    expect(shouldShowSystemNotification({ ...base, permission: 'default' })).toBe(false);
    expect(shouldShowSystemNotification({ ...base, hidden: false })).toBe(false);
  });

  function fakeAdapter(initial: NotificationPermissionState, answer: NotificationPermissionState) {
    let permission = initial;
    const requestPermission = vi.fn(() => {
      permission = answer;
      return Promise.resolve(answer);
    });
    const adapter: PlatformNotifications = { permission: () => permission, requestPermission, show: () => true };
    return { adapter, requestPermission };
  }

  function renderSection(adapter: PlatformNotifications | undefined) {
    const platform = createFakePlatform(adapter === undefined ? {} : { notifications: adapter });
    render(
      <TestProviders services={createTestServices({ platform })}>
        <SystemNotificationsSection />
      </TestProviders>,
    );
    return platform;
  }

  const toggle = () => screen.getByRole('switch', { name: t('shell.notifications.settings.label') });

  it('permission is asked only when the user turns the switch on; granted turns it on and is remembered', async () => {
    const user = userEvent.setup();
    const { adapter, requestPermission } = fakeAdapter('default', 'granted');
    const platform = renderSection(adapter);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(toggle()).not.toBeChecked();
    await user.click(toggle());
    expect(requestPermission).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(toggle()).toBeChecked();
    });
    expect(readSystemNotifications(platform.storage)).toBe(true);
  });

  it('declined: stays off and says how to allow them', async () => {
    const user = userEvent.setup();
    const platform = renderSection(fakeAdapter('default', 'denied').adapter);
    await user.click(toggle());
    await screen.findByText(t('shell.notifications.settings.denied'));
    expect(toggle()).not.toBeChecked();
    expect(readSystemNotifications(platform.storage)).toBe(false);
  });

  it('unavailable (no adapter, or the native stub): explained, and the switch cannot be turned on', () => {
    renderSection(undefined);
    expect(screen.getByText(t('shell.notifications.settings.unsupported'))).toBeInTheDocument();
    expect(toggle()).toBeDisabled();
  });
});

describe('web notifications adapter', () => {
  function fakeApi(permission: NotificationPermission) {
    const shown: { title: string; options: NotificationOptions | undefined }[] = [];
    class FakeNotification {
      static permission = permission;
      static requestPermission = vi.fn(() => Promise.resolve<NotificationPermission>('granted'));
      onclick: ((event: Event) => void) | null = null;
      constructor(title: string, options?: NotificationOptions) {
        shown.push({ title, options });
      }
      close(): void {
        // Nothing to close in the fake.
      }
    }
    return { api: FakeNotification as unknown as NotificationApi, shown };
  }

  it('without the API every call reports unsupported and nothing is shown', async () => {
    const adapter = createWebNotifications(undefined);
    expect(adapter.permission()).toBe('unsupported');
    expect(await adapter.requestPermission()).toBe('unsupported');
    expect(adapter.show({ title: 'x' })).toBe(false);
  });

  it('shows only with permission, passing the body and tag', () => {
    const denied = fakeApi('default');
    expect(createWebNotifications(denied.api).show({ title: 'x' })).toBe(false);
    expect(denied.shown).toHaveLength(0);
    const granted = fakeApi('granted');
    expect(createWebNotifications(granted.api).show({ title: 'Hi', body: 'There', tag: 'n1' })).toBe(true);
    expect(granted.shown).toEqual([{ title: 'Hi', options: { body: 'There', tag: 'n1' } }]);
  });
});
