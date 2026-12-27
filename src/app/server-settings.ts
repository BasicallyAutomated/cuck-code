/**
 * The server-backed settings, read side (GET /v1/settings): app-wide state any feature may read (chat reads
 * `general.sendOnEnter`). Editing them — the optimistic PATCH queue — belongs to the settings feature
 * (src/features/settings/use-settings.ts), which shares this query key.
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { Settings } from '../api/contract/index.ts';
import { useServices } from './services.ts';

export const SETTINGS_QUERY_KEY = ['settings'] as const;

export function useSettingsQuery(): UseQueryResult<Settings> {
  const { api } = useServices();
  return useQuery({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => api.getSettings({ signal }),
  });
}
