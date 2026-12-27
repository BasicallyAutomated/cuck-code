/**
 * Every feature folder's manifest, keyed by id. A new feature folder adds ONE import and ONE line here (`pnpm
 * new:feature` does it at the `@gen` anchors); whether it ships, and where its tab sits, is config/features.ts.
 *
 * Dependency-light on purpose (manifests only: no copy, brand or build-time globals), so tooling and tests can import
 * it without the app's runtime. The app's derived features (routes, nav, …) are in ./registry.ts.
 */
import { feature as chat } from '../../features/chat/feature.ts';
import { feature as lab } from '../../features/lab/feature.ts';
import { feature as agents } from '../../features/agents/feature.ts';
import { feature as code } from '../../features/code/feature.ts';
import { feature as integrations } from '../../features/integrations/feature.ts';
import { feature as approvals } from '../../features/approvals/feature.ts';
import { feature as fleet } from '../../features/fleet/feature.ts';
import { feature as attention } from '../../features/attention/feature.ts';
import { feature as databases } from '../../features/databases/feature.ts';
import { feature as shared } from '../../features/shared/feature.ts';
// @gen:feature-imports
import type { RouteId } from '../route-paths.ts';
import type { FeatureManifest } from './manifest.ts';

export const FEATURE_REGISTRY = {
  chat,
  lab,
  agents,
  code,
  integrations,
  approvals,
  fleet,
  attention,
  databases,
  shared,
  // @gen:feature-registry
} as const satisfies { readonly [Id in RouteId]?: FeatureManifest<Id> };

export type FeatureId = keyof typeof FEATURE_REGISTRY;
