/**
 * Off state of the `personalize` group: Settings has no Accessibility section and no theme picker, stored choices
 * are ignored (no attribute but the OS-resolved motion), and the account is never asked.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { buildRoutes } from '../../../src/app/router.tsx';
import { t } from '../../../src/copy/index.ts';
import {
  createFakeApi,
  createFakeLayoutController,
  createFakePlatform,
  createMemoryStorage,
  createTestServices,
  renderRoutes,
} from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    personalize: { accessibility: false, readingFont: false, themes: false, sync: false },
    lifecycle: { statusChecks: false },
  }),
);

afterEach(cleanup);

describe('personalize off', () => {
  it('no settings, no attributes from stored choices, no requests', async () => {
    const fail = vi.fn(() => Promise.reject(new Error('must not be called')));
    const storage = createMemoryStorage({
      [STORAGE_KEYS.personalize]: JSON.stringify({ theme: 'dusk', textSize: 'largest', contrast: 'more' }),
    });
    renderRoutes(buildRoutes(false), {
      services: createTestServices({
        platform: createFakePlatform({}, storage),
        api: createFakeApi({
          getDisplayPreferences: fail,
          updateDisplayPreferences: fail,
          getSettings: () => new Promise(() => undefined),
          getNotificationCount: () => Promise.resolve({ unreadCount: 0 }),
          subscribe: () => () => undefined,
        }),
      }),
      layout: createFakeLayoutController('expanded'),
      initialEntries: ['/no-such-page?settings=appearance'],
    });
    expect(await screen.findByRole('dialog', { name: t('shell.routes.settings') })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: t('settings.appearance.title') })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: t('personalize.accessibility.title') })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: t('personalize.themes.label') })).toBeNull();
    const root = document.documentElement;
    for (const name of ['data-brand-theme', 'data-text-size', 'data-high-contrast']) {
      expect(root.hasAttribute(name), name).toBe(false);
    }
    expect(fail).not.toHaveBeenCalled();
  });
});
