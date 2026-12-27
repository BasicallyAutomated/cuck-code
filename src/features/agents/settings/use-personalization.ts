/**
 * Personalization's server state (capability `agents.personalization`): the query (GET /v1/personalization) and one
 * mutation (PATCH) that writes the server's answer into the cache. PATCHes run one at a time, in order (a mutation
 * scope), so each answer is the newest server state; the memory switch shows its unanswered value meanwhile
 * (`usePendingUseMemory`), so a failed PATCH needs no rollback (its toast says why).
 */
import { useMutation, useMutationState, useQuery } from '@tanstack/react-query';
import type { ApiErrorCode, Personalization, PersonalizationPatch } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { t, type PlainCopyKey } from '../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { AGENTS_KEYS, personalizationQuery } from '../queries.ts';

const UPDATE_KEY = ['agents', 'personalization', 'update'] as const;
const UPDATE_SCOPE = { id: 'agents.personalization.update' } as const;

const errorCopyKey = (code: ApiErrorCode): `errors.code.${ApiErrorCode}` => `errors.code.${code}`;

export function usePersonalization() {
  const { api } = useServices();
  return useQuery(personalizationQuery(api));
}

/** PATCHes personalization; `failureKey` titles the toast when the server refuses. */
export function useUpdatePersonalization() {
  const { api } = useServices();
  const toast = useToast();
  return useMutation({
    mutationKey: UPDATE_KEY,
    scope: UPDATE_SCOPE,
    mutationFn: ({ patch }: { readonly patch: PersonalizationPatch; readonly failureKey: PlainCopyKey }) =>
      api.updatePersonalization(patch),
    onMutate: async (_variables, { client }) => {
      // A GET in flight could land after this PATCH's answer and put the old values back.
      await client.cancelQueries({ queryKey: AGENTS_KEYS.personalization });
    },
    onError: (error, { failureKey }) => {
      toast.show({
        title: t(failureKey),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
    onSuccess: (server: Personalization, _variables, _context, { client }) => {
      client.setQueryData<Personalization>(AGENTS_KEYS.personalization, server);
    },
  });
}

/** The newest unanswered `useMemory` value, or undefined when none is pending. */
export function usePendingUseMemory(): boolean | undefined {
  const pending = useMutationState({
    filters: { mutationKey: UPDATE_KEY, status: 'pending' },
    select: (mutation) => (mutation.state.variables as { readonly patch: PersonalizationPatch } | undefined)?.patch,
  });
  return pending.findLast((patch) => patch?.useMemory !== undefined)?.useMemory;
}
