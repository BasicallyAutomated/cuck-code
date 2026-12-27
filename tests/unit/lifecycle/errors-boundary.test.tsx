/**
 * `lifecycle.errorReporting` ON (pinned): a render error the app-level route boundary catches reaches
 * `Platform.reportError` as a fatal `render` report, and the page on screen is the reports' route. Off:
 * ./errors-off.test.tsx.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startErrorReporting } from '../../../src/app/lifecycle/errors/start.ts';
import { AppErrorBoundary } from '../../../src/app/shell/RouteErrorBoundary.tsx';
import { t } from '../../../src/copy/index.ts';
import { createFakePlatform, createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { lifecycle: { errorReporting: true } }),
);

afterEach(cleanup);

function Broken(): never {
  throw new TypeError('render failed for robin@example.com');
}

describe('lifecycle.errorReporting on', () => {
  it('reports what the app boundary caught, scrubbed and fatal', async () => {
    const platform = createFakePlatform();
    const { stop } = startErrorReporting(platform, new EventTarget() as unknown as Window);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderRoutes([{ path: '/', element: <Broken />, errorElement: <AppErrorBoundary /> }], {
      services: createTestServices({ platform }),
      initialEntries: ['/'],
    });
    expect(await screen.findByRole('heading', { name: t('shell.appError.title') })).toBeInTheDocument();
    await waitFor(() => {
      expect(platform.mocks.reportError).toHaveBeenCalledOnce();
    });
    expect(platform.mocks.reportError.mock.calls[0]?.[0]).toMatchObject({
      source: 'render',
      name: 'TypeError',
      message: 'render failed for [email]',
      fatal: true,
    });
    stop();
  });
});
