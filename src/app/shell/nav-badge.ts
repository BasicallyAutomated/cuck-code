/**
 * The count on a nav destination (a manifest's `nav.badge`, FeatureNavBadge): its query, kept fresh by realtime (a
 * matching `resource.changed`, or a `realtime.resync`). The query is the feature page's own (same key, same request),
 * so opening the tab costs nothing more. It starts once the shell is idle, never competing with the first paint (the
 * request may load the feature's API fragment in the worker). No badge: no request.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { onIdle } from '../../lib/schedule.ts';
import type { FeatureNavBadge } from '../features/manifest.ts';
import { useServices } from '../services.ts';

/** The key of a destination without a badge (its query never runs). */
const NO_BADGE = ['nav-badge', 'none'] as const;

/** The longest the badge waits for an idle moment after the shell first renders. */
const IDLE_TIMEOUT_MS = 4_000;

/** A positive count to show, else undefined. */
export function useNavBadge(badge: FeatureNavBadge | undefined): number | undefined {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (badge === undefined) return undefined;
    return onIdle(
      () => {
        setIdle(true);
      },
      { timeoutMs: IDLE_TIMEOUT_MS },
    );
  }, [badge]);
  const query = useQuery({
    queryKey: badge?.queryKey ?? NO_BADGE,
    queryFn: ({ signal }) => (badge === undefined ? Promise.resolve(null) : badge.load(api, signal)),
    enabled: badge !== undefined && idle,
  });
  useEffect(() => {
    if (badge === undefined) return undefined;
    const { queryKey, refetchOn } = badge;
    return api.subscribe((event) => {
      const stale =
        event.type === 'realtime.resync' || (event.type === 'resource.changed' && refetchOn?.(event.resource) === true);
      if (stale) void queryClient.invalidateQueries({ queryKey, exact: true });
    });
  }, [api, queryClient, badge]);
  if (badge === undefined || query.data === undefined || query.data === null) return undefined;
  const count = badge.count(query.data);
  return count > 0 ? count : undefined;
}
