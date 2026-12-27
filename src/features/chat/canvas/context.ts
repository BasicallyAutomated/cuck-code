/**
 * What a reply's DocumentCard needs from the canvas (provided around the conversation by ./ChatCanvas.tsx, read by
 * ./ReplyDocuments.tsx inside the memoized rows): one stable value, so opening the canvas never re-renders a row.
 * Also where "Open in Documents" and "Open in Apps" go: the tab's item path when that tab ships, found in the derived
 * routes (APP_FEATURES), never by importing the feature — with the tab disabled or removed, there is no link.
 */
import { createContext } from 'react';
import type { Id } from '../../../api/contract/index.ts';
import type { FeatureRoute } from '../../../app/features/manifest.ts';
import { APP_FEATURES } from '../../../app/features/registry.ts';
import { paths } from '../../../app/route-paths.ts';

export interface CanvasCards {
  /** Opens the document in the canvas; focus goes back to `from` (the card's Open) when it closes. */
  readonly open: (documentId: Id, from: HTMLElement | null) => void;
  /** The document in the Documents tab, or null when the tab does not ship. */
  readonly documentsPath: (documentId: Id) => string | null;
  /** Opens the app beside the conversation (capability `apps.inChat`); focus returns to `from` when it closes. */
  readonly openApp: (appId: Id, from: HTMLElement | null) => void;
  /** The app's page in the Apps tab, or null when the tab does not ship. */
  readonly appsPath: (appId: Id) => string | null;
}

export const CanvasCardsContext = createContext<CanvasCards | null>(null);

/** The Documents tab's route id. A string, not a RouteId: the tab may be removed (`pnpm feature:remove documents`). */
const DOCUMENTS_ROUTE = 'documents' as string;

/** The document's page in the Documents tab among `routes` (the app's derived routes), or null. */
export function documentsPathIn(routes: readonly FeatureRoute[], documentId: Id): string | null {
  const route = routes.find((candidate) => candidate.id === DOCUMENTS_ROUTE && candidate.optionalParam !== undefined);
  return route === undefined ? null : paths.item(route.id, documentId);
}

/** The document's page in this build's Documents tab, or null when the tab does not ship. */
export const documentsPathOf = (documentId: Id): string | null => documentsPathIn(APP_FEATURES.routes, documentId);

/** The Apps tab's route id. A string, not a RouteId: the tab may be removed (`pnpm feature:remove apps`). */
const APPS_ROUTE = 'apps' as string;

/** The app's page in the Apps tab among `routes` (the app's derived routes), or null. */
export function appsPathIn(routes: readonly FeatureRoute[], appId: Id): string | null {
  const route = routes.find((candidate) => candidate.id === APPS_ROUTE && candidate.optionalParam !== undefined);
  return route === undefined ? null : paths.item(route.id, appId);
}

/** The app's page in this build's Apps tab, or null when the tab does not ship. */
export const appsPathOf = (appId: Id): string | null => appsPathIn(APP_FEATURES.routes, appId);
