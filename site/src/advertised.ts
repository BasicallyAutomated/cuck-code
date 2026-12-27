/**
 * What the landing page may advertise: a feature card or screenshot shows only while its tab ships
 * (config/features.ts) and its capability is on (config/capabilities.ts). Pure, so tests pass other lists.
 */
import type { Capabilities } from '../../config/capabilities.ts';
import type { FeatureId } from './types.ts';

interface Gated {
  readonly feature?: FeatureId;
  readonly when?: (capabilities: Capabilities) => boolean;
}

export function isAdvertised(item: Gated, features: readonly string[], capabilities: Capabilities): boolean {
  if (item.feature !== undefined && !features.includes(item.feature)) return false;
  return item.when === undefined || item.when(capabilities);
}

export function advertised<T extends Gated>(
  items: readonly T[],
  features: readonly string[],
  capabilities: Capabilities,
): T[] {
  return items.filter((item) => isAdvertised(item, features, capabilities));
}
