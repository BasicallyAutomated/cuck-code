/**
 * useAppPreviewData — records for an app that is not saved anywhere: the builder's preview, the gallery. In memory,
 * per collection, checked like a server checks them (validateAppRecord); gone when the component unmounts. What it
 * returns spreads into AppView (`records`, `onAddRecord`, `onDeleteRecord`, `onClearCollection`).
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { collectionsOf, validateAppRecord, type AppDocument } from '../contract/index.ts';
import type { AppDataRecord } from '../contract/app-contract.generated.ts';
import { t } from '../adapters/strings.ts';
import type {
  AppActionResult,
  AppCollectionClear,
  AppPreviewData,
  AppRecordAdd,
  AppRecordDelete,
  AsyncState,
} from '../types.ts';

const OK: AppActionResult = { ok: true };

/** `seed`: records each collection starts with (by collection id). */
export function useAppPreviewData(
  document: AppDocument,
  seed: Readonly<Record<string, readonly AppDataRecord[]>> = {},
): AppPreviewData {
  const [stored, setStored] = useState<Readonly<Record<string, readonly AppDataRecord[]>>>(seed);
  const next = useRef(0);
  const records = useMemo(
    () =>
      Object.fromEntries(
        collectionsOf(document).map((collection): [string, AsyncState<readonly AppDataRecord[]>] => [
          collection.id,
          { status: 'success', data: stored[collection.id] ?? [] },
        ]),
      ),
    [document, stored],
  );

  const onAddRecord = useCallback<AppRecordAdd>(
    (collectionId, values) => {
      const collection = collectionsOf(document).find((candidate) => candidate.id === collectionId);
      if (collection === undefined || validateAppRecord(collection, values).length > 0) {
        return Promise.resolve({ ok: false, message: t('ui.apps.preview.invalid') });
      }
      next.current += 1;
      const record: AppDataRecord = {
        id: `preview-${String(next.current)}`,
        values,
        createdAt: new Date().toISOString(),
      };
      setStored((current) => ({ ...current, [collectionId]: [...(current[collectionId] ?? []), record] }));
      return Promise.resolve(OK);
    },
    [document],
  );

  const onDeleteRecord = useCallback<AppRecordDelete>((collectionId, recordId) => {
    setStored((current) => ({
      ...current,
      [collectionId]: (current[collectionId] ?? []).filter((record) => record.id !== recordId),
    }));
    return Promise.resolve(OK);
  }, []);

  const onClearCollection = useCallback<AppCollectionClear>((collectionId) => {
    setStored((current) => ({ ...current, [collectionId]: [] }));
    return Promise.resolve(OK);
  }, []);

  return { records, onAddRecord, onDeleteRecord, onClearCollection };
}
