/**
 * The cursor-paged infinite query behind CollectionPage, as options a feature's `prefetch` can warm with exactly
 * the key, page size and paging the page uses. Light on purpose (no React): feature manifests import it.
 */
import { infiniteQueryOptions, type QueryKey } from '@tanstack/react-query';
import type { RequestOptions } from '../../api/index.ts';
import type { Cursor, CursorPage, PageQuery } from '../../api/contract/index.ts';

/** Grid-friendly page size (divisible by 2, 3 and 4 columns). */
export const COLLECTION_PAGE_SIZE = 24;

/** One page of a collection: a feature's list endpoint. */
export type FetchCollectionPage<T> = (query: PageQuery, options: RequestOptions) => Promise<CursorPage<T>>;

/** Newest first: "Load more" walks towards OLDER items (./collection-paging.ts). Every page is kept. */
export function collectionQueryOptions<T>(
  queryKey: QueryKey,
  fetchPage: FetchCollectionPage<T>,
  pageSize: number = COLLECTION_PAGE_SIZE,
) {
  return infiniteQueryOptions({
    queryKey,
    queryFn: ({ pageParam, signal }) =>
      fetchPage(pageParam === null ? { limit: pageSize } : { limit: pageSize, before: pageParam }, { signal }),
    initialPageParam: null as Cursor | null,
    getNextPageParam: (last: CursorPage<T>) => last.prevCursor,
    // Every page is kept: "Load more" must never drop what the user already scrolled through.
    structuralSharing: false,
  });
}
