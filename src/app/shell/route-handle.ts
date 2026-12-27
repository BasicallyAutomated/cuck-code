/**
 * The `handle` every page route carries (set statically by src/app/router.tsx, so it is known even before a
 * lazy route module has loaded). The shell derives the current page — for nav highlighting, RouteFocus and
 * the document title — from the deepest match that has one.
 */
import { useMatches } from 'react-router';
import type { PlainCopyKey } from '../../copy/index.ts';
import type { RouteId } from '../routes.ts';

/** Registry ids plus the shell's own catch-all page. */
export type PageId = RouteId | 'notFound';

/** Page titles are parameter-free catalog keys (route titles plus the catch-all's). */
export type PageTitleKey = PlainCopyKey;

export interface PageRouteHandle {
  readonly pageId: PageId;
  readonly titleKey: PageTitleKey;
  /** The label of the sidebar the page registers (FeatureRoute.sidebarKey): PageFallback reserves its column. */
  readonly sidebarKey?: PlainCopyKey;
}

export function isPageRouteHandle(handle: unknown): handle is PageRouteHandle {
  return typeof handle === 'object' && handle !== null && 'pageId' in handle && 'titleKey' in handle;
}

/** The current page's handle, or null while nothing page-like matches (e.g. the `/` redirect). */
export function useCurrentPage(): PageRouteHandle | null {
  const matches = useMatches();
  for (let index = matches.length - 1; index >= 0; index--) {
    const handle = matches[index]?.handle;
    if (isPageRouteHandle(handle)) return handle;
  }
  return null;
}
