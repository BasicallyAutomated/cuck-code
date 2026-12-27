/**
 * The Schedules tab, connected (A5.5): reads the project's schedules, adds and deletes one, each change written into
 * the query's cache. Refreshes every 30 seconds while it is open, so a run the app fired shows without a reload.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useToast } from '@cuckcode/ui';
import type { CodeSchedule, CodeSchedules, CreateCodeScheduleRequest } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { SchedulesView } from './SchedulesView.tsx';

const schedulesKey = (projectId: string) => [...CODE_QUERY_KEY, 'schedules', projectId] as const;
const REFRESH_MS = 30_000;

export function SchedulesPanel() {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const { project } = useWorkspace();
  const key = schedulesKey(project.id);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.getCodeSchedules(project.id, { signal }),
    refetchInterval: REFRESH_MS,
  });
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const failed = (title: CopyText) => (error: unknown) => {
    toast.show({ title, description: t(`errors.code.${toApiErrorBody(error).code}`), tone: 'danger' });
  };
  const update = (change: (data: CodeSchedules) => CodeSchedules) => {
    client.setQueryData<CodeSchedules>(key, (data) => (data === undefined ? data : change(data)));
  };
  const add = useMutation({
    mutationFn: (body: CreateCodeScheduleRequest) => api.createCodeSchedule(project.id, body),
    onSuccess: (made) => {
      update((data) => ({ ...data, schedules: [...data.schedules, made] }));
      toast.show({ title: t('code.unattended.schedules.added'), tone: 'success' });
    },
    onError: failed(t('code.unattended.schedules.addFailed')),
  });
  const remove = useMutation({
    mutationFn: async (schedule: CodeSchedule) => {
      await api.deleteCodeSchedule(schedule.id);
      return schedule;
    },
    onSuccess: (gone) => {
      update((data) => ({ ...data, schedules: data.schedules.filter((schedule) => schedule.id !== gone.id) }));
      toast.show({ title: t('code.unattended.schedules.deleted'), tone: 'success' });
    },
    onError: failed(t('code.unattended.schedules.deleteFailed')),
  });
  return (
    <SchedulesView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      adding={add.isPending}
      busyId={remove.isPending ? remove.variables.id : null}
      onAdd={(body) => {
        add.mutate(body);
      }}
      onDelete={(schedule) => {
        remove.mutate(schedule);
      }}
    />
  );
}
