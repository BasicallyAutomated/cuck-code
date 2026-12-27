/**
 * Route error boundaries: a failing page renders inside the shell (navigation keeps working); a failing
 * shell falls back to the app-level boundary. Both use catalog copy and log content-free lines only.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { RouteObject } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazyRouteModule } from '../../../src/app/router.tsx';
import { paths, ROUTE_SEGMENTS } from '../../../src/app/routes.ts';
import { AppShell } from '../../../src/app/shell/AppShell.tsx';
import { AppErrorBoundary, PageErrorBoundary } from '../../../src/app/shell/RouteErrorBoundary.tsx';
import { t } from '../../../src/copy/index.ts';
import { createFakeLayoutController, createTestServices, renderRoutes } from './harness.tsx';

const SECRET = 'message text that must never reach a log';

function Exploding(): never {
  throw new Error(SECRET);
}

function routes(page: RouteObject, root: Partial<RouteObject> = {}): RouteObject[] {
  return [
    {
      id: 'root',
      path: '/',
      Component: AppShell,
      ErrorBoundary: AppErrorBoundary,
      ...root,
      children: [{ id: 'page', ErrorBoundary: PageErrorBoundary, children: [page] }],
    } as RouteObject,
  ];
}

beforeEach(() => {
  // React reports errors caught by boundaries on the console; they are expected here.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('route error boundaries', () => {
  it('a page that throws renders the page error inside the shell', async () => {
    const services = createTestServices();
    renderRoutes(
      routes({
        id: 'gallery',
        path: ROUTE_SEGMENTS.gallery,
        handle: { pageId: 'gallery', titleKey: 'shell.routes.gallery' },
        Component: Exploding,
      }),
      { services, layout: createFakeLayoutController('expanded'), initialEntries: [paths.route('gallery')] },
    );
    expect(await screen.findByRole('heading', { level: 1, name: t('shell.pageError.title') })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: t('shell.primaryNav') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
    expect(screen.queryByText(SECRET)).not.toBeInTheDocument();
    // Logged from an effect, which may run after the fallback is on screen: wait for it.
    await waitFor(() => {
      expect(services.platform.mocks.log).toHaveBeenCalledWith('error', 'route.error', {
        scope: 'page',
        kind: 'Error',
      });
    });
    expect(JSON.stringify(services.platform.mocks.log.mock.calls)).not.toContain(SECRET);
  });

  it('a page module that fails to load (e.g. a missing chunk) is a page error too', async () => {
    const services = createTestServices();
    renderRoutes(
      routes({
        id: 'gallery',
        path: ROUTE_SEGMENTS.gallery,
        handle: { pageId: 'gallery', titleKey: 'shell.routes.gallery' },
        lazy: lazyRouteModule(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))),
      }),
      { services, layout: createFakeLayoutController('compact'), initialEntries: [paths.route('gallery')] },
    );
    expect(await screen.findByRole('heading', { level: 1, name: t('shell.pageError.title') })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: t('shell.primaryNav') })).toBeInTheDocument();
    // Logged from an effect, which may run after the fallback is on screen: wait for it.
    await waitFor(() => {
      expect(services.platform.mocks.log).toHaveBeenCalledWith('error', 'route.error', {
        scope: 'page',
        kind: 'TypeError',
      });
    });
  });

  it('a failing shell falls back to the app boundary with a reload action', async () => {
    const services = createTestServices();
    renderRoutes(
      routes({ id: 'gallery', path: ROUTE_SEGMENTS.gallery, Component: () => null }, { Component: Exploding }),
      {
        services,
        initialEntries: [paths.route('gallery')],
      },
    );
    expect(await screen.findByRole('heading', { level: 1, name: t('shell.appError.title') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('shell.appError.reload') })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(services.platform.mocks.log).toHaveBeenCalledWith('error', 'route.error', { scope: 'app', kind: 'Error' });
    });
  });
});
