/**
 * Route ids, segments and path builders — dependency-free so tests, lint rules and Node tooling can
 * import them (feature manifests, src/features/<id>/feature.ts, add titles, icons and lazy modules on top).
 * Rename a route's URL here. A feature's main route id is the feature id (config/features.ts).
 *
 * URL params here are the shared ones: read by the shell, by core code, or by one feature to link into another
 * (`CHAT_TO_PARAM`, `FILES_OWNER_PARAM`). A param only its own feature reads lives in that feature's folder
 * (`src/features/mail/params.ts`), so `pnpm feature:remove` takes it along.
 */
import { DEFAULT_FEATURE, FEATURES } from '../../config/features.ts';
import { WORKBENCH, type WorkbenchModuleId } from '../../config/workbench.ts';

/**
 * Each workbench module's URL segment (config/workbench.ts): its tab's URL when it is placed `'tab'`, and its stable
 * address wherever it lives (`/memory` redirects to the Lab, Settings or wherever memory is now). A module id that
 * clashes with a feature's segment fails typecheck in ROUTE_SEGMENTS ("specified more than once").
 */
const WORKBENCH_SEGMENTS = Object.fromEntries(Object.keys(WORKBENCH).map((id) => [id, id])) as {
  readonly [Id in WorkbenchModuleId]: Id;
};

export const ROUTE_SEGMENTS = {
  chat: 'chat',
  lab: 'lab',
  agents: 'agents',
  code: 'code',
  integrations: 'integrations',
  approvals: 'approvals',
  fleet: 'fleet',
  attention: 'attention',
  databases: 'databases',
  shared: 'shared',
  // @gen:route-segments (feature segments above; pnpm new:feature inserts here)
  ...WORKBENCH_SEGMENTS,
  settings: 'settings',
  gallery: '__gallery',
  // Deep links (capability `reach.deepLinks`, src/app/deep-links): `/l/<kind>/<value>…`, the universal / app link paths.
  link: 'l',
  // Shared to the installed web app (capability `reach.shareTarget`): the "Share to…" picker.
  share: 'share',
} as const;

export type RouteId = keyof typeof ROUTE_SEGMENTS;

/** The routes the app declares itself: every RouteId but a workbench module's own segment (its tab or its redirect). */
export type PageRouteId = Exclude<RouteId, WorkbenchModuleId>;

/** Whether `id` is a route the app declares itself (not a workbench module's segment). */
export const isPageRouteId = (id: RouteId): id is PageRouteId => !Object.hasOwn(WORKBENCH, id);

/**
 * The preferred default route when it is enabled, else the first enabled one (`enabled` in nav order). Pure, so
 * the app (with its nav features) and tests (with any list) share one rule.
 */
export function pickDefaultRoute<Id extends RouteId>(enabled: readonly Id[], preferred: Id): Id {
  if (enabled.includes(preferred)) return preferred;
  const first = enabled[0];
  if (first === undefined) throw new Error('config/features.ts: enable at least one feature');
  return first;
}

/** Where `/` and the not-found page send the user: DEFAULT_FEATURE, or the first enabled feature. */
export const DEFAULT_ROUTE_ID: PageRouteId = pickDefaultRoute<PageRouteId>(FEATURES, DEFAULT_FEATURE);

/** Child param of the chat route for an open conversation. */
export const CONVERSATION_PARAM = 'conversationId';

/**
 * Search param that opens the settings dialog over whatever page is showing (`/chat?settings`). Settings is a
 * dialog, not a page: `/settings` only redirects here, so old links and bookmarks still open it.
 */
export const SETTINGS_PARAM = 'settings';

/** Dev gallery only: render just the section with this name (`/__gallery?section=overlays`); absent = all. */
export const GALLERY_SECTION_PARAM = 'section';

/**
 * Search param asking chat to open (or start) a direct conversation with a person (`/chat?to=person-sam`): the
 * People tab's "Message" action. Chat honours it in a later round; until then it opens chat.
 */
export const CHAT_TO_PARAM = 'to';

/**
 * Search param of an open conversation naming the document open in its canvas (`/chat/c-1?canvas=doc-7`;
 * capability `chat.canvas`): a reload or a shared link reopens it.
 */
export const CANVAS_PARAM = 'canvas';

/**
 * Search param of an open conversation naming the app open beside it (`/chat/c-1?canvasApp=app-7`; capability
 * `apps.inChat`): one panel at a time, so it and `canvas` never both apply.
 */
export const CANVAS_APP_PARAM = 'canvasApp';

/** Search param listing one person's files (`/files?owner=person-sam`): the People tab's "View files" action. */
export const FILES_OWNER_PARAM = 'owner';

/** Dev gallery only: with this param present (`/__gallery?tune`), the design tuning panel is available. */
export const GALLERY_TUNE_PARAM = 'tune';

/**
 * The print view's segment (capability `export.pdf`; src/app/export): `/print/<kind>/<id>`, outside the shell, so
 * only the printable page is on screen when the system print dialog opens. Not a RouteId: it has no nav entry.
 */
export const PRINT_SEGMENT = 'print';

/** What a print view shows. */
export type PrintKind = 'conversation' | 'document';

/** Search param of a conversation's print view: the export options that are on, comma-separated. */
export const PRINT_INCLUDE_PARAM = 'include';

/**
 * The build's base path (Vite's `base`): `/`, or the hub build's `/api/plugin-frames/cuck/app/` (config/hub.ts). Read
 * where Vite defines it; `/` where nothing does (Node reading this file for vite.config.ts).
 */
export function appBase(): string {
  // Written as `import.meta.env…` so Vite replaces it in every build (a copy of `import.meta` would not be).
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- also compiled for Node (vite.config.ts), where import.meta has no env
  const base = (import.meta as ImportMeta & { readonly env?: { readonly BASE_URL?: string } }).env?.BASE_URL;
  return typeof base === 'string' && base.startsWith('/') ? base : '/';
}

/** The router's basename for `base`: `/` for the root, else the base without its trailing slash. */
export function appBasename(base: string = appBase()): string {
  const trimmed = base.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/** `window.location.pathname` (this file is read in Node too, for vite.config.ts, where there is none: `/`). */
function browserPathname(): string {
  return (globalThis as { readonly location?: { readonly pathname?: string } }).location?.pathname ?? '/';
}

/**
 * The app path of a browser pathname (`window.location.pathname`), the form `paths.*` builds and the router matches:
 * the build's base taken off (`/api/plugin-frames/cuck/app/chat/c-1` → `/chat/c-1`). A pathname outside the base is
 * returned as it is. Code that reads `window.location.pathname` reads it through this, never raw.
 */
export function appPath(pathname: string = browserPathname(), base: string = appBase()): string {
  const basename = appBasename(base);
  if (basename === '/') return pathname;
  if (pathname === basename) return '/';
  return pathname.startsWith(`${basename}/`) ? pathname.slice(basename.length) : pathname;
}

/** Typed path builders — the ONLY way to produce a URL path in app code and tests. */
export const paths = {
  route: (id: RouteId): string => `/${ROUTE_SEGMENTS[id]}`,
  conversation: (conversationId: string): string => `/${ROUTE_SEGMENTS.chat}/${encodeURIComponent(conversationId)}`,
  /** One item of a feature whose route takes an `optionalParam` (`/documents/doc-1`). */
  item: (id: RouteId, itemId: string): string => `/${ROUTE_SEGMENTS[id]}/${encodeURIComponent(itemId)}`,
  home: (): string => `/${ROUTE_SEGMENTS[DEFAULT_ROUTE_ID]}`,
  /** The home page with the settings dialog open (where `/settings` redirects). */
  settingsDialog: (): string => `/${ROUTE_SEGMENTS[DEFAULT_ROUTE_ID]}?${SETTINGS_PARAM}`,
  /** A deep link's in-app path (`/l/conversation/c-1`; capability `reach.deepLinks`): the router resolves it. */
  link: (kind: string, values: readonly string[]): string =>
    `/${ROUTE_SEGMENTS.link}/${[kind, ...values].map((value) => encodeURIComponent(value)).join('/')}`,
  /** The share target's picker (capability `reach.shareTarget`); `id` names what the service worker kept. */
  share: (id?: string): string =>
    id === undefined
      ? `/${ROUTE_SEGMENTS.share}`
      : `/${ROUTE_SEGMENTS.share}?${new URLSearchParams({ id }).toString()}`,
  /** The print view of a conversation or a document; `include`: a conversation's export options that are on. */
  print: (kind: PrintKind, id: string, include?: readonly string[]): string => {
    const query =
      include === undefined ? '' : `?${new URLSearchParams({ [PRINT_INCLUDE_PARAM]: include.join(',') }).toString()}`;
    return `/${PRINT_SEGMENT}/${kind}/${encodeURIComponent(id)}${query}`;
  },
} as const;
