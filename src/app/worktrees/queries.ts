/**
 * Working trees' server state (devices D7, D8), shared by the Code tab's Working trees panel and the fleet machine
 * view (two tabs, so it lives here, not in either): a project's trees, a device's trees, the project's local inputs,
 * and the three wipes. A wipe refetches every worktree query (a tree is in both a project's list and its device's).
 * A failure shows the standard toast.
 */
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WipeMode, WipeWorkingTreesAnswer } from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';
import { useCopy } from '../../copy/index.ts';
import { useMutationErrorToast } from '../mutation-toast.ts';
import { useServices } from '../services.ts';

export const WORKTREES_QUERY_KEY = ['worktrees'] as const;
export const projectWorktreesKey = (projectId: string) => [...WORKTREES_QUERY_KEY, 'project', projectId] as const;
export const deviceWorktreesKey = (machineId: string) => [...WORKTREES_QUERY_KEY, 'device', machineId] as const;
export const worktreeInputsKey = (projectId: string) => [...WORKTREES_QUERY_KEY, 'inputs', projectId] as const;

/**
 * Devices report their trees on a change and at least on every connect: a 30 s look keeps the panel honest (a change
 * made here answers at once; 15 s made the fleet board alone read it four times a minute).
 */
export const WORKTREES_REFRESH_MS = 30_000;

export function projectWorktreesQuery(api: ApiClient, projectId: string) {
  return queryOptions({
    queryKey: projectWorktreesKey(projectId),
    queryFn: ({ signal }) => api.listProjectWorktrees(projectId, { signal }),
    refetchInterval: WORKTREES_REFRESH_MS,
  });
}

export function deviceWorktreesQuery(api: ApiClient, machineId: string) {
  return queryOptions({
    queryKey: deviceWorktreesKey(machineId),
    queryFn: ({ signal }) => api.listDeviceWorktrees(machineId, { signal }),
    refetchInterval: WORKTREES_REFRESH_MS,
  });
}

export function useProjectWorktrees(projectId: string) {
  const { api } = useServices();
  return useQuery(projectWorktreesQuery(api, projectId));
}

export function useDeviceWorktrees(machineId: string) {
  const { api } = useServices();
  return useQuery(deviceWorktreesQuery(api, machineId));
}

export function useWorktreeInputs(projectId: string) {
  const { api } = useServices();
  return useQuery({
    queryKey: worktreeInputsKey(projectId),
    queryFn: ({ signal }) => api.getWorktreeInputs(projectId, { signal }),
  });
}

export function useUpdateWorktreeInputs(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return useMutation({
    mutationFn: (paths: readonly string[]) => api.updateWorktreeInputs(projectId, { paths }),
    onSuccess: (data) => {
      client.setQueryData(worktreeInputsKey(projectId), data);
    },
    onError: toast(t('worktrees.inputsSetting.failed')),
  });
}

/** One wipe call: a tree, every tree on a device, or every tree of a project (the canonical repo never). */
export type WipeTarget =
  | { readonly scope: 'tree'; readonly projectId: string; readonly treeId: string }
  | { readonly scope: 'device'; readonly machineId: string }
  | { readonly scope: 'project'; readonly projectId: string };

export interface WipeCall {
  readonly target: WipeTarget;
  /** For trees holding work: the person's choice; absent, such a tree answers `needs_choice`. */
  readonly mode?: WipeMode;
}

function callWipe(api: ApiClient, { target, mode }: WipeCall): Promise<WipeWorkingTreesAnswer> {
  const body = mode === undefined ? {} : { mode };
  switch (target.scope) {
    case 'tree':
      return api.wipeWorktree(target.projectId, target.treeId, body);
    case 'device':
      return api.wipeDeviceWorktrees(target.machineId, body);
    case 'project':
      return api.wipeProjectWorktrees(target.projectId, body);
  }
}

export function useWipeWorktrees() {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  return useMutation({
    mutationFn: (call: WipeCall) => callWipe(api, call),
    onSettled: () => client.invalidateQueries({ queryKey: WORKTREES_QUERY_KEY }),
    onError: toast(t('worktrees.wipe.failed')),
  });
}
