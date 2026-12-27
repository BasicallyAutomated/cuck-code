/**
 * The router is derived from the enabled feature manifests plus the core routes: ids, paths, lazy modules, handles,
 * redirect, catch-all — and a disabled feature leaves no route behind.
 */
import { createMemoryRouter, matchRoutes, type RouteObject } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import {
  buildRoutes,
  INDEX_ROUTE_ID,
  NOT_FOUND_ROUTE_ID,
  PAGE_LAYOUT_ROUTE_ID,
  ROOT_ROUTE_ID,
} from '../../../src/app/router.tsx';
import { DEFAULT_FEATURE } from '../../../config/features.ts';
import { appFeatures, ENABLED_FEATURES, FEATURE_REGISTRY, type FeatureId } from '../../../src/app/features/registry.ts';
import { CONVERSATION_PARAM, CORE_ROUTES, paths, ROUTE_SEGMENTS, type RouteDef } from '../../../src/app/routes.ts';
import { AppShell } from '../../../src/app/shell/AppShell.tsx';
import { isPageRouteHandle } from '../../../src/app/shell/route-handle.ts';

// Pins the switches these tests exercise, so they hold whatever config/capabilities.ts ships
// (`pnpm check:capabilities` runs them with each switch flipped).
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    reach: { deepLinks: true, shareTarget: false },
    // The print view routes beside the shell (tests/unit/export covers it); off, the tree is the shell alone.
    export: { pdf: false },
  }),
);

/** Every routed page for a build: the enabled features' routes, then the core routes. */
function expectedRoutes(devSurfaces: boolean, enabled?: readonly FeatureId[]): RouteDef[] {
  const core: readonly RouteDef[] = CORE_ROUTES;
  return [
    ...appFeatures(enabled, devSurfaces).routes,
    ...core.filter((route) => devSurfaces || route.devOnly !== true),
  ];
}

function pageRoutes(routes: RouteObject[]): RouteObject[] {
  const root = routes[0];
  const page = root?.children?.[0];
  if (!root || !page?.children) throw new Error('unexpected route tree');
  return page.children;
}

function leafId(routes: RouteObject[], pathname: string): string | undefined {
  return matchRoutes(routes, pathname)?.at(-1)?.route.id;
}

describe('buildRoutes', () => {
  it('nests every page under the shell layout and a pathless page layout', () => {
    const [root, ...rest] = buildRoutes(false);
    // Nothing beside the shell (L.11: no auth or privacy pages).
    expect(rest.map((route) => route.id)).toEqual([]);
    expect(root).toMatchObject({ id: ROOT_ROUTE_ID, path: '/', Component: AppShell });
    expect(root?.ErrorBoundary).toBeTypeOf('function');
    const page = root?.children?.[0];
    expect(page).toMatchObject({ id: PAGE_LAYOUT_ROUTE_ID });
    expect(page?.path).toBeUndefined();
    expect(page?.ErrorBoundary).toBeTypeOf('function');
    expect(page?.HydrateFallback).toBeTypeOf('function');
  });

  it('has one lazy route per enabled feature route and core route (minus dev-only ones), plus index and catch-all', () => {
    const production = pageRoutes(buildRoutes(false)).map((route) => route.id);
    const expected = expectedRoutes(false).map((route) => route.id);
    // Reach's routes follow the features' (src/app/router.tsx › reachRoutes): `/l/*`, and `/share` on dev surfaces.
    expect(production).toEqual([INDEX_ROUTE_ID, ...expected, 'link', NOT_FOUND_ROUTE_ID]);
    expect(expected).toEqual(expect.arrayContaining([...ENABLED_FEATURES, 'settings']));

    const dev = pageRoutes(buildRoutes(true)).map((route) => route.id);
    expect(dev).toEqual([
      INDEX_ROUTE_ID,
      ...expectedRoutes(true).map((route) => route.id),
      'link',
      'share',
      NOT_FOUND_ROUTE_ID,
    ]);
    expect(dev).toContain('gallery');
  });

  // One case per route (not one loop): each case imports that route's lazy module, which transforms the feature's
  // whole module graph on a cold cache. Per-route cases keep each under the timeout as features are added, and
  // let the runner spread them across workers.
  it.each(expectedRoutes(true).map((expected) => [expected.id, expected] as const))(
    'derives the path, title and object-form lazy module of %s from its manifest',
    async (id, expected) => {
      const route = pageRoutes(buildRoutes(true)).find((candidate) => candidate.id === id);
      const segment = ROUTE_SEGMENTS[id];
      const expectedPath = expected.optionalParam === undefined ? segment : `${segment}/:${expected.optionalParam}?`;
      expect(route?.path, id).toBe(expectedPath);
      expect(route?.handle, id).toEqual({
        pageId: id,
        titleKey: expected.titleKey,
        ...(expected.sidebarKey === undefined ? {} : { sidebarKey: expected.sidebarKey }),
      });
      expect(isPageRouteHandle(route?.handle)).toBe(true);
      // Object form: only the component is lazy, so matching and the handle never wait for a chunk.
      const lazy = route?.lazy;
      if (typeof lazy !== 'object') throw new Error(`${id}: expected object-form lazy`);
      const { Component } = await expected.load();
      await expect(lazy.Component?.()).resolves.toBe(Component);
    },
  );

  it.each([...ENABLED_FEATURES])(
    'with %s disabled it has no route: its path renders the catch-all, the others still route',
    (disabled) => {
      // By position, not by comparing ids: once every feature but chat is removed, the id type is the literal
      // 'chat' and lint would call a comparison constant.
      const rest = ENABLED_FEATURES.toSpliced(ENABLED_FEATURES.indexOf(disabled), 1);
      if (rest.length === 0) return;
      const routes = buildRoutes(false, rest);
      expect(pageRoutes(routes).map((route) => route.id)).not.toContain(disabled);
      expect(leafId(routes, paths.route(disabled))).toBe(NOT_FOUND_ROUTE_ID);
      for (const feature of rest) expect(leafId(routes, paths.route(feature))).toBe(feature);
      expect(leafId(routes, paths.route('settings'))).toBe('settings');
    },
  );

  it('with the default feature disabled, / lands on the first enabled nav feature', async () => {
    const rest = ENABLED_FEATURES.filter((feature) => feature !== DEFAULT_FEATURE);
    const landing = rest.find((feature) => FEATURE_REGISTRY[feature].nav !== undefined) ?? rest[0];
    if (landing === undefined) return;
    const router = createMemoryRouter(buildRoutes(false, rest), { initialEntries: ['/'] });
    await expect.poll(() => router.state.location.pathname).toBe(paths.route(landing));
    router.dispose();
  });

  it('matches the chat route with and without a conversation id, one route id for both', () => {
    const routes = buildRoutes(false, ['chat']);
    expect(leafId(routes, paths.route('chat'))).toBe('chat');
    expect(leafId(routes, paths.conversation('c-42'))).toBe('chat');
    expect(matchRoutes(routes, paths.conversation('c 42'))?.at(-1)?.params).toEqual({
      [CONVERSATION_PARAM]: 'c 42',
    });
  });

  it('routes the gallery only with dev surfaces; elsewhere it is a 404', () => {
    expect(leafId(buildRoutes(true), paths.route('gallery'))).toBe('gallery');
    expect(leafId(buildRoutes(false), paths.route('gallery'))).toBe(NOT_FOUND_ROUTE_ID);
  });

  it('sends unknown paths to the catch-all page', () => {
    const routes = buildRoutes(false);
    expect(leafId(routes, '/definitely/not/a/page')).toBe(NOT_FOUND_ROUTE_ID);
    const notFound = pageRoutes(routes).find((route) => route.id === NOT_FOUND_ROUTE_ID);
    expect(notFound?.handle).toEqual({ pageId: 'notFound', titleKey: 'shell.notFound.title' });
  });

  it('replace-redirects / to the default route', async () => {
    const router = createMemoryRouter(buildRoutes(false), { initialEntries: ['/'] });
    await expect.poll(() => router.state.location.pathname).toBe(paths.home());
    // A replace: Back must not return to the bare origin, which would redirect straight back.
    expect(router.state.historyAction).toBe('REPLACE');
    router.dispose();
  });
});
