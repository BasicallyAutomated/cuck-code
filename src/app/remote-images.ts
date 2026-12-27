/**
 * Remote pictures (people's avatars, file previews) as blob: URLs: CSP keeps `img-src` to self/blob:, so every
 * remote image goes through the media proxy (`ApiClient.fetchImage`). Each URL is fetched once per session and
 * its object URL is kept for the session (never revoked while it may be on screen), like the profile picture.
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useServices } from './services.ts';

const REMOTE_IMAGE_KEY = 'remote-image';

const objectUrls = new WeakMap<Blob, string>();

/** A blob: URL for a fetched Blob, made once per Blob and kept for the session (it may be on screen). */
export function objectUrlFor(blob: Blob): string {
  let url = objectUrls.get(blob);
  if (url === undefined) {
    url = URL.createObjectURL(blob);
    objectUrls.set(blob, url);
  }
  return url;
}

const QUERY_OPTIONS = { staleTime: Number.POSITIVE_INFINITY, gcTime: Number.POSITIVE_INFINITY, retry: false } as const;

/** One remote picture: its blob: URL once loaded; undefined while loading, after a failure, or for no URL. */
export function useRemoteImage(url: string | null | undefined): string | undefined {
  const { api } = useServices();
  const remote = url ?? null;
  const picture = useQuery({
    queryKey: [REMOTE_IMAGE_KEY, remote],
    queryFn: ({ signal }) => api.fetchImage(remote ?? '', { signal }),
    enabled: remote !== null,
    ...QUERY_OPTIONS,
  });
  return picture.data === undefined ? undefined : objectUrlFor(picture.data);
}

/** Several remote pictures at once (pass a memoised list): remote URL → blob: URL, for the ones loaded so far. */
export function useRemoteImages(urls: readonly string[]): ReadonlyMap<string, string> {
  const { api } = useServices();
  const combine = useCallback(
    (results: readonly { readonly data?: Blob | undefined }[]): ReadonlyMap<string, string> => {
      const loaded = new Map<string, string>();
      results.forEach((result, index) => {
        const url = urls[index];
        if (result.data !== undefined && url !== undefined) loaded.set(url, objectUrlFor(result.data));
      });
      return loaded;
    },
    [urls],
  );
  return useQueries({
    queries: urls.map((url) => ({
      queryKey: [REMOTE_IMAGE_KEY, url],
      queryFn: ({ signal }: { readonly signal: AbortSignal }) => api.fetchImage(url, { signal }),
      ...QUERY_OPTIONS,
    })),
    combine,
  });
}
