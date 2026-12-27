/**
 * The Agents tab's mutations. Each writes the server's answer into the cache (coding standards › mutations write
 * the answer, not a guess) and says what failed in a toast with the error code's catalog text; deletes and creates
 * wait for the server (10-patterns › optimistic updates). Queries live in ./queries.ts.
 */
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useServices } from '../../app/services.ts';
import { toApiErrorBody } from '../../app/shell/index.ts';
import { t, type PlainCopyKey } from '../../copy/index.ts';
import type { ApiErrorCode } from '../../api/contract/index.ts';
import { useToast } from '@cuckcode/ui';
import type { ApiClient } from '../../api/index.ts';

const errorCopyKey = (code: ApiErrorCode): `errors.code.${ApiErrorCode}` => `errors.code.${code}`;

export interface AgentMutationOptions<V, R> {
  /** A constant key (pending state is found by it). */
  readonly mutationKey: readonly unknown[];
  readonly run: (api: ApiClient, variables: V) => Promise<R>;
  /** Writes the answer into the cache (setQueryData / invalidateQueries). */
  readonly onSuccess?: (result: R, variables: V, client: QueryClient) => void;
  /** The failure toast's title (default "Your change wasn’t saved"). */
  readonly failureTitle?: PlainCopyKey;
}

/** One mutation of the tab: the API call, the cache write, the failure toast. */
export function useAgentMutation<V, R>({ mutationKey, run, onSuccess, failureTitle }: AgentMutationOptions<V, R>) {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationKey,
    mutationFn: (variables: V) => run(api, variables),
    onSuccess: (result, variables) => {
      onSuccess?.(result, variables, client);
    },
    onError: (error) => {
      toast.show({
        title: t(failureTitle ?? 'agents.common.saveFailed'),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
  });
}

/** A cached list answer: `{ [field]: items }` (every list endpoint of this API has this shape). */
type ListData = Readonly<Record<string, readonly { readonly id: string }[]>>;

/** Replaces the item with the same id in a cached list (`{ [field]: items }`), or adds it (at the start by default). */
export function upsertIn(
  client: QueryClient,
  key: readonly unknown[],
  field: string,
  item: { readonly id: string },
  position: 'start' | 'end' = 'start',
): void {
  client.setQueryData<ListData>(key, (data) => {
    const list = data?.[field];
    if (data === undefined || list === undefined) return data;
    const known = list.some((entry) => entry.id === item.id);
    const next = known
      ? list.map((entry) => (entry.id === item.id ? item : entry))
      : position === 'start'
        ? [item, ...list]
        : [...list, item];
    return { ...data, [field]: next };
  });
}

/** Removes the item with this id from a cached list (`{ [field]: items }`). */
export function removeFrom(client: QueryClient, key: readonly unknown[], field: string, id: string): void {
  client.setQueryData<ListData>(key, (data) => {
    const list = data?.[field];
    return data === undefined || list === undefined
      ? data
      : { ...data, [field]: list.filter((entry) => entry.id !== id) };
  });
}
