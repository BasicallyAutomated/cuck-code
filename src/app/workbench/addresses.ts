/**
 * Where a placed module lives (its address) and where an address that no longer holds it sends the user (a
 * redirect) — pure, so every move is a unit test. Addresses by placement:
 *
 *  - `'lab'`: `/lab/<module>` (the Lab's optional route param).
 *  - `'owner'`: `/<owner>?view=<module>` (the owner's page hosts it among its views).
 *  - `'tab'`: `/<module>`.
 *  - `'settings'`: the home page with the settings dialog on its section, `?settings=workbench-<module>`.
 *  - `'admin'`: `/admin?section=<module>`.
 *
 * A module's own params (WorkbenchModule.params: a detail overlay, a "new" flag) travel with it on a redirect, so
 * `/agents?view=connectors&connector=c-1` lands on that connector wherever Connectors lives now. A host's
 * addressing param (`view`, `section`) does not.
 */
import { paths, ROUTE_SEGMENTS, SETTINGS_PARAM, type RouteId } from '../route-paths.ts';
import type { WorkbenchModuleId } from './module.ts';
import { ADMIN_HOST, LAB_HOST, type PlacedModule } from './placement.ts';

/** On an owner's page: the module shown (`/agents?view=memory`); absent = its first. */
export const WORKBENCH_VIEW_PARAM = 'view';
/** In the admin console: the section shown (`/admin?section=memory`). */
export const WORKBENCH_SECTION_PARAM = 'section';
/** A module's section in the settings dialog: `settings-<this><module>` is its element id. */
export const WORKBENCH_SETTINGS_PREFIX = 'workbench-';
/** The params a host addresses modules with: never one of a module's own (tests/unit/workbench checks). */
export const WORKBENCH_HOST_PARAMS: readonly string[] = [WORKBENCH_VIEW_PARAM, WORKBENCH_SECTION_PARAM, SETTINGS_PARAM];

/**
 * A page's path by its route id: ROUTE_SEGMENTS's, else the id itself (a module's own segment is its id; the Lab and
 * the admin console may be features this app removed, and then nothing is placed there).
 */
const hostPath = (id: string): string => `/${(ROUTE_SEGMENTS as Partial<Record<string, string>>)[id] ?? id}`;

/** The settings dialog's section id of a module placed `'settings'`. */
export const settingsSectionId = (id: WorkbenchModuleId): string => `${WORKBENCH_SETTINGS_PREFIX}${id}`;

function withQuery(
  path: string,
  first: readonly (readonly [string, string])[],
  params: Iterable<[string, string]>,
): string {
  const search = new URLSearchParams(first.map(([key, value]) => [key, value]));
  for (const [key, value] of params) if (!WORKBENCH_HOST_PARAMS.includes(key)) search.append(key, value);
  // `?new` reads better than `?new=` (and is what the pages write).
  const query = search.toString().replace(/=(?=&|$)/g, '');
  return query === '' ? path : `${path}?${query}`;
}

const entries = (params: URLSearchParams | Readonly<Record<string, string>>): Iterable<[string, string]> =>
  params instanceof URLSearchParams ? params.entries() : Object.entries(params);

/** The module's address in this build, with `params` (its own state: an open item, `new`) set. */
export function moduleAddress(
  placed: PlacedModule,
  params: URLSearchParams | Readonly<Record<string, string>> = {},
): string {
  const { id } = placed.module;
  const rest = entries(params);
  switch (placed.placement) {
    case 'lab':
      return withQuery(`${hostPath(LAB_HOST)}/${encodeURIComponent(id)}`, [], rest);
    case 'owner':
      return withQuery(hostPath(placed.owner), [[WORKBENCH_VIEW_PARAM, id]], rest);
    case 'tab':
      return withQuery(hostPath(id), [], rest);
    case 'settings':
      return withQuery(paths.home(), [[SETTINGS_PARAM, settingsSectionId(id)]], rest);
    case 'admin':
      return withQuery(hostPath(ADMIN_HOST), [[WORKBENCH_SECTION_PARAM, id]], rest);
  }
}

/** A page that hosts modules: the Lab, an owner's page, a module's own segment, the admin console. */
export type WorkbenchHost =
  | { readonly kind: 'lab' }
  | { readonly kind: 'owner'; readonly owner: RouteId }
  | { readonly kind: 'tab'; readonly id: WorkbenchModuleId }
  | { readonly kind: 'admin' };

/** Whether `placed` shows on `host`. */
export function shownOn(placed: PlacedModule, host: WorkbenchHost): boolean {
  switch (host.kind) {
    case 'lab':
      return placed.placement === 'lab';
    case 'owner':
      return placed.placement === 'owner' && placed.owner === host.owner;
    case 'tab':
      return placed.placement === 'tab' && placed.module.id === host.id;
    case 'admin':
      return placed.placement === 'admin';
  }
}

/** The modules a host shows, in placement order. */
export const modulesOn = (workbench: readonly PlacedModule[], host: WorkbenchHost): PlacedModule[] =>
  workbench.filter((placed) => shownOn(placed, host));

/** The owner a host's legacy view names belong to (the Lab's old `?view=` values are the Lab's). */
const legacyOwner = (host: WorkbenchHost): string | null =>
  host.kind === 'owner' ? host.owner : host.kind === 'lab' ? LAB_HOST : null;

/** The placed module a host's request names: its id, or a renamed view of the host's own (`legacyViews`). */
export function findRequested(
  workbench: readonly PlacedModule[],
  host: WorkbenchHost,
  requested: string,
): PlacedModule | undefined {
  const owner = legacyOwner(host);
  return (
    workbench.find((placed) => placed.module.id === requested) ??
    (owner === null
      ? undefined
      : workbench.find((placed) => placed.owner === owner && (placed.module.legacyViews ?? []).includes(requested)))
  );
}

/**
 * Where a host's request for `requested` (a path segment or a `?view=` / `?section=` value) goes instead, carrying
 * `params`: the module's address when it lives elsewhere or was asked for by an old name; null when the host shows
 * it under that name, or when no placed module answers to it (the host falls back to its first module).
 */
export function redirectFor(
  workbench: readonly PlacedModule[],
  host: WorkbenchHost,
  requested: string | null | undefined,
  params: URLSearchParams | Readonly<Record<string, string>> = {},
): string | null {
  if (requested === null || requested === undefined || requested === '') return null;
  const placed = findRequested(workbench, host, requested);
  if (placed === undefined) return null;
  if (shownOn(placed, host) && placed.module.id === requested) return null;
  return moduleAddress(placed, params);
}
