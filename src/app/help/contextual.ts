/**
 * Contextual help (capability `help.contextual`): which articles are about the page on screen. A feature manifest
 * may name them (`help: ['start-a-conversation']`, in order); otherwise the articles whose front matter lists the
 * feature (`features: chat`) are, in their own order. The page's feature is the one whose route answers the URL.
 */
import { FEATURE_REGISTRY, ENABLED_FEATURES } from '../features/registry.ts';
import { ROUTE_SEGMENTS } from '../route-paths.ts';
import type { HelpEntry } from './queries.ts';

/** The enabled feature whose routes answer `pathname` (its first segment), or null (a shell page, an unknown URL). */
export function featureOfPath(pathname: string): string | null {
  const segment = pathname.split('/').find((part) => part !== '') ?? '';
  for (const id of ENABLED_FEATURES) {
    if (FEATURE_REGISTRY[id].routes.some((route) => ROUTE_SEGMENTS[route.id] === segment)) return id;
  }
  return null;
}

/** The title key of a feature's tab (its main route's title). */
export function featureTitleKey(featureId: string) {
  const id = ENABLED_FEATURES.find((candidate) => candidate === featureId);
  return id === undefined ? null : FEATURE_REGISTRY[id].routes[0].titleKey;
}

/** The articles about `featureId`, best first (the manifest's list, then the front-matter matches). */
export function articlesForFeature(featureId: string | null, index: readonly HelpEntry[]): HelpEntry[] {
  if (featureId === null) return [];
  const manifest = ENABLED_FEATURES.find((id) => id === featureId);
  const declared = manifest === undefined ? [] : (FEATURE_REGISTRY[manifest].help ?? []);
  const named = declared.flatMap((id) => index.filter((entry) => entry.id === id));
  const tagged = index.filter((entry) => entry.features.includes(featureId) && !declared.includes(entry.id));
  return [...named, ...tagged];
}
