/**
 * The "Load more" pattern every paged collection shares (10 Patterns › Collection page): `useCollectionPaging()`
 * over a cursor-paged infinite query gives the items in display order, the StateView state and the footer's state;
 * `CollectionFooter` (./CollectionFooter.tsx) draws "Load more" (a secondary Button, `loading` while it runs), a compact ErrorState with
 * Retry under a title when the next page fails, or the end marker, and keeps focus in the footer when its control
 * is swapped. CollectionPage is built on them, and so are the filtered collections (Files, People) that render
 * their own filters above the StateView.
 *
 * Per the contract, a query without a cursor answers the NEWEST (or first) items and every page's `data` is in
 * ascending order, so "Load more" follows `prevCursor` (TanStack's "next page") and each page is reversed for
 * display.
 */
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { ApiErrorBody, CursorPage } from '../../api/contract/index.ts';
import type { CopyText } from '../../copy/index.ts';
import { useAnnounce, type AsyncState } from '@cuckcode/ui';
import { toApiErrorBody, toAsyncState } from './async-state.ts';

/** What the footer shows. */
export interface CollectionFooterState {
  readonly hasNextPage: boolean;
  readonly loading: boolean;
  readonly error: ApiErrorBody | null;
  readonly onLoadMore: () => void;
}

export interface CollectionPaging<T> {
  /** Every loaded item, in display order; undefined until the first page lands. */
  readonly items: readonly T[] | undefined;
  /** For StateView (retry refetches every loaded page). */
  readonly state: AsyncState<readonly T[]>;
  readonly footer: CollectionFooterState;
}

/**
 * The paging state of a cursor-paged infinite query. `loaded(added, total)` is announced after each "Load more"
 * that added items (politely, once).
 */
export function useCollectionPaging<T>(
  query: UseInfiniteQueryResult<InfiniteData<CursorPage<T>>>,
  loaded: (added: number, total: number) => CopyText,
): CollectionPaging<T> {
  const announce = useAnnounce();
  const { data, fetchNextPage, refetch } = query;
  const items = useMemo(() => data?.pages.flatMap((page) => page.data.toReversed()), [data]);
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: items, error: query.error }, retry);

  const latestLoaded = useRef(loaded);
  useEffect(() => {
    latestLoaded.current = loaded;
  });
  const onLoadMore = useCallback(() => {
    const before = items?.length ?? 0;
    void fetchNextPage().then((result) => {
      if (result.isFetchNextPageError) return;
      const total = result.data?.pages.reduce((sum, page) => sum + page.data.length, 0) ?? before;
      if (total > before) announce(latestLoaded.current(total - before, total));
    });
  }, [items, fetchNextPage, announce]);

  return {
    items,
    state,
    footer: {
      hasNextPage: query.hasNextPage,
      loading: query.isFetchingNextPage,
      error: query.isFetchNextPageError ? toApiErrorBody(query.error) : null,
      onLoadMore,
    },
  };
}
