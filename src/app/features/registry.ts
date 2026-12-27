/**
 * The app's derived features: config/features.ts (which features ship, in nav order) applied to the manifests in
 * ./manifests.ts (FEATURE_REGISTRY). Add a feature with `pnpm new:feature <id>`; see
 * docs/architecture/routing-and-shell.md.
 */
import { DEFAULT_FEATURE, FEATURES } from '../../../config/features.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import { applyPlacementOverride } from '../workbench/override.ts';
import type { WorkbenchPlacements } from '../workbench/placement.ts';
import { deriveFeatures, type DerivedFeatures } from './derive.ts';
import { FEATURE_REGISTRY, type FeatureId } from './manifests.ts';

export { FEATURE_REGISTRY, type FeatureId } from './manifests.ts';

/** config/features.ts, checked against the registry (an unknown id fails typecheck here). */
export const ENABLED_FEATURES: readonly FeatureId[] = FEATURES;

/**
 * Where the workbench modules go in this page load: config/workbench.ts, with a dev or e2e build's
 * `?workbench=<module>:<placement>` on top (src/app/workbench/override.ts).
 */
export function appPlacements(
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): WorkbenchPlacements {
  return __DEV_SURFACES__ ? applyPlacementOverride(WORKBENCH, search) : WORKBENCH;
}

/** The app's features for an enabled list (default: config/features.ts) — tests pass other lists. */
export function appFeatures(
  enabled: readonly FeatureId[] = ENABLED_FEATURES,
  devSurfaces: boolean = __DEV_SURFACES__,
  placements: WorkbenchPlacements = appPlacements(),
): DerivedFeatures {
  return deriveFeatures(FEATURE_REGISTRY, enabled, { devSurfaces, preferredDefault: DEFAULT_FEATURE, placements });
}

/** What this build ships: routes, nav, settings sections, commands and the default route. */
export const APP_FEATURES: DerivedFeatures = appFeatures();
