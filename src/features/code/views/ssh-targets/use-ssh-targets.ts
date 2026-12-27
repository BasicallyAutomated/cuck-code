/**
 * The SSH targets panel's server state (A6.1, A6.2): one query over GET …/ssh-targets for the open project, and the
 * controls as mutations. A change answers the target as it is now, which replaces its entry in the cached list at
 * once; adding one and the kill switch refetch. A failure shows the standard toast.
 */
import { queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  CreateSshTargetRequest,
  ScanSshHostKeysRequest,
  SshTargetEntry,
  SshTargetsData,
} from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { useMutationErrorToast } from '../../../../app/mutation-toast.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const sshTargetsKey = (projectId: string) => [...CODE_QUERY_KEY, 'ssh-targets', projectId] as const;

/**
 * Leases come and go under the panel (an agent opens one, its time runs out): read it every 15 s while it is shown,
 * and at once whenever it is shown again.
 */
export const SSH_TARGETS_REFRESH_MS = 15_000;

export function sshTargetsQuery(api: ApiClient, projectId: string) {
  return queryOptions({
    queryKey: sshTargetsKey(projectId),
    queryFn: ({ signal }) => api.listSshTargets(projectId, { signal }),
    refetchInterval: SSH_TARGETS_REFRESH_MS,
    // Shown again after a while away (a paused panel): read now, not up to a minute late.
    refetchOnMount: 'always',
  });
}

export function useSshTargets(projectId: string) {
  const { api } = useServices();
  return useQuery(sshTargetsQuery(api, projectId));
}

function replaceEntry(client: QueryClient, projectId: string, target: SshTargetEntry): void {
  client.setQueryData<SshTargetsData>(sshTargetsKey(projectId), (data) =>
    data === undefined
      ? data
      : { ...data, targets: data.targets.map((entry) => (entry.id === target.id ? target : entry)) },
  );
}

export function useAddSshTarget(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return {
    create: useMutation({
      mutationFn: (body: CreateSshTargetRequest) => api.createSshTarget(projectId, body),
      onSuccess: () => client.invalidateQueries({ queryKey: sshTargetsKey(projectId) }),
      onError: toast(t('sshTargets.add.failed')),
    }),
    scan: useMutation({
      mutationFn: (body: ScanSshHostKeysRequest) => api.scanSshHostKeys(projectId, body),
      onError: toast(t('sshTargets.add.scanFailed')),
    }),
  };
}

/** One target's controls (the server allows each to whoever added it or a server admin; a lease to its holder too). */
export function useSshTargetControls(projectId: string, targetId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  const onSuccess = (target: SshTargetEntry) => {
    replaceEntry(client, projectId, target);
  };
  return {
    onOff: useMutation({
      mutationFn: (disabled: boolean) => api.updateSshTarget(projectId, targetId, { disabled }),
      onSuccess,
      onError: toast(t('sshTargets.onOff.failed')),
    }),
    endLease: useMutation({
      mutationFn: (leaseId: string) => api.endSshTargetLease(projectId, targetId, leaseId),
      onSuccess,
      onError: toast(t('sshTargets.leases.failed')),
    }),
    kill: useMutation({
      mutationFn: () => api.killSshTargetLeases(projectId, targetId),
      onSuccess: () => client.invalidateQueries({ queryKey: sshTargetsKey(projectId) }),
      onError: toast(t('sshTargets.kill.failed')),
    }),
  };
}
