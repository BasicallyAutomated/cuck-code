/**
 * Shared memory's queries and mutations for the screens (My memories, a project's memories, a machine's notes,
 * Settings › AI memory): one list query keyed by its filter, and the actions (edit, forget, publish, reject, pin,
 * create) that write the server's answer back into the cache (a change is shown after the server accepted it, never
 * guessed).
 */
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  ListSharedMemoriesQuery,
  SharedMemory,
  SharedMemoryDetail,
  SharedMemoryKind,
} from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';
import { useServices } from '../services.ts';
import { toApiErrorBody } from '../shell/index.ts';
import { t } from '../../copy/index.ts';
import { useToast } from '@cuckcode/ui';

export const MEMORY_KEYS = {
  all: ['memory'] as const,
  list: (query: ListSharedMemoriesQuery) => ['memory', 'list', query] as const,
  detail: (id: string) => ['memory', 'detail', id] as const,
};

export function sharedMemoriesQuery(api: ApiClient, query: ListSharedMemoriesQuery) {
  return queryOptions({
    queryKey: MEMORY_KEYS.list(query),
    queryFn: ({ signal }) => api.listSharedMemories(query, { signal }),
  });
}

export function sharedMemoryQuery(api: ApiClient, id: string) {
  return queryOptions({
    queryKey: MEMORY_KEYS.detail(id),
    queryFn: ({ signal }): Promise<SharedMemoryDetail> => api.getSharedMemory(id, { signal }),
  });
}

export type MemoryAction =
  | { readonly kind: 'edit'; readonly id: string; readonly text: string; readonly memoryKind?: SharedMemoryKind }
  | { readonly kind: 'forget'; readonly id: string }
  | { readonly kind: 'publish'; readonly id: string }
  | { readonly kind: 'reject'; readonly id: string }
  | { readonly kind: 'pin'; readonly id: string; readonly pinned: boolean }
  | {
      readonly kind: 'create';
      readonly text: string;
      readonly scope: 'person' | 'project' | 'machine';
      readonly projectId?: string;
      readonly machineId?: string;
    };

function run(api: ApiClient, action: MemoryAction): Promise<SharedMemory> {
  switch (action.kind) {
    case 'edit':
      return api.updateSharedMemory(action.id, {
        text: action.text,
        ...(action.memoryKind === undefined ? {} : { kind: action.memoryKind }),
      });
    case 'forget':
      return api.forgetSharedMemory(action.id);
    case 'publish':
      return api.decideSharedMemory(action.id, { decision: 'publish' });
    case 'reject':
      return api.decideSharedMemory(action.id, { decision: 'reject' });
    case 'pin':
      return api.updateSharedMemory(action.id, { pinned: action.pinned });
    case 'create':
      return api.createSharedMemory({
        text: action.text,
        kind: 'fact',
        scope: action.scope,
        ...(action.projectId === undefined ? {} : { projectId: action.projectId }),
        ...(action.machineId === undefined ? {} : { machineId: action.machineId }),
      });
  }
}

/** One mutation for every action; every list and detail refetches from the server afterwards. */
export function useMemoryAction(onDone?: (action: MemoryAction, result: SharedMemory) => void) {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationKey: ['memory', 'act'],
    mutationFn: (action: MemoryAction) => run(api, action),
    onSuccess: (result, action) => {
      void client.invalidateQueries({ queryKey: MEMORY_KEYS.all });
      onDone?.(action, result);
    },
    onError: (error) => {
      toast.show({
        title: t('memory.notes.actionFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
}
