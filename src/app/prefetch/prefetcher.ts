/**
 * The prefetcher: starts a page's code (its route's lazy chunk) and data (its feature's `prefetch`) before the user
 * gets there. Pure apart from what it is given, so the rules are unit-tested (tests/unit/shell/prefetch.test.ts):
 *
 *  - only routed pages: a path resolves to a PrefetchTarget of an ENABLED feature (APP_FEATURES), else nothing;
 *  - never the page on screen (its code and data are there already);
 *  - never on a connection that asked to save data (`navigator.connection.saveData`);
 *  - data at most once per staleness window per page (the query client's `staleTime`: inside it, TanStack would
 *    not refetch anyway, and the window keeps hover-happy pointers from queueing work); code once (the browser's
 *    module map keeps it), again only after a failure.
 *
 * Records (`record`): a row that opens a record of the page on screen (a conversation, a file's details, a
 * person's profile) warms that record's query. The page is current by definition, so only the last three rules
 * apply: never on save-data, at most once per staleness window per record, again after a failure.
 *
 * A failure is logged (content-free) and forgotten: the page loads normally on arrival and shows its own states.
 */
import type { PrefetchContext } from '../features/manifest.ts';
import type { PrefetchTarget } from '../features/derive.ts';
import type { RouteId } from '../route-paths.ts';

/** The parts of NetworkInformation the rules read (Chromium; absent in Safari and Firefox). */
export interface ConnectionInfo {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
}

export interface PrefetcherOptions {
  readonly targets: readonly PrefetchTarget[];
  /** Read at each prefetch (the layout may have changed). */
  readonly context: () => PrefetchContext;
  /** The current location's pathname. */
  readonly currentPath: () => string;
  /** Data is prefetched at most once per this many ms per page. */
  readonly staleMs: number;
  readonly connection?: () => ConnectionInfo | undefined;
  readonly now?: () => number;
  /** Every started prefetch, once it has settled (the dev `prefetchLog`; logging failures). */
  readonly onSettled?: (kind: PrefetchKind, routeId: RouteId, outcome: 'ok' | 'failed') => void;
}

/** What a prefetch loads: a route's code, its page's data, or one record of the page on screen. */
export type PrefetchKind = 'code' | 'data' | 'record';

/** What one call did: `started` lists what it began (code, data), or why it did nothing. */
export type PrefetchOutcome =
  | { readonly status: 'started'; readonly code: boolean; readonly data: boolean }
  | { readonly status: 'skipped'; readonly reason: 'unknown-route' | 'current-page' | 'save-data' | 'fresh' };

export interface Prefetcher {
  /** The user may be about to open `to` (an in-app path): its code and its primary query. */
  intent(to: string): PrefetchOutcome;
  /** Code only (idle prefetch), for routes other than the current page's. */
  code(routeIds: readonly RouteId[]): void;
  /**
   * The user may be about to open the record `key` of `routeId`'s page (a row on it): `warm()` warms its query,
   * unless the connection saves data or this record was warmed less than a staleness window ago.
   */
  record(routeId: RouteId, key: string, warm: () => unknown): PrefetchOutcome;
  /** The target a path resolves to (exported for the idle prefetch and tests). */
  targetOf(path: string): PrefetchTarget | undefined;
}

/** The first segment of an in-app path (`/chat/abc?x#y` → `chat`; `/` → ''). */
export function firstSegment(path: string): string {
  const pathname = path.split(/[?#]/, 1)[0] ?? '';
  return pathname.split('/').find((part) => part !== '') ?? '';
}

export function createPrefetcher({
  targets,
  context,
  currentPath,
  staleMs,
  connection = () => undefined,
  now = () => Date.now(),
  onSettled = () => undefined,
}: PrefetcherOptions): Prefetcher {
  const bySegment = new Map(targets.map((target) => [target.segment, target]));
  const byRoute = new Map(targets.map((target) => [target.routeId, target]));
  /** Routes whose code is loading or loaded (a failure removes its entry). */
  const code = new Set<RouteId>();
  /** When each page's data was last prefetched. */
  const data = new Map<RouteId, number>();
  /** When each record (`<route>:<key>`; a route id has no colon) was last prefetched. */
  const records = new Map<string, number>();

  const targetOf = (path: string): PrefetchTarget | undefined => bySegment.get(firstSegment(path));
  const isCurrent = (target: PrefetchTarget): boolean => targetOf(currentPath())?.routeId === target.routeId;

  const startCode = (target: PrefetchTarget): boolean => {
    if (code.has(target.routeId)) return false;
    code.add(target.routeId);
    target.load().then(
      () => {
        onSettled('code', target.routeId, 'ok');
      },
      () => {
        code.delete(target.routeId);
        onSettled('code', target.routeId, 'failed');
      },
    );
    return true;
  };

  /** Runs `warm` unless `key` ran less than `staleMs` ago; forgets the key when it fails. */
  const once = <K>(
    seen: Map<K, number>,
    key: K,
    kind: PrefetchKind,
    routeId: RouteId,
    warm: () => unknown,
  ): boolean => {
    const last = seen.get(key);
    if (last !== undefined && now() - last < staleMs) return false;
    seen.set(key, now());
    // A prefetch that throws synchronously (a bug) must not break the link or row it hangs on.
    Promise.resolve()
      .then(warm)
      .then(
        () => {
          onSettled(kind, routeId, 'ok');
        },
        () => {
          seen.delete(key);
          onSettled(kind, routeId, 'failed');
        },
      );
    return true;
  };

  const startData = (target: PrefetchTarget): boolean => {
    const { prefetch } = target;
    if (prefetch === undefined) return false;
    return once(data, target.routeId, 'data', target.routeId, () => prefetch(context()));
  };

  return {
    targetOf,
    intent(to) {
      const target = targetOf(to);
      if (target === undefined) return { status: 'skipped', reason: 'unknown-route' };
      if (isCurrent(target)) return { status: 'skipped', reason: 'current-page' };
      if (connection()?.saveData === true) return { status: 'skipped', reason: 'save-data' };
      const startedCode = startCode(target);
      const startedData = startData(target);
      if (!startedCode && !startedData) return { status: 'skipped', reason: 'fresh' };
      return { status: 'started', code: startedCode, data: startedData };
    },
    code(routeIds) {
      for (const routeId of routeIds) {
        const target = byRoute.get(routeId);
        if (target !== undefined && !isCurrent(target)) startCode(target);
      }
    },
    record(routeId, key, warm) {
      if (connection()?.saveData === true) return { status: 'skipped', reason: 'save-data' };
      if (!once(records, `${routeId}:${key}`, 'record', routeId, warm)) return { status: 'skipped', reason: 'fresh' };
      return { status: 'started', code: false, data: true };
    },
  };
}
