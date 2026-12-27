/**
 * The "Update required" screen in a desktop app that updates itself (`lifecycle.statusChecks` and
 * `lifecycle.autoUpdate` pinned ON): "Get the update" runs the updater (check, download, install, restart) instead of
 * opening a page, and falls back to the server's update page or the download page when the updater has nothing to
 * install. The screen without the updater is in ./update-required-off.test.tsx.
 */
import { brand } from '#brand';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServiceStatus } from '../../../src/api/contract/index.ts';
import { StatusGate } from '../../../src/app/lifecycle/status/StatusGate.tsx';
import { createUpdateController } from '../../../src/app/lifecycle/updates/update-controller.ts';
import { t } from '../../../src/copy/index.ts';
import type { AvailableUpdate, Platform, PlatformUpdates } from '../../../src/platform/index.ts';
import {
  createFakeApi,
  createFakePlatform,
  createMemoryStorage,
  createTestServices,
  TestProviders,
} from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    lifecycle: { statusChecks: true, autoUpdate: true },
  }),
);

afterEach(cleanup);

const REQUIRED: ServiceStatus = {
  state: 'ok',
  minClientVersion: '999.0.0',
  latestVersion: null,
  until: null,
  statusUrl: null,
  updateUrl: null,
};
const RELEASE: AvailableUpdate = { version: '999.0.0', currentVersion: __APP_VERSION__, date: null, notes: null };
const DOWNLOAD_PAGE = `${brand.app.homepage.replace(/\/+$/, '')}/download`;

function fakeUpdates(release: AvailableUpdate | null = RELEASE) {
  return {
    check: vi.fn<PlatformUpdates['check']>(() => Promise.resolve(release)),
    download: vi.fn<PlatformUpdates['download']>(() => Promise.resolve()),
    install: vi.fn<PlatformUpdates['install']>(() => Promise.resolve()),
    restart: vi.fn<PlatformUpdates['restart']>(() => Promise.resolve()),
  };
}

function renderGate(status: ServiceStatus, platform: Partial<Platform>) {
  const services = createTestServices({
    platform: createFakePlatform({ kind: 'tauri', os: 'linux', ...platform }),
    api: createFakeApi({ getServiceStatus: () => Promise.resolve(status) }),
  });
  render(
    <TestProviders services={services}>
      <StatusGate>
        <p>the app</p>
      </StatusGate>
    </TestProviders>,
  );
  return services.platform;
}

const getTheUpdate = () => screen.findByRole('button', { name: t('lifecycle.status.updateRequired.action') });

describe('"Get the update" with the updater', () => {
  it('downloads, installs and restarts into the update, busy meanwhile, opening nothing', async () => {
    const user = userEvent.setup();
    const updates = fakeUpdates();
    let finishDownload = (): void => undefined;
    updates.download.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishDownload = resolve;
        }),
    );
    const platform = renderGate(REQUIRED, { updates });
    const button = await getTheUpdate();
    expect(screen.queryByText('the app')).toBeNull();
    await user.click(button);
    expect(updates.check).toHaveBeenCalledWith('stable');
    await waitFor(() => {
      expect(updates.download).toHaveBeenCalledOnce();
    });
    expect(await getTheUpdate()).toHaveAttribute('aria-busy', 'true');
    expect(updates.install).not.toHaveBeenCalled();
    await act(async () => {
      finishDownload();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(updates.restart).toHaveBeenCalledOnce();
    });
    expect(updates.install.mock.invocationCallOrder[0]).toBeLessThan(updates.restart.mock.invocationCallOrder[0] ?? 0);
    expect(platform.mocks.openExternal).not.toHaveBeenCalled();
  });

  it('with nothing newer on the feed, opens the download page', async () => {
    const user = userEvent.setup();
    const updates = fakeUpdates(null);
    const platform = renderGate(REQUIRED, { updates });
    await user.click(await getTheUpdate());
    await waitFor(() => {
      expect(platform.mocks.openExternal).toHaveBeenCalledWith(DOWNLOAD_PAGE);
    });
    expect(updates.install).not.toHaveBeenCalled();
    expect(await getTheUpdate()).not.toHaveAttribute('aria-busy', 'true');
  });

  it('when the updater fails, opens the server’s update page', async () => {
    const user = userEvent.setup();
    const updates = fakeUpdates();
    updates.download.mockRejectedValueOnce(new Error('failed'));
    const platform = renderGate({ ...REQUIRED, updateUrl: 'https://example.com/get' }, { updates });
    await user.click(await getTheUpdate());
    await waitFor(() => {
      expect(platform.mocks.openExternal).toHaveBeenCalledWith('https://example.com/get');
    });
    expect(updates.restart).not.toHaveBeenCalled();
  });

  it('a desktop app without an updater opens the download page', async () => {
    const user = userEvent.setup();
    const platform = renderGate(REQUIRED, {});
    await user.click(await getTheUpdate());
    expect(platform.mocks.openExternal).toHaveBeenCalledWith(DOWNLOAD_PAGE);
  });
});

describe('updateNow', () => {
  const controller = (updates: PlatformUpdates) =>
    createUpdateController({ updates, storage: createMemoryStorage(), currentVersion: '1.0.0', log: vi.fn() });

  it('waits for a running check instead of starting another, then installs', async () => {
    const updates = fakeUpdates();
    const flow = controller(updates);
    const background = flow.check();
    await expect(flow.updateNow()).resolves.toBe(true);
    await background;
    expect(updates.check).toHaveBeenCalledOnce();
    expect(updates.install).toHaveBeenCalledOnce();
    expect(updates.restart).toHaveBeenCalledOnce();
  });

  it('installs a waiting update without checking again; false when nothing installs', async () => {
    const updates = fakeUpdates();
    const flow = controller(updates);
    await flow.check();
    await expect(flow.updateNow()).resolves.toBe(true);
    expect(updates.check).toHaveBeenCalledOnce();

    const broken = fakeUpdates();
    broken.install.mockRejectedValueOnce(new Error('failed'));
    await expect(controller(broken).updateNow()).resolves.toBe(false);
    expect(broken.restart).not.toHaveBeenCalled();
  });
});
