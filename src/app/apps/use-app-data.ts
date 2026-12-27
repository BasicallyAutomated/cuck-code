/**
 * useAppData — what an AppView of a hosted app needs from the server, spread into it: each collection's records
 * (one query per collection, four states each), the record actions (adding writes the server's record into the cache;
 * deleting and clearing for people who can edit the app), and the image blocks' pictures through the media proxy.
 * A refusal comes back as the catalog's text for its code (a quota: "There's no room for more…").
 */
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  collectionsOf,
  walkBlocks,
  type App,
  type AppDataRecord,
  type AppRecordList,
} from '../../api/contract/index.ts';
import { t } from '../../copy/index.ts';
import type { AppActionResult, AppCollectionClear, AppRecordAdd, AppRecordDelete, AsyncState } from '@cuckcode/ui';
import { useServices } from '../services.ts';
import { toApiErrorBody, toAsyncState } from '../shell/async-state.ts';
import { appRecordsQuery, appRuntimeKeys } from './queries.ts';

export interface AppData {
  readonly records: Readonly<Record<string, AsyncState<readonly AppDataRecord[]>>>;
  readonly onAddRecord: AppRecordAdd;
  /** Absent for people who cannot edit the app. */
  readonly onDeleteRecord?: AppRecordDelete;
  readonly onClearCollection?: AppCollectionClear;
  readonly images: Readonly<Record<string, string>>;
}

const OK: AppActionResult = { ok: true };

/** The catalog's words for a failed action. */
const refusal = (error: unknown): AppActionResult => ({
  ok: false,
  message: t(`errors.code.${toApiErrorBody(error).code}`),
});

/** One object URL per fetched picture, kept for the session (a few per app). */
const objectUrls = new WeakMap<Blob, string>();
function objectUrlFor(blob: Blob): string {
  let url = objectUrls.get(blob);
  if (url === undefined) {
    url = URL.createObjectURL(blob);
    objectUrls.set(blob, url);
  }
  return url;
}

/** The data of `app` (`share`: the token a link opened it with, sent with every request). */
export function useAppData(app: App, share?: string): AppData {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const collections = collectionsOf(app.document);
  const recordQueries = useQueries({
    queries: collections.map((collection) => appRecordsQuery(api, app.id, collection.id, share)),
  });
  const imageUrls = useMemo(
    () =>
      app.document.kind === 'blocks'
        ? [
            ...new Set(
              [...walkBlocks(app.document.blocks)].flatMap((block) => (block.type === 'image' ? [block.src] : [])),
            ),
          ]
        : [],
    [app.document],
  );
  const imageQueries = useQueries({
    queries: imageUrls.map((url) => ({
      queryKey: appRuntimeKeys.image(url),
      queryFn: ({ signal }: { readonly signal: AbortSignal }) => api.fetchImage(url, { signal }),
      staleTime: Number.POSITIVE_INFINITY,
      retry: false,
    })),
  });

  const records = Object.fromEntries(
    collections.map((collection, index) => {
      const query = recordQueries[index];
      const state: AsyncState<readonly AppDataRecord[]> =
        query === undefined
          ? { status: 'loading' }
          : toAsyncState({ status: query.status, data: query.data?.items, error: query.error }, () => {
              void query.refetch();
            });
      return [collection.id, state];
    }),
  );
  const images = Object.fromEntries(
    imageUrls.flatMap((url, index) => {
      const blob = imageQueries[index]?.data;
      return blob === undefined ? [] : [[url, objectUrlFor(blob)]];
    }),
  );

  const writeRecords = (
    collectionId: string,
    change: (items: readonly AppDataRecord[]) => readonly AppDataRecord[],
  ) => {
    queryClient.setQueryData<AppRecordList>(appRuntimeKeys.records(app.id, collectionId), (current) =>
      current === undefined ? current : { ...current, items: change(current.items) },
    );
  };
  // The app's usage (records per collection) changed with the data.
  const refreshApp = (): void => {
    void queryClient.invalidateQueries({ queryKey: appRuntimeKeys.appAll(app.id) });
  };

  const onAddRecord: AppRecordAdd = async (collectionId, values) => {
    try {
      const record = await api.createAppRecord(app.id, collectionId, { values }, share === undefined ? {} : { share });
      writeRecords(collectionId, (items) => [...items, record]);
      refreshApp();
      return OK;
    } catch (error) {
      return refusal(error);
    }
  };
  const onDeleteRecord: AppRecordDelete = async (collectionId, recordId) => {
    try {
      await api.deleteAppRecord(app.id, collectionId, recordId);
      writeRecords(collectionId, (items) => items.filter((item) => item.id !== recordId));
      refreshApp();
      return OK;
    } catch (error) {
      return refusal(error);
    }
  };
  const onClearCollection: AppCollectionClear = async (collectionId) => {
    try {
      await api.clearAppCollection(app.id, collectionId);
      writeRecords(collectionId, () => []);
      refreshApp();
      return OK;
    } catch (error) {
      return refusal(error);
    }
  };

  return {
    records,
    onAddRecord,
    ...(app.canEdit ? { onDeleteRecord, onClearCollection } : {}),
    images,
  };
}
