/**
 * Search text and filters that live in the URL (10 Patterns › Search and filters in the URL), shared by the
 * filtered collections (Files, People, Documents) and by every page that keeps a view, a dialog or a selection in
 * the search params:
 *  - `useUpdateSearchParams()` changes the params with an updater that starts from the URL as it stands NOW. Use it
 *    instead of the setter of `useSearchParams()`: react-router's updater starts from the params of the last
 *    render, so two changes before a re-render (a search that lands, then a sort chosen at once) drop the first;
 *  - `useSetSearchParam()` writes one param, or removes it for null / '', replacing the history entry (typing and
 *    filtering never fill the history);
 *  - `useUrlSearchText()` is the search field's text: it answers every key at once, the URL (and so the query)
 *    follows after a short pause, and a search that arrives with the URL (Back, a link) replaces what it holds.
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import {
  UNSAFE_DataRouterContext,
  UNSAFE_NavigationContext,
  useLocation,
  useNavigate,
  useSearchParams,
  type Location,
  type NavigateOptions,
} from 'react-router';

/** Typing pauses this long before the search reaches the URL. */
export const URL_SEARCH_DELAY_MS = 250;

/** Turns the params as they stand now into the params to show. */
export type SearchParamsUpdate = (current: URLSearchParams) => URLSearchParams;
export type UpdateSearchParams = (update: SearchParamsUpdate, options?: NavigateOptions) => void;
export type SetSearchParam = (name: string, value: string | null | undefined) => void;

// The search last sent to each router, with the key of the location it was sent from. A data router lands a
// navigation a microtask later, so a second change in the same tick builds on what the first one sent, not on the
// location the router still shows. Once the router has moved on (a new key), the entry no longer applies.
const sentSearch = new WeakMap<object, { readonly from: string; readonly search: string }>();

/** Where the router is now: a data router's state, a history's location, else the rendered location. */
function liveLocation(
  router: { readonly state: { readonly location: Location } } | undefined,
  navigator: object,
  rendered: Location,
): Location {
  if (router) return router.state.location;
  if ('location' in navigator) return (navigator as { readonly location: Location }).location;
  return rendered;
}

export function useUpdateSearchParams(): UpdateSearchParams {
  const router = useContext(UNSAFE_DataRouterContext)?.router;
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const rendered = useLocation();
  const navigate = useNavigate();
  return useCallback(
    (update, options) => {
      const source: object = router ?? navigator;
      const live = liveLocation(router, navigator, rendered);
      const sent = sentSearch.get(source);
      const current = new URLSearchParams(sent?.from === live.key ? sent.search : live.search);
      const search = `?${update(current).toString()}`;
      sentSearch.set(source, { from: live.key, search });
      void navigate(search, options);
    },
    [router, navigator, rendered, navigate],
  );
}

export function useSetSearchParam(): SetSearchParam {
  const update = useUpdateSearchParams();
  return useCallback(
    (name, value) => {
      update(
        (current) => {
          const next = new URLSearchParams(current);
          if (value === null || value === undefined || value === '') next.delete(name);
          else next.set(name, value);
          return next;
        },
        { replace: true },
      );
    },
    [update],
  );
}

export interface UrlSearchText {
  /** What the field shows. */
  readonly text: string;
  readonly setText: (text: string) => void;
  /** The search in the URL (what the query uses). */
  readonly q: string;
}

export function useUrlSearchText(name = 'q', delayMs = URL_SEARCH_DELAY_MS): UrlSearchText {
  const [params] = useSearchParams();
  const setParam = useSetSearchParam();
  const q = params.get(name) ?? '';
  const [text, setText] = useState(q);
  // A new search from the URL (Back, a link, Clear filters) replaces what the field holds.
  const [shownQ, setShownQ] = useState(q);
  if (shownQ !== q) {
    setShownQ(q);
    setText(q);
  }
  useEffect(() => {
    if (text === q) return undefined;
    const timer = window.setTimeout(() => {
      setParam(name, text);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [text, q, name, delayMs, setParam]);
  return { text, setText, q };
}
