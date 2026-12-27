/**
 * Desktop auto-update ON (CAPABILITIES.lifecycle.autoUpdate pinned true), over a fake `Platform.updates`: the flow
 * check → download → ready → install + restart, the channel, quiet failures, the toast and the settings section.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createUpdateController,
  UPDATE_CHANNEL_KEY,
  type UpdateControllerOptions,
} from '../../../src/app/lifecycle/updates/update-controller.ts';
import { UpdatePrompt } from '../../../src/app/lifecycle/updates/UpdatePrompt.tsx';
import { UpdatesSection } from '../../../src/app/lifecycle/updates/UpdatesSection.tsx';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { t } from '../../../src/copy/index.ts';
import type { AvailableUpdate, PlatformUpdates, UpdateDownloadEvent } from '../../../src/platform/index.ts';
import { createFakePlatform, createMemoryStorage, createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { lifecycle: { autoUpdate: true } }),
);

const toast = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('@cuckcode/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cuckcode/ui')>()),
  useToast: () => toast,
}));

afterEach(() => {
  cleanup();
  toast.show.mockClear();
});

const RELEASE: AvailableUpdate = { version: '2.5.0', currentVersion: '2.4.0', date: null, notes: null };

interface FakeUpdates extends PlatformUpdates {
  readonly check: ReturnType<typeof vi.fn<PlatformUpdates['check']>>;
  readonly download: ReturnType<typeof vi.fn<PlatformUpdates['download']>>;
  readonly install: ReturnType<typeof vi.fn<PlatformUpdates['install']>>;
  readonly restart: ReturnType<typeof vi.fn<PlatformUpdates['restart']>>;
}

function fakeUpdates(release: AvailableUpdate | null = RELEASE): FakeUpdates {
  return {
    check: vi.fn<PlatformUpdates['check']>(() => Promise.resolve(release)),
    download: vi.fn<PlatformUpdates['download']>((onEvent: (event: UpdateDownloadEvent) => void) => {
      onEvent({ kind: 'started', totalBytes: 10 });
      onEvent({ kind: 'progress', chunkBytes: 4 });
      onEvent({ kind: 'progress', chunkBytes: 6 });
      onEvent({ kind: 'finished' });
      return Promise.resolve();
    }),
    install: vi.fn<PlatformUpdates['install']>(() => Promise.resolve()),
    restart: vi.fn<PlatformUpdates['restart']>(() => Promise.resolve()),
  };
}

function controller(updates: PlatformUpdates, overrides: Partial<UpdateControllerOptions> = {}) {
  return createUpdateController({
    updates,
    storage: createMemoryStorage(),
    currentVersion: '2.4.0',
    log: vi.fn(),
    ...overrides,
  });
}

describe('the update flow', () => {
  it('checks the stable channel, downloads with progress, then waits to restart', async () => {
    const updates = fakeUpdates();
    const flow = controller(updates);
    const seen: string[] = [];
    flow.subscribe(() => {
      const state = flow.state();
      seen.push(
        state.kind === 'downloading'
          ? `downloading ${String(state.loadedBytes)}/${String(state.totalBytes ?? '?')}`
          : state.kind,
      );
    });
    expect(flow.state()).toEqual({ kind: 'idle', currentVersion: '2.4.0' });
    await flow.check();
    expect(updates.check).toHaveBeenCalledWith('stable');
    expect(seen).toEqual([
      'checking',
      'downloading 0/?',
      'downloading 0/10',
      'downloading 4/10',
      'downloading 10/10',
      'ready',
    ]);
    expect(flow.state()).toEqual({ kind: 'ready', version: '2.5.0' });

    // A waiting update is not checked again.
    await flow.check();
    expect(updates.check).toHaveBeenCalledOnce();

    await flow.restart();
    expect(updates.install).toHaveBeenCalledOnce();
    expect(updates.restart).toHaveBeenCalledOnce();
    expect(updates.install.mock.invocationCallOrder[0]).toBeLessThan(updates.restart.mock.invocationCallOrder[0] ?? 0);
  });

  it('is up to date when the feed has nothing newer, and restart does nothing then', async () => {
    const updates = fakeUpdates(null);
    const flow = controller(updates);
    await flow.check();
    expect(flow.state()).toEqual({ kind: 'upToDate', currentVersion: '2.4.0' });
    expect(updates.download).not.toHaveBeenCalled();
    await flow.restart();
    expect(updates.install).not.toHaveBeenCalled();
  });

  it('asks the channel the user chose (kept on the device)', async () => {
    const updates = fakeUpdates(null);
    const storage = createMemoryStorage();
    const flow = controller(updates, { storage });
    await flow.check();
    flow.setChannel('beta');
    expect(storage.get(UPDATE_CHANNEL_KEY)).toBe('beta');
    // The finished check spoke for the other channel.
    expect(flow.state().kind).toBe('idle');
    await flow.check();
    expect(updates.check).toHaveBeenLastCalledWith('beta');
    expect(controller(updates, { storage }).channel()).toBe('beta');
  });

  it('ignores a stored channel it does not know', () => {
    const storage = createMemoryStorage();
    storage.set(UPDATE_CHANNEL_KEY, 'nightly');
    expect(controller(fakeUpdates(), { storage }).channel()).toBe('stable');
  });

  it('fails quietly with a content-free log line; a build without a key is unavailable for good', async () => {
    const log = vi.fn();
    const broken = fakeUpdates();
    broken.download.mockRejectedValueOnce(new Error('failed'));
    const flow = controller(broken, { log });
    await flow.check();
    expect(flow.state()).toEqual({ kind: 'failed' });
    expect(log).toHaveBeenCalledWith('warn', 'update.failed', { code: 'failed' });

    const unconfigured = fakeUpdates();
    unconfigured.check.mockRejectedValue(new Error('not-configured'));
    const off = controller(unconfigured, { log });
    await off.check();
    expect(off.state()).toEqual({ kind: 'unavailable' });
    await off.check();
    expect(unconfigured.check).toHaveBeenCalledOnce();
  });

  it('reports a failed installation as failed', async () => {
    const updates = fakeUpdates();
    updates.install.mockRejectedValueOnce(new Error('failed'));
    const flow = controller(updates);
    await flow.check();
    await flow.restart();
    expect(flow.state()).toEqual({ kind: 'failed' });
    expect(updates.restart).not.toHaveBeenCalled();
  });
});

describe('UpdatePrompt', () => {
  it('checks at start, then shows "Version … is ready · Restart" once', async () => {
    const updates = fakeUpdates();
    const services = createTestServices({ platform: createFakePlatform({ updates }) });
    render(
      <TestProviders services={services}>
        <UpdatePrompt />
      </TestProviders>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(updates.check).toHaveBeenCalledOnce();
    expect(toast.show).toHaveBeenCalledOnce();
    const shown = toast.show.mock.calls[0]?.[0] as { title: string; action: { label: string; onClick: () => void } };
    expect(shown.title).toBe(t('lifecycle.update.ready', { version: '2.5.0' }));
    expect(shown.action.label).toBe(t('lifecycle.update.restart'));
    await act(async () => {
      shown.action.onClick();
      await Promise.resolve();
    });
    expect(updates.install).toHaveBeenCalledOnce();
  });

  it('checks again on its interval', async () => {
    vi.useFakeTimers();
    try {
      const updates = fakeUpdates(null);
      const services = createTestServices({ platform: createFakePlatform({ updates }) });
      render(
        <TestProviders services={services}>
          <UpdatePrompt intervalMs={1000} />
        </TestProviders>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500);
      });
      expect(updates.check).toHaveBeenCalledTimes(3);
      expect(toast.show).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing where the platform has no updates', () => {
    const services = createTestServices();
    render(
      <TestProviders services={services}>
        <UpdatePrompt />
      </TestProviders>,
    );
    expect(toast.show).not.toHaveBeenCalled();
  });
});

describe('Settings › Updates', () => {
  it('is contributed to the settings dialog', () => {
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).toContain('shell-updates');
  });

  it('switches the channel and checks on request', async () => {
    const updates = fakeUpdates(null);
    const services = createTestServices({ platform: createFakePlatform({ updates }) });
    render(
      <TestProviders services={services}>
        <UpdatesSection />
      </TestProviders>,
    );
    expect(screen.getByText(t('ui.updateStatus.idle', { version: __APP_VERSION__ }))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.updateStatus.check') }));
    expect(updates.check).toHaveBeenLastCalledWith('stable');
    expect(await screen.findByText(t('ui.updateStatus.upToDate', { version: __APP_VERSION__ }))).toBeInTheDocument();

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: t('lifecycle.update.settings.channel') }),
      'beta',
    );
    expect(services.platform.storage.get(UPDATE_CHANNEL_KEY)).toBe('beta');
    await userEvent.click(screen.getByRole('button', { name: t('ui.updateStatus.check') }));
    expect(updates.check).toHaveBeenLastCalledWith('beta');
  });

  it('says the app is updated for you where the platform has no updates', () => {
    render(
      <TestProviders services={createTestServices()}>
        <UpdatesSection />
      </TestProviders>,
    );
    expect(screen.getByText(t('lifecycle.update.settings.notHere'))).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
