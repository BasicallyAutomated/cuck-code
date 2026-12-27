/**
 * Settings: the patch model (pending patches overlaid on the server's values) and the page's optimistic
 * PATCH — the control flips before the server answers, a failure reverts it with a toast, and quick repeated
 * toggles of one control never show an older value again (serialized PATCHes, newest pending value wins).
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Settings, SettingsPatch } from '../../../src/api/contract/index.ts';
import { ApiRequestError } from '../../../src/api/index.ts';
import { t } from '../../../src/copy/index.ts';
import { SettingsDialog } from '../../../src/features/settings/SettingsDialog.tsx';
import {
  applyPatch,
  isSettingsPatch,
  patchFor,
  readSetting,
  withPendingPatches,
} from '../../../src/features/settings/settings-model.ts';
import { AppearanceSection } from '../../../src/features/settings/AppearanceSection.tsx';
import type { Platform } from '../../../src/platform/types.ts';
import { createFakeApi, createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

// The billing sections are tested on their own (tests/unit/billing): they need the router this test lacks.
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { billing: { enabled: false } }),
);

const toast = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('@cuckcode/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cuckcode/ui')>()),
  useToast: () => toast,
}));

const SETTINGS: Settings = {
  general: { sendOnEnter: true, showTimestamps: false, compactMessages: false },
  notifications: { desktop: false, sound: true },
  dataPrivacy: { saveHistory: true, shareUsageData: false },
  region: { timeZone: 'America/Chicago' },
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

// A revealed section scrolls into view (jsdom has no layout).
Element.prototype.scrollIntoView = vi.fn();

afterEach(() => {
  cleanup();
  toast.show.mockClear();
});

describe('settings model', () => {
  const sendOnEnter = { section: 'general', key: 'sendOnEnter' } as const;
  const sound = { section: 'notifications', key: 'sound' } as const;

  it('builds single-field patches and applies them', () => {
    const patch = patchFor(sendOnEnter, false);
    expect(patch).toEqual({ general: { sendOnEnter: false } });
    const next = applyPatch(SETTINGS, patch);
    expect(readSetting(next, sendOnEnter)).toBe(false);
    expect(next.general.showTimestamps).toBe(SETTINGS.general.showTimestamps);
    expect(next.notifications).toEqual(SETTINGS.notifications);
  });

  it('overlays pending patches oldest first: the newest change of a field wins', () => {
    const pending = [patchFor(sendOnEnter, false), patchFor(sound, false), patchFor(sendOnEnter, true)];
    const shown = withPendingPatches(SETTINGS, pending);
    expect(readSetting(shown, sendOnEnter)).toBe(true);
    expect(readSetting(shown, sound)).toBe(false);
    expect(withPendingPatches(SETTINGS, [])).toBe(SETTINGS);
  });

  it('recognizes the PATCH bodies it sends', () => {
    expect(isSettingsPatch(patchFor(sendOnEnter, false))).toBe(true);
    expect(isSettingsPatch({ general: { sendOnEnter: true }, dataPrivacy: { saveHistory: false } })).toBe(true);
    expect(isSettingsPatch(undefined)).toBe(false);
    expect(isSettingsPatch({ theme: { dark: true } })).toBe(false);
    expect(isSettingsPatch({ general: { sendOnEnter: 'yes' } })).toBe(false);
  });
});

/** The settings dialog, open (in the app the URL's `?settings` opens it). */
const SettingsView = () => <SettingsDialog open onOpenChange={() => undefined} />;
/** The profile header's query: never answers here (these tests are about the settings sections). */
const pendingProfile = { getProfile: () => new Promise<never>(() => undefined) };

describe('SettingsDialog optimistic updates', () => {
  function renderPage(respond: (patch: SettingsPatch) => Promise<Settings>) {
    const updateSettings = vi.fn(respond);
    const api = createFakeApi({ ...pendingProfile, getSettings: () => Promise.resolve(SETTINGS), updateSettings });
    const services = createTestServices({ api });
    render(
      <TestProviders services={services}>
        <SettingsView />
      </TestProviders>,
    );
    return { updateSettings };
  }

  const sendWithEnter = () => screen.findByRole('switch', { name: t('settings.general.sendOnEnter.label') });

  it('flips immediately, then rolls back and toasts when the PATCH fails', async () => {
    const user = userEvent.setup();
    const response = deferred<Settings>();
    const { updateSettings } = renderPage(() => response.promise);

    const control = await sendWithEnter();
    expect(control).toBeChecked();
    await user.click(control);
    // Optimistic: before the server has answered.
    expect(await sendWithEnter()).not.toBeChecked();
    expect(updateSettings).toHaveBeenCalledWith({ general: { sendOnEnter: false } });

    await act(async () => {
      response.reject(new ApiRequestError({ code: 'server', message: 'boom', retryable: true, requestId: 'req-1' }));
      await response.promise.catch(() => undefined);
    });
    await waitFor(async () => {
      expect(await sendWithEnter()).toBeChecked();
    });
    expect(toast.show).toHaveBeenCalledWith({
      title: t('settings.account.saveFailed'),
      description: t('errors.code.server'),
      tone: 'danger',
    });
  });

  it('keeps the new value when the PATCH succeeds', async () => {
    const user = userEvent.setup();
    renderPage((patch) => Promise.resolve(applyPatch(SETTINGS, patch)));
    await user.click(await sendWithEnter());
    await waitFor(async () => {
      expect(await sendWithEnter()).not.toBeChecked();
    });
    expect(toast.show).not.toHaveBeenCalled();
  });

  /** PATCH responses the test settles one by one, in request order. */
  function queuedResponses() {
    const responses: ReturnType<typeof deferred<Settings>>[] = [];
    const respond = (): Promise<Settings> => {
      const response = deferred<Settings>();
      responses.push(response);
      return response.promise;
    };
    const settle = async (index: number, outcome: Settings | Error): Promise<void> => {
      const response = responses[index];
      if (!response) throw new Error(`PATCH #${String(index)} was never sent`);
      await act(async () => {
        if (outcome instanceof Error) response.reject(outcome);
        else response.resolve(outcome);
        await response.promise.catch(() => undefined);
      });
    };
    return { respond, settle };
  }

  const serverError = (): ApiRequestError =>
    new ApiRequestError({ code: 'server', message: 'boom', retryable: true, requestId: 'req-2' });
  const withSendOnEnter = (value: boolean): Settings => ({
    ...applyPatch(SETTINGS, { general: { sendOnEnter: value } }),
    updatedAt: '2026-01-02T00:00:00.000Z',
  });

  it('toggling one control twice quickly never shows the older value again', async () => {
    const user = userEvent.setup();
    const { respond, settle } = queuedResponses();
    const { updateSettings } = renderPage(respond);

    await user.click(await sendWithEnter());
    await user.click(await sendWithEnter());
    expect(await sendWithEnter()).toBeChecked();
    // One request at a time, in order: the second waits for the first.
    expect(updateSettings.mock.calls).toEqual([[{ general: { sendOnEnter: false } }]]);

    // The first response (off) lands while "on" is still pending: the control stays on.
    await settle(0, withSendOnEnter(false));
    expect(await sendWithEnter()).toBeChecked();
    await waitFor(() => {
      expect(updateSettings).toHaveBeenLastCalledWith({ general: { sendOnEnter: true } });
    });
    expect(await sendWithEnter()).toBeChecked();

    await settle(1, withSendOnEnter(true));
    expect(await sendWithEnter()).toBeChecked();
    expect(toast.show).not.toHaveBeenCalled();
  });

  it('both quick toggles failing shows the server value, not the first toggle', async () => {
    const user = userEvent.setup();
    const { respond, settle } = queuedResponses();
    const { updateSettings } = renderPage(respond);

    await user.click(await sendWithEnter());
    await user.click(await sendWithEnter());
    await settle(0, serverError());
    // The newer pending change still decides what is shown.
    expect(await sendWithEnter()).toBeChecked();
    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledTimes(2);
    });
    await settle(1, serverError());
    // The server never changed: on, as it started.
    await waitFor(async () => {
      expect(await sendWithEnter()).toBeChecked();
    });
    expect(toast.show).toHaveBeenCalledTimes(2);
  });

  it('first toggle saved, second failed: shows what the server kept', async () => {
    const user = userEvent.setup();
    const { respond, settle } = queuedResponses();
    const { updateSettings } = renderPage(respond);

    await user.click(await sendWithEnter());
    await user.click(await sendWithEnter());
    await settle(0, withSendOnEnter(false));
    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledTimes(2);
    });
    expect(await sendWithEnter()).toBeChecked();
    await settle(1, serverError());
    await waitFor(async () => {
      expect(await sendWithEnter()).not.toBeChecked();
    });
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it('opens on General: its sections only, the server-backed rows loading in place', () => {
    const services = createTestServices({
      api: createFakeApi({ ...pendingProfile, getSettings: () => new Promise<Settings>(() => undefined) }),
    });
    render(
      <TestProviders services={services}>
        <SettingsView />
      </TestProviders>,
    );
    expect(screen.getByRole('dialog', { name: t('shell.routes.settings') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: t('settings.general.title') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: t('settings.about.title') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('settings.groups.general.title'), current: true })).toBeInTheDocument();
    // Other groups are not mounted (their code, queries and pollers wait for them to open).
    expect(screen.queryByRole('heading', { name: t('settings.appearance.title') })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: t('settings.general.sendOnEnter.label') })).not.toBeInTheDocument();
  });

  it('opens another group from the navigation, and only that group', async () => {
    const user = userEvent.setup();
    const services = createTestServices({
      api: createFakeApi({ ...pendingProfile, getSettings: () => Promise.resolve(SETTINGS) }),
    });
    render(
      <TestProviders services={services}>
        <SettingsView />
      </TestProviders>,
    );
    await user.click(screen.getByRole('button', { name: t('settings.groups.appearance.title') }));
    expect(await screen.findByRole('heading', { name: t('settings.appearance.title') })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: t('settings.general.title') })).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: t('settings.groups.appearance.title'), current: true }),
    ).toBeInTheDocument();
  });

  it('finds a setting by its words, accents ignored, and opens its group on it', async () => {
    const user = userEvent.setup();
    const services = createTestServices({
      api: createFakeApi({ ...pendingProfile, getSettings: () => Promise.resolve(SETTINGS) }),
    });
    render(
      <TestProviders services={services}>
        <SettingsView />
      </TestProviders>,
    );
    const search = screen.getByRole('searchbox', { name: t('settings.search.label') });
    await user.type(search, 'zoóm');
    const results = screen.getByRole('list', { name: t('settings.search.results') });
    await user.click(within(results).getByRole('button', { name: t('settings.appearance.zoom.label') }));
    expect(await screen.findByRole('heading', { name: t('settings.appearance.title') })).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: t('settings.search.label') }), 'qqqq');
    expect(screen.getByText(t('settings.search.empty', { query: 'qqqq' }))).toBeInTheDocument();
  });
});

describe('AppearanceSection zoom hints', () => {
  function renderAppearance(platform: Partial<Platform>) {
    render(
      <TestProviders services={createTestServices({ platform: createFakePlatform(platform) })}>
        <AppearanceSection />
      </TestProviders>,
    );
  }
  const shortcuts = () => screen.queryByRole('group', { name: t('settings.appearance.zoom.shortcuts') });

  it.each([
    ['the browser', 'web'],
    ['the app', 'tauri'],
  ] as const)('shows %s zoom chords where a keyboard is the primary input', (_, kind) => {
    renderAppearance({ kind, finePointer: true });
    expect(shortcuts()).toBeInTheDocument();
  });

  it('shows no keyboard chords on a touch browser, and says how to zoom there instead', () => {
    renderAppearance({ kind: 'web', finePointer: false });
    expect(shortcuts()).not.toBeInTheDocument();
    expect(screen.getByText(t('settings.appearance.zoom.browserTouch'))).toBeInTheDocument();
    expect(screen.queryByText(t('settings.appearance.zoom.browser'))).not.toBeInTheDocument();
  });

  it('keeps the zoom control but drops the chords in the app without a fine pointer', () => {
    renderAppearance({ kind: 'tauri', finePointer: false });
    expect(screen.getByRole('combobox', { name: t('settings.appearance.zoom.label') })).toBeInTheDocument();
    expect(shortcuts()).not.toBeInTheDocument();
  });
});
