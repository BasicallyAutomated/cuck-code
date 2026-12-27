/**
 * The app runtime's server state, shared by every place an app runs (the Apps tab, the chat's app panel): the app
 * itself and each collection's records. Keys start with `app-runtime` (owned here, not by a feature), so a feature
 * that changes an app (the builder's save, a restore) refreshes every view of it with one invalidation.
 */
import { queryOptions } from '@tanstack/react-query';
import type { Id } from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';

export const APP_RUNTIME_KEY = ['app-runtime'] as const;

export const appRuntimeKeys = {
  /** One app as a viewer sees it (`share`: the token a link opened it with). */
  app: (appId: Id, share?: string) => [...APP_RUNTIME_KEY, 'app', appId, share ?? ''] as const,
  /** Every view of one app (with or without a share token). */
  appAll: (appId: Id) => [...APP_RUNTIME_KEY, 'app', appId] as const,
  records: (appId: Id, collectionId: string) => [...APP_RUNTIME_KEY, 'records', appId, collectionId] as const,
  /** Every collection of one app. */
  recordsAll: (appId: Id) => [...APP_RUNTIME_KEY, 'records', appId] as const,
  image: (url: string) => [...APP_RUNTIME_KEY, 'image', url] as const,
};

/** One app (with its document), as `getApp` answers it. */
export function appQuery(api: ApiClient, appId: Id, share?: string) {
  return queryOptions({
    queryKey: appRuntimeKeys.app(appId, share),
    queryFn: ({ signal }) => api.getApp(appId, share === undefined ? {} : { share }, { signal }),
  });
}

/** One collection's records. */
export function appRecordsQuery(api: ApiClient, appId: Id, collectionId: string, share?: string) {
  return queryOptions({
    queryKey: appRuntimeKeys.records(appId, collectionId),
    queryFn: ({ signal }) => api.listAppRecords(appId, collectionId, share === undefined ? {} : { share }, { signal }),
  });
}
