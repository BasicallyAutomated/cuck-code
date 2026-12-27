/**
 * The online repositories panel's server state: one query over GET …/online-repos for the open project, and what a
 * person does with one as mutations. Each answers the repository as it is now, which replaces its entry at once; a
 * merge also makes the project's files and changes read again. A failure shows the standard toast.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateOnlineRepoRequest, OnlineRepo, OnlineReposData } from '../../../../api/contract/index.ts';
import { useMutationErrorToast } from '../../../../app/mutation-toast.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const onlineReposKey = (projectId: string) => [...CODE_QUERY_KEY, 'online-repos', projectId] as const;

export function useOnlineRepos(projectId: string) {
  const { api } = useServices();
  return useQuery({
    queryKey: onlineReposKey(projectId),
    queryFn: ({ signal }) => api.listOnlineRepos(projectId, { signal }),
    // The counts follow the project's own commits: read again whenever the panel is shown.
    refetchOnMount: 'always',
  });
}

export function useOnlineRepoActions(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const t = useCopy();
  const toast = useMutationErrorToast();
  const refresh = () => client.invalidateQueries({ queryKey: onlineReposKey(projectId) });
  const keep = (repo: OnlineRepo) => {
    client.setQueryData<OnlineReposData>(onlineReposKey(projectId), (data) =>
      data === undefined ? data : { ...data, repos: data.repos.map((entry) => (entry.id === repo.id ? repo : entry)) },
    );
  };
  const check = useMutation({
    mutationFn: (repoId: string) => api.checkOnlineRepo(projectId, repoId),
    onSuccess: keep,
    onError: toast(t('onlineRepos.checkFailed')),
  });
  return {
    check,
    create: useMutation({
      mutationFn: (body: CreateOnlineRepoRequest) => api.createOnlineRepo(projectId, body),
      onSuccess: async (repo) => {
        await refresh();
        check.mutate(repo.id);
      },
      onError: toast(t('onlineRepos.add.failed')),
    }),
    merge: useMutation({
      mutationFn: (repoId: string) => api.mergeOnlineRepo(projectId, repoId),
      onSuccess: (result) => {
        keep(result.repo);
        // The project's commits moved, so its files, its changes and the other repositories' counts did too.
        if (result.outcome === 'merged') void client.invalidateQueries({ queryKey: CODE_QUERY_KEY });
      },
      onError: toast(t('onlineRepos.merge.failed')),
    }),
    push: useMutation({
      mutationFn: (repoId: string) => api.pushOnlineRepo(projectId, repoId),
      onSuccess: keep,
      onError: toast(t('onlineRepos.push.failed')),
    }),
    remove: useMutation({
      mutationFn: (repoId: string) => api.removeOnlineRepo(projectId, repoId),
      onSuccess: refresh,
      onError: toast(t('onlineRepos.remove.failed')),
    }),
  };
}
