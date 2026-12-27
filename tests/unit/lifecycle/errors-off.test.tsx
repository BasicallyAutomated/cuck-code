/**
 * `lifecycle.errorReporting` OFF (pinned): the route boundaries report nothing (the reporter is never created by
 * them), and the shell mounts no route tracker — a render error is still shown and logged as before.
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentErrorReporter } from '../../../src/app/lifecycle/errors/reporter.ts';
import { buildRoutes } from '../../../src/app/router.tsx';
import { AppErrorBoundary } from '../../../src/app/shell/RouteErrorBoundary.tsx';
import { t } from '../../../src/copy/index.ts';
import {
  createFakeApi,
  createFakeLayoutController,
  createFakePlatform,
  createTestServices,
  renderRoutes,
} from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    lifecycle: { errorReporting: false, statusChecks: false },
  }),
);

afterEach(cleanup);

function Broken(): never {
  throw new TypeError('render failed');
}

describe('lifecycle.errorReporting off', () => {
  it('a caught render error is shown and logged, never reported', async () => {
    const platform = createFakePlatform();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderRoutes([{ path: '/', element: <Broken />, errorElement: <AppErrorBoundary /> }], {
      services: createTestServices({ platform }),
      initialEntries: ['/'],
    });
    expect(await screen.findByRole('heading', { name: t('shell.appError.title') })).toBeInTheDocument();
    expect(platform.mocks.log).toHaveBeenCalledWith('error', 'route.error', expect.anything());
    expect(platform.mocks.reportError).not.toHaveBeenCalled();
  });

  it('the shell starts no reporter', async () => {
    renderRoutes(buildRoutes(false), {
      services: createTestServices({
        api: createFakeApi({
          getNotificationCount: () => Promise.resolve({ unreadCount: 0 }),
          subscribe: () => () => undefined,
        }),
      }),
      layout: createFakeLayoutController('expanded'),
      initialEntries: ['/no-such-page'],
    });
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
    expect(currentErrorReporter()).toBeNull();
  });
});
