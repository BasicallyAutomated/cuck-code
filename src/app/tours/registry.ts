/** The tours this build has, and the dev/e2e URL switch that lets them run (TourHost). */
import { ENABLED_FEATURES, FEATURE_REGISTRY } from '../features/registry.ts';
import { SHELL_TOUR } from './shell-tour.ts';
import type { TourDefinition } from './types.ts';

/** The URL switch that lets tours run in dev and e2e builds. */
export const TOURS_PARAM = 'tours';

/** Every tour this build has, in the order they run: the shell's, then the features' in nav order. */
export function appTours(features: readonly string[] = ENABLED_FEATURES): readonly TourDefinition[] {
  return [SHELL_TOUR, ...features.flatMap((id) => FEATURE_REGISTRY[id as keyof typeof FEATURE_REGISTRY].tours ?? [])];
}
