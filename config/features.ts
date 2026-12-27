/**
 * Which features the app ships — THE switch for tabs. Each id is a folder `src/features/<id>/` whose `feature.ts`
 * exports its manifest (routes, nav entry, settings sections, commands); src/app/features derives the router, the
 * primary nav, the settings dialog and the command list from this list.
 *
 *  - Hide a tab: delete its id from FEATURES. Its route, nav item, settings sections and commands disappear.
 *  - Reorder tabs: reorder FEATURES (order here = nav order).
 *  - Add a tab: see docs/architecture/routing-and-shell.md › Route registry.
 *
 * Dependency-free on purpose (type imports only): the app, Node tooling and the e2e suite all import it.
 */
import type { PageRouteId } from '../src/app/route-paths.ts';

/** Enabled features, in nav order. Every id needs a manifest in src/app/features/registry.ts (typecheck). */
export const FEATURES = [
  'chat',
  'code',
  'lab',
  'agents',
  'approvals',
  'attention',
  'integrations',
  'databases',
  'fleet',
  'shared',
] as const satisfies readonly PageRouteId[];

/** Where `/` lands. When this feature is not enabled, `/` lands on the first enabled feature instead. */
export const DEFAULT_FEATURE: PageRouteId = 'chat';

/**
 * Bottom tabs on compact (phones): up to this many nav features show as tabs; with more, the bar shows this many
 * minus one (the highest `navPriority`) plus a "More" tab that lists the rest.
 */
export const COMPACT_NAV_MAX_TABS = 5;
