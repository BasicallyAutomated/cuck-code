/**
 * The Done panel (A2b.3, A2b.4): fetches the project's definition of done and saves a person's changes (which
 * checks are required, mutation testing on or off) as a new version; accepts or drops `/init`'s draft. A save from
 * a version someone has since replaced is refused by the server, and the panel says so and reloads.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { CodeDoneView } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { DoneContent, type DoneEdit } from './DoneContent.tsx';

const doneKey = (projectId: string) => [...CODE_QUERY_KEY, 'done', projectId] as const;

export function DoneView() {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const { project } = useWorkspace();
  const query = useQuery({
    queryKey: doneKey(project.id),
    queryFn: ({ signal }) => api.getCodeDoneDefinition(project.id, { signal }),
  });
  const settle = {
    onSuccess: (view: CodeDoneView) => {
      client.setQueryData(doneKey(project.id), view);
      toast.show({ title: t('code.done.saved'), tone: 'success' });
    },
    onError: (error: unknown) => {
      const body = toApiErrorBody(error);
      toast.show({ title: t('code.done.saveFailed'), description: t(`errors.code.${body.code}`), tone: 'danger' });
      void client.invalidateQueries({ queryKey: doneKey(project.id) });
    },
  };
  const save = useMutation({
    mutationFn: ({ definition, edit }: { definition: NonNullable<CodeDoneView['definition']>; edit: DoneEdit }) =>
      api.updateCodeDoneDefinition(project.id, {
        checks: definition.checks,
        required: edit.required,
        mutation: { ...definition.mutation, enabled: edit.mutationEnabled },
        baseVersion: definition.version,
      }),
    ...settle,
  });
  const accept = useMutation({ mutationFn: () => api.acceptCodeDoneProposal(project.id), ...settle });
  const drop = useMutation({ mutationFn: () => api.dropCodeDoneProposal(project.id), ...settle });
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <DoneContent
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      saving={save.isPending}
      onSave={(definition, edit) => {
        save.mutate({ definition, edit });
      }}
      onAccept={() => {
        accept.mutate();
      }}
      onDrop={() => {
        drop.mutate();
      }}
    />
  );
}
