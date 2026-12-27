/**
 * The Documents panel (A2b.2): fetches the project's documents, loads one's full text to edit, and saves a person's
 * edit as a new version. A save from a version a session or a person has since replaced is refused by the server;
 * the panel says so and reloads, so nobody overwrites the handoff a session just wrote.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { ProjectDocumentKind } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { useWorkspace } from '../../state/workspace.ts';
import { DocumentsContent } from './DocumentsContent.tsx';

const docsKey = (projectId: string) => [...CODE_QUERY_KEY, 'project-documents', projectId] as const;

export function DocumentsView() {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const { project } = useWorkspace();
  const query = useQuery({
    queryKey: docsKey(project.id),
    queryFn: ({ signal }) => api.listCodeProjectDocuments(project.id, { signal }),
  });
  const save = useMutation({
    mutationFn: (input: { kind: ProjectDocumentKind; body: string; baseVersion: number | null }) =>
      api.updateCodeProjectDocument(project.id, input.kind, { body: input.body, baseVersion: input.baseVersion }),
    onSuccess: () => {
      toast.show({ title: t('code.projectDocs.saved'), tone: 'success' });
    },
    onError: (error) => {
      toast.show({
        title: t('code.projectDocs.saveFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: docsKey(project.id) });
    },
  });
  const loadBody = useCallback(
    async (kind: ProjectDocumentKind) => (await api.getCodeProjectDocument(project.id, kind)).current?.body ?? '',
    [api, project.id],
  );
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <DocumentsContent
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      loadBody={loadBody}
      saving={save.isPending ? save.variables.kind : null}
      onSave={(kind, body, baseVersion) => {
        save.mutate({ kind, body, baseVersion });
      }}
    />
  );
}
