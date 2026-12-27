/**
 * The "Update required" screen without the updater (`lifecycle.statusChecks` ON, `lifecycle.autoUpdate` pinned OFF,
 * as on the web and in every build but the desktop production one): a desktop app with no update page from the server
 * opens the download page and never touches an updater; a phone has only "Check again" (its store updates it). The
 * server's update page and the web app are in ./status.test.tsx; the updater in ./update-required-updater.test.tsx.
 */
import { brand } from '#brand';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServiceStatus } from '../../../src/api/contract/index.ts';
import { StatusGate } from '../../../src/app/lifecycle/status/StatusGate.tsx';
import { downloadPageUrl } from '../../../src/app/lifecycle/status/use-service-status.ts';
import { t } from '../../../src/copy/index.ts';
import type { Platform, PlatformUpdates } from '../../../src/platform/index.ts';
import { createFakeApi, createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    lifecycle: { statusChecks: true, autoUpdate: false },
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

function renderGate(platform: Partial<Platform>) {
  const services = createTestServices({
    platform: createFakePlatform({ kind: 'tauri', ...platform }),
    api: createFakeApi({ getServiceStatus: () => Promise.resolve(REQUIRED) }),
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

describe('"Get the update" without the updater', () => {
  it('the download page is the brand’s home page’s /download', () => {
    expect(downloadPageUrl()).toBe(`${brand.app.homepage.replace(/\/+$/, '')}/download`);
    expect(downloadPageUrl()).toMatch(/^https:\/\/[^/]+\/download$/);
  });

  it('a desktop app opens the download page and never asks an updater', async () => {
    const user = userEvent.setup();
    const check = vi.fn<PlatformUpdates['check']>(() => Promise.resolve(null));
    const updates: PlatformUpdates = {
      check,
      download: () => Promise.resolve(),
      install: () => Promise.resolve(),
      restart: () => Promise.resolve(),
    };
    const platform = renderGate({ os: 'windows', updates });
    await user.click(await screen.findByRole('button', { name: t('lifecycle.status.updateRequired.action') }));
    expect(platform.mocks.openExternal).toHaveBeenCalledWith(downloadPageUrl());
    expect(check).not.toHaveBeenCalled();
  });

  it('a phone without an update page has only "Check again"', async () => {
    renderGate({ os: 'android', formFactor: 'mobile' });
    expect(await screen.findByRole('button', { name: t('lifecycle.status.updateRequired.retry') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('lifecycle.status.updateRequired.action') })).toBeNull();
  });
});
