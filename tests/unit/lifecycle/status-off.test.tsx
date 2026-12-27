/**
 * Off state of `lifecycle.statusChecks`: the shell never asks for the service status, shows no banner and no update
 * screen (the fake API fails the test on any `getServiceStatus` call).
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRoutes } from '../../../src/app/router.tsx';
import { createFakeApi, createFakeLayoutController, createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    lifecycle: { statusChecks: false },
  }),
);

afterEach(cleanup);

describe('lifecycle.statusChecks off', () => {
  it('no status request, the shell as always', async () => {
    const getServiceStatus = vi.fn(() => Promise.reject(new Error('must not be called')));
    renderRoutes(buildRoutes(false), {
      services: createTestServices({
        api: createFakeApi({
          getServiceStatus,
          getNotificationCount: () => Promise.resolve({ unreadCount: 0 }),
          subscribe: () => () => undefined,
        }),
      }),
      layout: createFakeLayoutController('expanded'),
      initialEntries: ['/no-such-page'],
    });
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(getServiceStatus).not.toHaveBeenCalled();
  });
});
