/**
 * The service status (capability `lifecycle.statusChecks`, pinned ON here): version order, the verdict, the
 * "Update required" screen standing instead of the shell, and the maintenance / degraded banners. The off state is
 * in ./status-off.test.tsx.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServiceStatus } from '../../../src/api/contract/index.ts';
import { compareVersions, isBelowMinimum } from '../../../src/app/lifecycle/status/version.ts';
import { clientPlatform, devStatus, verdictOf } from '../../../src/app/lifecycle/status/use-service-status.ts';
import { buildRoutes } from '../../../src/app/router.tsx';
import { t } from '../../../src/copy/index.ts';
import { createFakeApi, createFakeLayoutController, createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    lifecycle: { statusChecks: true },
  }),
);

afterEach(cleanup);

const OK: ServiceStatus = {
  state: 'ok',
  minClientVersion: null,
  latestVersion: null,
  until: null,
  statusUrl: null,
  updateUrl: null,
};

describe('compareVersions', () => {
  it('orders by semver, pre-releases before their release', () => {
    const ordered = [
      '0.9.9',
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0',
      '1.2.0',
      '1.10.0',
    ];
    for (const [index, version] of ordered.entries()) {
      const next = ordered[index + 1];
      if (next === undefined) continue;
      expect(compareVersions(version, next), `${version} < ${next}`).toBe(-1);
      expect(compareVersions(next, version), `${next} > ${version}`).toBe(1);
    }
    expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
  });

  it('refuses what is not a version, and an unreadable minimum locks nobody out', () => {
    expect(compareVersions('1.0', '1.0.0')).toBeNull();
    expect(compareVersions('1.0.0+build', '1.0.0')).toBeNull();
    expect(isBelowMinimum('1.0.0', 'soon')).toBe(false);
    expect(isBelowMinimum('1.0.0', null)).toBe(false);
    expect(isBelowMinimum('1.0.0', '1.0.1')).toBe(true);
    expect(isBelowMinimum('1.0.1', '1.0.1')).toBe(false);
  });
});

describe('verdictOf', () => {
  it('no answer (or a failed check) is ok; below the minimum is update-required, whatever the state', () => {
    expect(verdictOf(undefined, '1.0.0')).toEqual({ kind: 'ok' });
    expect(verdictOf(OK, '1.0.0')).toEqual({ kind: 'ok' });
    const old = { ...OK, state: 'maintenance', minClientVersion: '2.0.0' } as const;
    expect(verdictOf(old, '1.0.0')).toEqual({ kind: 'update-required', status: old });
    const maintenance = { ...OK, state: 'maintenance' } as const;
    expect(verdictOf(maintenance, '1.0.0')).toEqual({ kind: 'notice', state: 'maintenance', status: maintenance });
  });

  it('asks as the right platform', () => {
    expect(clientPlatform({ kind: 'web', os: 'android' })).toBe('web');
    expect(clientPlatform({ kind: 'tauri', os: 'android' })).toBe('android');
    expect(clientPlatform({ kind: 'tauri', os: 'ios' })).toBe('ios');
    expect(clientPlatform({ kind: 'tauri', os: 'windows' })).toBe('desktop');
  });

  it('the dev override only knows its three states', () => {
    expect(devStatus('maintenance')?.state).toBe('maintenance');
    expect(verdictOf(devStatus('update-required') ?? undefined, __APP_VERSION__).kind).toBe('update-required');
    expect(devStatus('nonsense')).toBeNull();
    expect(devStatus(null)).toBeNull();
  });
});

function renderShell(status: ServiceStatus | Error) {
  const getServiceStatus = vi.fn(() => (status instanceof Error ? Promise.reject(status) : Promise.resolve(status)));
  const services = createTestServices({
    api: createFakeApi({
      getServiceStatus,
      getNotificationCount: () => Promise.resolve({ unreadCount: 0 }),
      subscribe: () => () => undefined,
    }),
  });
  renderRoutes(buildRoutes(false), {
    services,
    layout: createFakeLayoutController('expanded'),
    initialEntries: ['/no-such-page'],
  });
  return { getServiceStatus, platform: services.platform };
}

describe('the shell gate', () => {
  it('asks with this build’s platform and version', async () => {
    const { getServiceStatus } = renderShell(OK);
    await waitFor(() => {
      expect(getServiceStatus).toHaveBeenCalledWith({ platform: 'web', version: __APP_VERSION__ }, expect.anything());
    });
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: t('lifecycle.status.maintenance.title') })).toBeNull();
  });

  it('below the minimum: the update screen instead of the app, the update page opened outside', async () => {
    const user = userEvent.setup();
    const { platform } = renderShell({ ...OK, minClientVersion: '999.0.0', updateUrl: 'https://example.com/get' });
    const heading = await screen.findByRole('heading', { level: 1, name: t('lifecycle.status.updateRequired.title') });
    expect(heading).toHaveFocus();
    expect(screen.queryByRole('navigation')).toBeNull();
    await user.click(screen.getByRole('button', { name: t('lifecycle.status.updateRequired.action') }));
    expect(platform.mocks.openExternal).toHaveBeenCalledWith('https://example.com/get');
    expect(screen.getByRole('button', { name: t('lifecycle.status.updateRequired.retry') })).toBeInTheDocument();
  });

  it('maintenance: a banner above the page with the status page, dismissible', async () => {
    const user = userEvent.setup();
    const { platform } = renderShell({ ...OK, state: 'maintenance', statusUrl: 'https://status.example.com' });
    const banner = await screen.findByRole('region', { name: t('lifecycle.status.maintenance.title') });
    expect(screen.getByRole('navigation')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('lifecycle.status.details') }));
    expect(platform.mocks.openExternal).toHaveBeenCalledWith('https://status.example.com');
    await user.click(screen.getByRole('button', { name: t('ui.banner.dismiss') }));
    expect(banner).not.toBeInTheDocument();
  });

  it('degraded: a quieter banner, no link when the server names none', async () => {
    renderShell({ ...OK, state: 'degraded' });
    expect(await screen.findByRole('region', { name: t('lifecycle.status.degraded.title') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('lifecycle.status.details') })).toBeNull();
  });

  it('a failed check never blocks the app', async () => {
    const { getServiceStatus } = renderShell(new Error('no status endpoint'));
    await waitFor(() => {
      expect(getServiceStatus).toHaveBeenCalled();
    });
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: t('lifecycle.status.updateRequired.title') })).toBeNull();
  });
});
