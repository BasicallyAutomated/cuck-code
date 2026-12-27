/**
 * The Dependencies tab, connected (A5.12): reads the project's watch, switches it and its schedule, and checks now,
 * each answer written into the query's cache. Refreshes every minute while open, so a scheduled run's offer shows.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useToast } from '@cuckcode/ui';
import type { CodeDependencyWatch, SetCodeDependencyWatchRequest } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { DependencyWatchView } from './DependencyWatchView.tsx';

const watchKey = (projectId: string) => [...CODE_QUERY_KEY, 'dependency-watch', projectId] as const;
const REFRESH_MS = 60_000;

export function DependencyWatchPanel() {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const { project } = useWorkspace();
  const key = watchKey(project.id);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.getCodeDependencyWatch(project.id, { signal }),
    refetchInterval: REFRESH_MS,
  });
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const failed = (title: CopyText) => (error: unknown) => {
    toast.show({ title, description: t(`errors.code.${toApiErrorBody(error).code}`), tone: 'danger' });
  };
  const keep = (next: CodeDependencyWatch) => {
    client.setQueryData<CodeDependencyWatch>(key, next);
  };
  const set = useMutation({
    mutationFn: (body: SetCodeDependencyWatchRequest) => api.setCodeDependencyWatch(project.id, body),
    onSuccess: (next) => {
      keep(next);
      toast.show({ title: t('code.unattended.deps.saved'), tone: 'success' });
    },
    onError: failed(t('code.unattended.deps.saveFailed')),
  });
  const check = useMutation({
    mutationFn: () => api.runCodeDependencyWatch(project.id),
    onSuccess: (next) => {
      keep(next);
      toast.show({ title: t('code.unattended.deps.checked'), tone: 'success' });
    },
    onError: failed(t('code.unattended.deps.checkFailed')),
  });
  return (
    <DependencyWatchView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      saving={set.isPending}
      checking={check.isPending}
      onSet={(body) => {
        set.mutate(body);
      }}
      onCheck={() => {
        check.mutate();
      }}
    />
  );
}
