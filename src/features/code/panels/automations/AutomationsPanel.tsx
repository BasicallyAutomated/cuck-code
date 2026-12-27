/**
 * The Automations panel, connected (A2b.1, A2b.5, A2b.6): reads the project's automations, resumes a waiting run,
 * deletes a trigger and makes a new one (./CreateDialog.tsx), each change written into the query's cache. Refreshes
 * every 15 seconds while it is open, so a run that parks or a monitor that fires shows without a reload.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useToast } from '@cuckcode/ui';
import type { CodeAutomations, CodeTrigger, QueuedRun } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { AutomationsView } from './AutomationsView.tsx';
import { CreateDialog } from './CreateDialog.tsx';

const automationsKey = (projectId: string) => [...CODE_QUERY_KEY, 'automations', projectId] as const;
const REFRESH_MS = 15_000;

export function AutomationsPanel() {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const { project } = useWorkspace();
  const key = automationsKey(project.id);
  const [creating, setCreating] = useState(false);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.getCodeAutomations(project.id, { signal }),
    refetchInterval: REFRESH_MS,
  });
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const failed = (title: CopyText) => (error: unknown) => {
    toast.show({ title, description: t(`errors.code.${toApiErrorBody(error).code}`), tone: 'danger' });
  };
  const update = (change: (data: CodeAutomations) => CodeAutomations) => {
    client.setQueryData<CodeAutomations>(key, (data) => (data === undefined ? data : change(data)));
  };
  const resume = useMutation({
    mutationFn: (run: QueuedRun) =>
      api.resumeQueuedRun(run.id, run.parked?.kind === 'budget' ? { maxCostUsd: null } : {}),
    onSuccess: (resumed) => {
      update((data) => ({ ...data, runs: data.runs.map((run) => (run.id === resumed.id ? resumed : run)) }));
      toast.show({ title: t('code.automations.resumed'), tone: 'success' });
    },
    onError: failed(t('code.automations.resumeFailed')),
  });
  const remove = useMutation({
    mutationFn: async (trigger: CodeTrigger) => {
      await api.deleteCodeTrigger(trigger.id);
      return trigger;
    },
    onSuccess: (gone) => {
      update((data) => ({ ...data, triggers: data.triggers.filter((trigger) => trigger.id !== gone.id) }));
      toast.show({ title: t('code.automations.deleted'), tone: 'success' });
    },
    onError: failed(t('code.automations.deleteFailed')),
  });
  const busyId = resume.isPending ? resume.variables.id : remove.isPending ? remove.variables.id : null;
  return (
    <>
      <AutomationsView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        busyId={busyId}
        onCreate={() => {
          setCreating(true);
        }}
        onResume={(run) => {
          resume.mutate(run);
        }}
        onDelete={(trigger) => {
          remove.mutate(trigger);
        }}
      />
      <CreateDialog
        open={creating}
        projectId={project.id}
        onClose={() => {
          setCreating(false);
        }}
        onCreated={(trigger) => {
          update((data) => ({ ...data, triggers: [...data.triggers, trigger] }));
        }}
      />
    </>
  );
}
