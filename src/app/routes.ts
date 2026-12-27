/**
 * Route registry. Feature routes come from the feature manifests (src/features/<id>/feature.ts, enabled in
 * config/features.ts, derived in src/app/features); this file adds the CORE routes that belong to no feature and
 * re-exports the path helpers. Router, nav, page titles, tests and links all derive from these.
 * Never write a route path literal anywhere else (lint: no string literals equal to registered paths).
 */
import type { FeatureRoute } from './features/manifest.ts';
import { loadCopy } from '../copy/index.ts';

/** The complete English catalog (the gallery's; folded out of production builds like the gallery). */
const completeCatalog: () => Promise<Readonly<Record<string, unknown>>> = __DEV_SURFACES__
  ? () => import('../copy/en/index.ts').then((module) => module.en)
  : () => Promise.resolve({});

export {
  appBasename,
  appPath,
  CONVERSATION_PARAM,
  DEFAULT_ROUTE_ID,
  paths,
  ROUTE_SEGMENTS,
  SETTINGS_PARAM,
} from './route-paths.ts';
export type { RouteId } from './route-paths.ts';

/** A routed page: a feature's route or a core one (same shape). */
export type RouteDef = FeatureRoute;

/** Shell-owned routes, routed whatever features are enabled (dev-only ones only with dev surfaces). */
export const CORE_ROUTES = [
  // Settings is a dialog (SETTINGS_PARAM), opened from the account control; this route only redirects old links.
  {
    id: 'settings',
    titleKey: 'shell.routes.settings',
    load: () => import('../features/settings/route.tsx'),
  },
  {
    id: 'gallery',
    titleKey: 'shell.routes.gallery',
    devOnly: true,
    // Folded at build time: web/Tauri production builds contain no gallery chunk at all. The gallery shows every
    // tab's parts, so it registers the complete English catalog (each tab's copy otherwise loads with the tab).
    load: __DEV_SURFACES__
      ? () => loadCopy(completeCatalog).then(() => import('../features/dev-gallery/route.tsx'))
      : () => Promise.reject(new Error('dev surface unavailable in production builds')),
  },
] as const satisfies readonly RouteDef[];

/** The routed pages for a build: the enabled features' routes, then the core routes. */
export function pageRoutes(featureRoutes: readonly RouteDef[], devSurfaces: boolean): RouteDef[] {
  const core: readonly RouteDef[] = CORE_ROUTES;
  return [...featureRoutes, ...core.filter((route) => devSurfaces || route.devOnly !== true)];
}
