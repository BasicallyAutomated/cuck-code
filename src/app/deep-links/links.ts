/**
 * The deep links this build answers (capability `reach.deepLinks`): every shipped feature's manifest `links`, checked
 * once (unique kinds), and the context the router (./router.ts) parses external links against: the page's own origin
 * (web), the public web origins (config/app.config.ts › DEEP_LINKS.webOrigins) and the custom scheme (the brand's
 * slug: `<slug>://conversation/c-1`).
 */
import { brand } from '#brand';
import { DEEP_LINKS } from '../../../config/app.config.ts';
import { kebab } from '../../lib/kebab.ts';
import type { FeatureLink } from '../features/manifest.ts';
import { ENABLED_FEATURES, FEATURE_REGISTRY, type FeatureId } from '../features/registry.ts';
import { assertLinks, linkUrl, resolveParsed, type LinkContext } from './router.ts';

/** The custom URL scheme of the desktop app (tauri-plugin-deep-link registers it; brand-sync writes it). */
export const LINK_SCHEME = kebab(brand.app.name);

/** The links of the features in `enabled` (default: this build's), checked. */
export function featureLinks(enabled: readonly FeatureId[] = ENABLED_FEATURES): readonly FeatureLink[] {
  const links = enabled.flatMap((id) => {
    const manifest: { readonly links?: readonly FeatureLink[] } = FEATURE_REGISTRY[id];
    return manifest.links ?? [];
  });
  assertLinks(links);
  return links;
}

/**
 * The in-app path of another feature's item by its link kind (`event` with a date and an id: that day in the
 * calendar), or null when no shipped feature answers that kind. How a feature links into another without importing
 * it, when `featureItemPath` (one id after the tab's path) is not the shape the target routes: the target owns its
 * paths through its manifest `links`. Works whether or not `reach.deepLinks` is on (no external link is involved).
 */
export function featureLinkPath(kind: string, values: readonly string[]): string | null {
  return resolveParsed({ kind, values }, featureLinks());
}

/** What the router accepts as the app's own: `pageOrigin` (the web app's; null in the desktop app) and the config's. */
export function linkContext(pageOrigin: string | null): LinkContext {
  return {
    origins: [...(pageOrigin === null ? [] : [pageOrigin]), ...DEEP_LINKS.webOrigins],
    scheme: LINK_SCHEME,
  };
}

/**
 * The URL to share for a link: on the web, the page's own origin; in the desktop app, the first public web origin, else
 * the custom scheme (which opens only where the app is installed).
 */
export function shareableLink(kind: string, values: readonly string[], pageOrigin: string | null): string {
  const origin = pageOrigin ?? DEEP_LINKS.webOrigins[0];
  return linkUrl(kind, values, origin === undefined ? { scheme: LINK_SCHEME } : { origin });
}
