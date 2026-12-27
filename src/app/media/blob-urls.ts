/**
 * Bytes the API serves (generated pictures, audio and video files, captions) as blob: URLs, which the CSP allows for
 * images and media: each id is fetched once per session under the owner's key and its object URL kept for the
 * session (src/app/remote-images.ts › objectUrlFor). One hook for every kind, so pictures, clips and captions load the
 * same way.
 */
import { useQueries, useQuery, type QueryKey } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { RequestOptions } from '../../api/index.ts';
import { objectUrlFor } from '../remote-images.ts';

/** Fetches one item's bytes. */
export type FetchBlob = (id: string, options: RequestOptions) => Promise<Blob>;

const QUERY_OPTIONS = { staleTime: Number.POSITIVE_INFINITY, gcTime: Number.POSITIVE_INFINITY, retry: false } as const;

/** One item's blob: URL once loaded (undefined while loading, after a failure, or for no id), and whether it failed. */
export function useBlobUrl(
  key: QueryKey,
  id: string | null,
  fetch: FetchBlob,
): { readonly url: string | undefined; readonly failed: boolean } {
  const query = useQuery({
    queryKey: [...key, id],
    queryFn: ({ signal }) => fetch(id ?? '', { signal }),
    enabled: id !== null,
    ...QUERY_OPTIONS,
  });
  return { url: query.data === undefined ? undefined : objectUrlFor(query.data), failed: query.isError };
}

/** Several items at once (pass a memoised list): id → blob: URL, for the ones loaded so far. */
export function useBlobUrls(key: QueryKey, ids: readonly string[], fetch: FetchBlob): ReadonlyMap<string, string> {
  const combine = useCallback(
    (results: readonly { readonly data?: Blob | undefined }[]): ReadonlyMap<string, string> => {
      const loaded = new Map<string, string>();
      results.forEach((result, index) => {
        const id = ids[index];
        if (result.data !== undefined && id !== undefined) loaded.set(id, objectUrlFor(result.data));
      });
      return loaded;
    },
    [ids],
  );
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: [...key, id],
      queryFn: ({ signal }: { readonly signal: AbortSignal }) => fetch(id, { signal }),
      ...QUERY_OPTIONS,
    })),
    combine,
  });
}
