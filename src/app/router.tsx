/**
 * The router, built from the enabled features' routes (src/app/features) plus the core routes (src/app/routes.ts)
 * — react-router 8 data mode:
 *
 *   root      AppShell (layout) · AppErrorBoundary (the shell itself failed)
 *   └ page    pathless · PageErrorBoundary (a page failed; the shell stays) · HydrateFallback (first load)
 *     ├ index           → replace-redirect to the default route (DEFAULT_FEATURE, else the first nav feature)
 *     ├ <route id>      one object-form lazy route per feature/core route; `optionalParam` adds `/:param?`
 *     │                 (dev-only routes — the gallery — only when __DEV_SURFACES__)
 *     └ *               NotFound
 *   print       `/print/:kind/:id`, beside root (capability `export.pdf`, src/app/export): the print view, outside
 *               the shell so the page alone prints
 *
 * There are no auth or privacy routes. The first-run onboarding (accounts plan, 2026-12-01, reversing L.11's
 * "no accounts") is a gate around the shell (src/app/shell/onboarding), not a page; the LAN page signs in at its
 * gateway, before the app loads.
 *
 * Every page route carries a static `handle` ({ pageId, titleKey }) so the shell knows the current page —
 * for the nav, RouteFocus and the title — even before its lazy module has loaded.
 */
import type { ComponentType } from 'react';
import { createBrowserRouter, replace, type RouteObject } from 'react-router';
import { CAPABILITIES } from '../../config/capabilities.ts';
import { NotFound } from './NotFound.tsx';
import { appFeatures, ENABLED_FEATURES, type FeatureId } from './features/registry.ts';
import { appBasename, pageRoutes, paths, ROUTE_SEGMENTS, type RouteDef } from './routes.ts';
import { AppShell } from './shell/AppShell.tsx';
import { PageFallback } from './shell/PageFallback.tsx';
import type { PageRouteHandle } from './shell/route-handle.ts';
import { AppErrorBoundary, PageErrorBoundary } from './shell/RouteErrorBoundary.tsx';
import { PRINT_ROUTE_ID, PRINT_ROUTE_PATH, printViewModule } from './export/routes.ts';

export const ROOT_ROUTE_ID = 'root';
export const PAGE_LAYOUT_ROUTE_ID = 'page';
export const INDEX_ROUTE_ID = 'index';
export const NOT_FOUND_ROUTE_ID = 'notFound';

/** `segment`, or `segment/:param?` for a route with an optional param (chat: one page, one id, with or without). */
export function routePath(route: RouteDef): string {
  const segment = ROUTE_SEGMENTS[route.id];
  return route.optionalParam === undefined ? segment : `${segment}/:${route.optionalParam}?`;
}

/**
 * Object-form lazy for a route module: only the component is code-split; matching and the handle stay static.
 *
 * react-router 8.4 swallows a rejected object-form `lazy.Component` (the route then renders NOTHING — a blank
 * page after, say, a deploy removed the old chunk). A failed import therefore resolves to a component that
 * throws the import error while rendering, which lands in the page error boundary like any other page failure.
 */
export function lazyRouteModule(load: RouteDef['load']): NonNullable<RouteObject['lazy']> {
  return {
    Component: () => load().then((module) => module.Component, failedRouteModule),
  };
}

function failedRouteModule(error: unknown): ComponentType {
  const failure = error instanceof Error ? error : new Error(String(error));
  return function FailedRouteModule(): never {
    throw failure;
  };
}

function pageRoute(route: RouteDef): RouteObject {
  const handle: PageRouteHandle = {
    pageId: route.id,
    titleKey: route.titleKey,
    ...(route.sidebarKey === undefined ? {} : { sidebarKey: route.sidebarKey }),
  };
  return { id: route.id, path: routePath(route), handle, lazy: lazyRouteModule(route.load) };
}

/**
 * Reach's routes (capability group `reach`): `/l/*`, where a deep link resolves to a feature's page or the not-found
 * page (`reach.deepLinks`), and `/share`, the share target's "Share to…" picker (`reach.shareTarget`; dev and e2e
 * builds route it always, for `?shareTarget`).
 */
function reachRoutes(devSurfaces: boolean): RouteObject[] {
  return [
    ...(CAPABILITIES.reach.deepLinks
      ? [
          {
            id: 'link',
            path: `${ROUTE_SEGMENTS.link}/*`,
            handle: { pageId: 'link', titleKey: 'shell.routes.link' } satisfies PageRouteHandle,
            lazy: lazyRouteModule(() => import('./deep-links/LinkRoute.tsx')),
          },
        ]
      : []),
    ...(CAPABILITIES.reach.shareTarget || devSurfaces
      ? [pageRoute({ id: 'share', titleKey: 'shell.routes.share', load: () => import('./share/SharePage.tsx') })]
      : []),
  ];
}

/** The print view's route (outside the shell), or nothing when `export.pdf` is off (`load`: a seam for tests). */
export function printRoutes(load: RouteDef['load'] | null = printViewModule()): RouteObject[] {
  if (load === null) return [];
  return [
    {
      id: PRINT_ROUTE_ID,
      path: PRINT_ROUTE_PATH,
      ErrorBoundary: AppErrorBoundary,
      HydrateFallback: PageFallback,
      lazy: lazyRouteModule(load),
    },
  ];
}

/**
 * Route objects for the app (exported for tests, which mount them in a memory router). `enabled` defaults to
 * config/features.ts; tests pass other lists to prove a disabled feature leaves no route behind.
 */
export function buildRoutes(devSurfaces: boolean, enabled: readonly FeatureId[] = ENABLED_FEATURES): RouteObject[] {
  const features = appFeatures(enabled, devSurfaces);
  const home = paths.route(features.defaultRoute.id);
  const notFoundHandle: PageRouteHandle = { pageId: 'notFound', titleKey: 'shell.notFound.title' };
  return [
    {
      id: ROOT_ROUTE_ID,
      path: '/',
      Component: AppShell,
      ErrorBoundary: AppErrorBoundary,
      children: [
        {
          id: PAGE_LAYOUT_ROUTE_ID,
          ErrorBoundary: PageErrorBoundary,
          HydrateFallback: PageFallback,
          children: [
            { id: INDEX_ROUTE_ID, index: true, loader: () => replace(home) },
            ...pageRoutes(features.routes, devSurfaces).map(pageRoute),
            ...reachRoutes(devSurfaces),
            { id: NOT_FOUND_ROUTE_ID, path: '*', Component: NotFound, handle: notFoundHandle },
          ],
        },
      ],
    },
    ...printRoutes(),
  ];
}

export type AppRouter = ReturnType<typeof createBrowserRouter>;

/**
 * The app's browser router (browser history on the web and in Tauri, whose asset handler serves index.html). Its
 * basename is the build's base (the hub build lives under the plugin's frame door), so `paths.*` stay root-relative.
 */
export function createAppRouter(basename: string = appBasename()): AppRouter {
  return createBrowserRouter(buildRoutes(__DEV_SURFACES__), { basename });
}
