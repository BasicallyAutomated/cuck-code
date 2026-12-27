/**
 * Intent: the gestures that say "the user may be about to open this" and start the prefetcher for it.
 *
 *  - the pointer RESTS on the link (`pointerenter`, then `hoverDelayMs` without `pointerleave`): a pointer
 *    sweeping across the rail starts nothing;
 *  - keyboard focus (Tab onto it): immediately;
 *  - a touch (`touchstart`) or a press (`pointerdown`): immediately — on a phone there is no hover, and the
 *    tap's own click follows ~100 ms later, which the prefetch gets to use.
 *
 * Every in-app link (Link, NavItem: the rail, the bottom tabs, the More sheet; HoverCard) gets these through
 * UiProvider's `linkIntent` (`prefetchLinkIntent`). A control that navigates without being a link spreads
 * `usePrefetchIntent(to)` on itself. Two more shapes:
 *  - a list whose highlighted row is a destination (the ⌘K palette): `useHighlightIntent()`, called with the
 *    highlighted row's path; the highlight resting `hoverDelayMs` is the intent (arrowing through starts nothing);
 *  - rows that open a record of the page on screen (the chat's conversation list, a file's details, a person's
 *    profile: the route is current, so a link's prefetch has nothing to do): `useRowIntent(routeId, prefetch)`
 *    makes a LinkIntent whose gestures call the feature's own `prefetch(key)` (its queries' options, as the page
 *    reads them) through the prefetcher's `record` rules. A VirtualList takes it as `rowIntent`; a Link or a
 *    FileTile as `openIntent` with the record's key.
 */
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { createContext, use, useCallback, useEffect, useMemo, useRef } from 'react';
import { PREFETCH } from '../../../config/app.config.ts';
import type { LinkIntent, LinkIntentHandlers } from '@cuckcode/ui';
import type { RouteId } from '../route-paths.ts';
import { useServices, type AppServices } from '../services.ts';
import type { Prefetcher } from './prefetcher.ts';

/** The app's prefetcher (src/main.tsx provides it); null in isolated tests. */
export const PrefetcherContext = createContext<Prefetcher | null>(null);

/** The intent handlers for one destination; `cancel` clears a pending hover. */
export function createIntentHandlers(
  to: string,
  prefetcher: { intent(to: string): unknown },
  hoverDelayMs: number = PREFETCH.hoverDelayMs,
): LinkIntentHandlers {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = (): void => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  };
  const now = (): void => {
    cancel();
    prefetcher.intent(to);
  };
  return {
    onPointerEnter: (event) => {
      // A touch has no hover: its touchstart / pointerdown starts it.
      if (event.pointerType === 'touch') return;
      cancel();
      timer = setTimeout(now, hoverDelayMs);
    },
    onPointerLeave: cancel,
    onPointerDown: now,
    onFocus: now,
    onTouchStart: now,
    cancel,
  };
}

/** UiProvider's `linkIntent`: every in-app link reports its intent to `prefetcher`. */
export function prefetchLinkIntent(prefetcher: Pick<Prefetcher, 'intent'>): LinkIntent {
  return { handlersFor: (to) => createIntentHandlers(to, prefetcher) };
}

const NO_HANDLERS: Partial<Omit<LinkIntentHandlers, 'cancel'>> = {};

/**
 * Intent handlers for a control that navigates to `to` without being a link (spread them on it). Links need no
 * call: they get the same handlers from UiProvider. Empty without a prefetcher or with PREFETCH.intent off.
 */
export function usePrefetchIntent(to: string): Partial<Omit<LinkIntentHandlers, 'cancel'>> {
  const prefetcher = use(PrefetcherContext);
  const { events, cancel } = useMemo(() => {
    if (prefetcher === null || !PREFETCH.intent) return { events: NO_HANDLERS, cancel: () => undefined };
    const { cancel: stop, ...handlers } = createIntentHandlers(to, prefetcher);
    return { events: handlers, cancel: stop };
  }, [prefetcher, to]);
  useEffect(() => cancel, [cancel]);
  return events;
}

/**
 * For a list whose highlighted row is a destination (the ⌘K palette's "Go to"): call the result with the highlighted
 * row's path, or null when the highlight is on something else (or gone). A highlight that rests `hoverDelayMs`
 * starts the prefetcher; the next highlight, or unmounting, cancels a pending one. A no-op without a prefetcher or
 * with PREFETCH.intent off.
 */
export function useHighlightIntent(): (to: string | null) => void {
  const prefetcher = use(PrefetcherContext);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  useEffect(() => cancel, [cancel]);
  return useCallback(
    (to: string | null) => {
      cancel();
      if (to === null || prefetcher === null || !PREFETCH.intent) return;
      timer.current = setTimeout(() => {
        timer.current = undefined;
        prefetcher.intent(to);
      }, PREFETCH.hoverDelayMs);
    },
    [cancel, prefetcher],
  );
}

/** What a row prefetch gets: the query client and the API, as a manifest's `prefetch` does. */
export interface RowPrefetchContext {
  readonly queryClient: QueryClient;
  readonly api: AppServices['api'];
}

/**
 * Rows that open a record of `routeId`'s page while it is on screen (the chat's conversation list, Files, People):
 * a LinkIntent whose gestures (the same as a link's) call `prefetch(key, context)` for the row's key, through the
 * prefetcher's `record` rules: never on a save-data connection, at most once per staleness window per record, again
 * after a failure (a prefetch that throws is a failure, never the row's problem). Undefined without a prefetcher
 * (isolated tests) or with PREFETCH.intent off. `prefetch` should only warm queries with the options the page reads
 * them with (`queryClient.prefetchQuery(…)`), so opening the record finds them.
 */
export function useRowIntent(
  routeId: RouteId,
  prefetch: (key: string, context: RowPrefetchContext) => unknown,
): LinkIntent | undefined {
  const prefetcher = use(PrefetcherContext);
  const queryClient = useQueryClient();
  const { api } = useServices();
  const latest = useRef(prefetch);
  useEffect(() => {
    latest.current = prefetch;
  });
  return useMemo(() => {
    if (prefetcher === null || !PREFETCH.intent) return undefined;
    const sink = {
      intent: (key: string) => prefetcher.record(routeId, key, () => latest.current(key, { queryClient, api })),
    };
    return { handlersFor: (key) => createIntentHandlers(key, sink) };
  }, [prefetcher, routeId, queryClient, api]);
}
