/**
 * Links into another tab that may not ship. A feature never imports another feature; it asks here whether a tab is
 * in this build (config/features.ts) before linking to it, by a plain string id, so `pnpm feature:remove <id>` of
 * the target never breaks the caller: its link just disappears.
 */
import { FEATURES } from '../../config/features.ts';
import { ROUTE_SEGMENTS } from './route-paths.ts';

/** Whether the tab `id` ships in this build. */
export function featureShips(id: string): boolean {
  return (FEATURES as readonly string[]).includes(id) && Object.hasOwn(ROUTE_SEGMENTS, id);
}

/** The tab `id`'s page (`/files`) when it ships, else null. */
export function featurePath(id: string): string | null {
  if (!featureShips(id)) return null;
  return `/${(ROUTE_SEGMENTS as Readonly<Record<string, string>>)[id] ?? id}`;
}

/** One item of the tab `id` (`/shared/<token>`) when it ships, else null. */
export function featureItemPath(id: string, itemId: string): string | null {
  if (!featureShips(id)) return null;
  return `/${(ROUTE_SEGMENTS as Readonly<Record<string, string>>)[id] ?? id}/${encodeURIComponent(itemId)}`;
}
