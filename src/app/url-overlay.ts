/**
 * An overlay whose open state is a search param (`?person=<id>`, `?file=<id>`), like the settings dialog: a link
 * or a reload reopens it and Back closes it. Opening from the page (a button, or a Link to `?name=value`) pushes a
 * history entry, so closing pops it and the history never fills with copies of the page; an overlay that arrived
 * with the URL (a shared link, a reload) closes by replacing the URL without the param. Stepping between values
 * (the next picture) replaces the entry.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { NavigationType, useLocation, useNavigate, useNavigationType } from 'react-router';

export interface UrlOverlay {
  /** The param's value, or null while the overlay is closed. */
  readonly value: string | null;
  /** Opens it (a new history entry), or steps to another value in place when it is open. */
  readonly open: (value: string) => void;
  readonly close: () => void;
}

function searchWith(search: string, name: string, value: string | null): string {
  const params = new URLSearchParams(search);
  if (value === null) params.delete(name);
  else params.set(name, value);
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

export function useUrlOverlay(name: string): UrlOverlay {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const value = new URLSearchParams(location.search).get(name);
  /** History entries (by key) this page opened on top of an entry without the param: closing pops them. */
  const opened = useRef(new Set<string>());
  const previous = useRef<{ readonly key: string; readonly value: string | null } | null>(null);

  useEffect(() => {
    const before = previous.current;
    previous.current = { key: location.key, value };
    if (value === null || before === null) return;
    const fromClosed = before.value === null && navigationType === NavigationType.Push;
    const stepped =
      before.value !== null && navigationType === NavigationType.Replace && opened.current.has(before.key);
    if (fromClosed || stepped) opened.current.add(location.key);
  }, [location.key, value, navigationType]);

  const open = useCallback(
    (next: string) => {
      const to = { pathname: location.pathname, search: searchWith(location.search, name, next), hash: location.hash };
      void navigate(to, { replace: value !== null });
    },
    [location, name, navigate, value],
  );

  const close = useCallback(() => {
    if (value === null) return;
    if (opened.current.has(location.key)) {
      void navigate(-1);
      return;
    }
    void navigate(
      { pathname: location.pathname, search: searchWith(location.search, name, null), hash: location.hash },
      { replace: true },
    );
  }, [value, location, name, navigate]);

  return useMemo(() => ({ value, open, close }), [value, open, close]);
}
