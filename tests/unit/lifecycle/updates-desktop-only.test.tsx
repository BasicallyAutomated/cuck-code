/**
 * Settings › Updates and the update checks belong to the desktop shell only (CAPABILITIES.lifecycle.autoUpdate pinned
 * on, as the desktop production build has it). The page the desktop app serves on the person's network is that same
 * build (dist/tauri) opened in a browser: there the platform is the web one, with no `Platform.updates`, so an admin
 * is offered no Updates section and nothing checks for updates. Inside the desktop app (the Tauri platform, with its
 * updater) the section is listed and the shell checks.
 */
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MyOrganizationList } from '../../../src/api/contract/index.ts';
import { useUpdateController } from '../../../src/app/lifecycle/updates/use-updates.ts';
import { ShellServices } from '../../../src/app/shell/essentials.tsx';
import { t } from '../../../src/copy/index.ts';
import { SettingsDialog } from '../../../src/features/settings/SettingsDialog.tsx';
import { SETTINGS_SECTIONS } from '../../../src/features/settings/settings-registry.ts';
import type { PlatformLanPage, PlatformUpdates } from '../../../src/platform/index.ts';
import { fakeApi, ME, never, sessionOf } from '../accounts/harness.tsx';
import { createFakePlatform, createTestServices, TestProviders, type FakePlatform } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    lifecycle: { autoUpdate: true, errorReporting: false },
    // An admin (this app's people need `code.localMode`); the other shell services stay out of the way.
    code: { enabled: true, localMode: true },
    commandPalette: { enabled: false },
    notifications: { center: false, osNotifications: false },
    offline: { shellCache: false },
    analytics: { events: false },
    flags: { remote: false },
    billing: { enabled: false },
    tours: { enabled: false },
    reach: { deepLinks: false, shareTarget: false },
  }),
);

// A revealed section scrolls into view (jsdom has no layout).
Element.prototype.scrollIntoView = vi.fn();

afterEach(cleanup);

const MINE: MyOrganizationList = {
  organizations: [{ id: 'org-personal', name: ME.displayName, personal: true, roleId: 'owner' }],
  currentId: 'org-personal',
};

function fakeUpdates() {
  return {
    check: vi.fn<PlatformUpdates['check']>(() => Promise.resolve(null)),
    download: vi.fn<PlatformUpdates['download']>(() => Promise.resolve()),
    install: vi.fn<PlatformUpdates['install']>(() => Promise.resolve()),
    restart: vi.fn<PlatformUpdates['restart']>(() => Promise.resolve()),
  } satisfies PlatformUpdates;
}

/** The served page's own password change (`Platform.lanPage`): present only on the page the engine serves. */
const LAN_PAGE: PlatformLanPage = { changePassword: () => Promise.resolve({ signedOut: 0 }) };

/** The browser on the LAN page, a plain web page, and the desktop app with its updater. */
const lanPage = () => createFakePlatform({ kind: 'web', lanPage: LAN_PAGE });
const webPage = () => createFakePlatform({ kind: 'web' });
const desktop = (updates: PlatformUpdates = fakeUpdates()) =>
  createFakePlatform({ kind: 'tauri', os: 'linux', updates });

function openGeneralAsAdmin(platform: FakePlatform) {
  const { api } = fakeApi({
    getSession: () => Promise.resolve(sessionOf(true)),
    listMyOrganizations: () => Promise.resolve(MINE),
    getSettings: () => never(),
    listPeople: () => never(),
    listOrganizationMembers: () => never(),
  });
  render(
    <TestProviders services={createTestServices({ api, platform })}>
      <SettingsDialog open onOpenChange={() => undefined} address="general" />
    </TestProviders>,
  );
}

const updatesHeading = () => screen.queryByRole('heading', { level: 3, name: t('lifecycle.update.settings.title') });

describe('Settings › Updates for an admin', () => {
  it('is not offered on the page served on the network, nor on any web page', async () => {
    for (const platform of [lanPage(), webPage()]) {
      openGeneralAsAdmin(platform);
      // The admin's own sections are there, so the dialog knows who is asking.
      expect(await screen.findByRole('heading', { level: 3, name: t('shell.accounts.people') })).toBeInTheDocument();
      expect(updatesHeading()).toBeNull();
      expect(screen.queryByText(t('lifecycle.update.settings.notHere'))).toBeNull();
      cleanup();
    }
  });

  it('is offered inside the desktop app', async () => {
    openGeneralAsAdmin(desktop());
    expect(await screen.findByRole('heading', { level: 3, name: t('lifecycle.update.settings.title') })).toBeVisible();
  });

  it('is available on the desktop platform only', () => {
    const section = SETTINGS_SECTIONS.find((candidate) => candidate.id === 'shell-updates');
    expect(section).toBeDefined();
    expect(section?.available(desktop())).toBe(true);
    expect(section?.available(lanPage())).toBe(false);
    expect(section?.available(webPage())).toBe(false);
    // The desktop build on a phone has no updater (the stores update apps).
    expect(section?.available(createFakePlatform({ kind: 'tauri', os: 'android' }))).toBe(false);
  });
});

describe('the shell’s update checks', () => {
  it('check inside the desktop app', async () => {
    const updates = fakeUpdates();
    render(
      <TestProviders services={createTestServices({ platform: desktop(updates) })}>
        <ShellServices />
      </TestProviders>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(updates.check).toHaveBeenCalledOnce();
  });

  it('have no updater to run on the page served on the network, nor on any web page', () => {
    const controllerOn = (platform: FakePlatform) =>
      renderHook(() => useUpdateController(), {
        wrapper: ({ children }) => (
          <TestProviders services={createTestServices({ platform })}>{children}</TestProviders>
        ),
      }).result.current;
    expect(controllerOn(lanPage())).toBeNull();
    expect(controllerOn(webPage())).toBeNull();
    expect(controllerOn(desktop())).not.toBeNull();
  });
});
