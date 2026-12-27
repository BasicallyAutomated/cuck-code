/**
 * Desktop auto-update OFF (CAPABILITIES.lifecycle.autoUpdate pinned false, the template's default): even on a
 * platform that offers updates, the shell never checks, never prompts, and settings has no Updates section.
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellServices } from '../../../src/app/shell/essentials.tsx';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import type { PlatformUpdates } from '../../../src/platform/index.ts';
import { createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    lifecycle: { autoUpdate: false, errorReporting: false },
    // Only the updater is under test: the other shell services stay out of the way.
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

afterEach(cleanup);

describe('autoUpdate off', () => {
  it('never asks the platform for updates', async () => {
    const check = vi.fn<PlatformUpdates['check']>(() => Promise.resolve(null));
    const updates: PlatformUpdates = {
      check,
      download: vi.fn(() => Promise.resolve()),
      install: vi.fn(() => Promise.resolve()),
      restart: vi.fn(() => Promise.resolve()),
    };
    render(
      <TestProviders services={createTestServices({ platform: createFakePlatform({ updates }) })}>
        <ShellServices />
      </TestProviders>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(check).not.toHaveBeenCalled();
  });

  it('contributes no Updates section to settings', () => {
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).not.toContain('shell-updates');
  });
});
