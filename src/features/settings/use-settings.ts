/**
 * Server-backed settings: one query (GET /v1/settings) and one optimistic mutation (PATCH /v1/settings).
 *
 * Optimistic updates live in the UI, not in the cache: the query cache only ever holds what the server said,
 * and the page shows it with every unanswered PATCH overlaid, oldest first (useOptimisticSettings). So:
 *  - a failed PATCH needs no rollback: its overlay disappears when it settles (and a toast says why);
 *  - an older response can never undo a newer pending change — toggling one switch twice quickly shows the
 *    second value throughout, whatever the first request's outcome;
 *  - PATCHes run one at a time, in the order the user made them (a mutation scope), so the server applies
 *    them in that order and each response is the newest server state when it lands.
 * No refetch either way: the response carries the truth.
 */
import { useMutation, useMutationState, type UseMutationResult } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { ApiErrorCode, Settings, SettingsPatch } from '../../api/contract/index.ts';
import { SETTINGS_QUERY_KEY } from '../../app/server-settings.ts';
import { useServices } from '../../app/services.ts';
import { toApiErrorBody } from '../../app/shell/index.ts';
import { t } from '../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { isSettingsPatch, withPendingPatches } from './settings-model.ts';

// The read side (the GET query) is app-wide state, shared with other features; it lives in src/app.
export { useSettingsQuery } from '../../app/server-settings.ts';

const UPDATE_SETTINGS_MUTATION_KEY = ['settings', 'update'] as const;
/** Every settings PATCH shares one queue (see the header). */
const UPDATE_SETTINGS_SCOPE = { id: 'settings.update' } as const;

/** The user-facing sentence for an error code (the UI never shows ApiError.message). */
const errorCopyKey = (code: ApiErrorCode): `errors.code.${ApiErrorCode}` => `errors.code.${code}`;

/** The server's settings with every unanswered PATCH applied on top (undefined until the GET succeeds). */
export function useOptimisticSettings(server: Settings | undefined): Settings | undefined {
  // Mutation-cache order is submission order. The result array keeps its identity while nothing changes.
  const pending = useMutationState({
    filters: { mutationKey: UPDATE_SETTINGS_MUTATION_KEY, status: 'pending' },
    select: (mutation) => mutation.state.variables,
  });
  return useMemo(
    () => (server === undefined ? undefined : withPendingPatches(server, pending.filter(isSettingsPatch))),
    [server, pending],
  );
}

export function useUpdateSettings(): UseMutationResult<Settings, unknown, SettingsPatch> {
  const { api } = useServices();
  const toast = useToast();
  return useMutation({
    mutationKey: UPDATE_SETTINGS_MUTATION_KEY,
    scope: UPDATE_SETTINGS_SCOPE,
    mutationFn: (patch: SettingsPatch) => api.updateSettings(patch),
    onMutate: async (_patch, { client }) => {
      // A GET in flight could land after this PATCH's response and put pre-PATCH values back in the cache.
      await client.cancelQueries({ queryKey: SETTINGS_QUERY_KEY });
    },
    onError: (error) => {
      const body = toApiErrorBody(error);
      toast.show({
        title: t('settings.account.saveFailed'),
        description: t(errorCopyKey(body.code)),
        tone: 'danger',
      });
    },
    onSuccess: (server, _patch, _context, { client }) => {
      // Serialized, so this is the newest server state; newer pending PATCHes stay overlaid on top of it.
      client.setQueryData<Settings>(SETTINGS_QUERY_KEY, server);
    },
  });
}
