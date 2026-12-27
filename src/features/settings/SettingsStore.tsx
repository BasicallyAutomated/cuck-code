/**
 * The server-backed settings (GET /v1/settings, PATCH /v1/settings: ./use-settings.ts) for the rows that show them,
 * General › Chat and Notifications and Privacy › Data & privacy. The dialog provides it once; only those rows read it,
 * so a toggle re-renders them and nothing else (the dialog, its navigation and the other sections stay as they are).
 */
import { useCallback, useMemo, type ReactNode } from 'react';
import { toAsyncState } from '../../app/shell/index.ts';
import { patchFor, type AnySettingField } from './settings-model.ts';
import { SettingsStoreContext, type SettingsStore } from './settings-store.ts';
import { useOptimisticSettings, useSettingsQuery, useUpdateSettings } from './use-settings.ts';

export function SettingsStoreProvider({ children }: { readonly children: ReactNode }) {
  const query = useSettingsQuery();
  const settings = useOptimisticSettings(query.data);
  const { mutate } = useUpdateSettings();
  const { refetch, status, error } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const change = useCallback(
    (field: AnySettingField, value: boolean) => {
      mutate(patchFor(field, value));
    },
    [mutate],
  );
  const store = useMemo<SettingsStore>(
    () => ({ state: toAsyncState({ status, data: settings, error }, retry), change }),
    [status, settings, error, retry, change],
  );
  return <SettingsStoreContext value={store}>{children}</SettingsStoreContext>;
}
