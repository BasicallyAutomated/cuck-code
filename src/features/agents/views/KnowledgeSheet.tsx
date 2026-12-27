/**
 * A knowledge base's documents in a Sheet (`?knowledge=<id>`): each with its indexing status (followed live while
 * any is queued or indexing), uploads through FileDropzone (then `addKnowledgeDocument`), Remove per document and
 * Delete for the whole base (asks first). A base holding a project's index shows its files first (how many it holds,
 * how many a rule left out, the pass under way) with Re-index (`reindexKnowledge`, changed files only).
 */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { KnowledgeBaseDetails, KnowledgeBaseIndexSummary } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Button,
  FileDropzone,
  FileStatusList,
  formatBytes,
  Heading,
  Inline,
  MetaLine,
  Sheet,
  Stack,
  StateView,
  StatusLine,
  Text,
  useAnnounce,
  useConfirm,
} from '@cuckcode/ui';
import { AGENTS_KEYS, knowledgeBaseQuery } from '../queries.ts';
import { counted, documentStatus, errorText, indexStatus } from '../status.ts';
import { useAgentMutation } from '../use-agents.ts';
import { UPLOAD_MAX_BYTES, useUploadInto } from '../use-upload-into.ts';

const DELETE_KEY = ['agents', 'knowledge', 'delete'] as const;
const DOCUMENT_KEY = ['agents', 'knowledge', 'document'] as const;
const REINDEX_KEY = ['agents', 'knowledge', 'reindex'] as const;

const writeBase = (next: KnowledgeBaseDetails, client: QueryClient): void => {
  client.setQueryData(AGENTS_KEYS.knowledgeBase(next.id), next);
  void client.invalidateQueries({ queryKey: AGENTS_KEYS.knowledgeBases, exact: true });
};

export interface KnowledgeSheetProps {
  readonly knowledgeBaseId: string;
  readonly onClose: () => void;
}

export function KnowledgeSheet({ knowledgeBaseId, onClose }: KnowledgeSheetProps) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(knowledgeBaseQuery(api, knowledgeBaseId));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const base = query.data;

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={base === undefined ? t('agents.knowledge.sheet.regionLabel') : t('agents.data', { value: base.name })}
    >
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.knowledge.sheet.regionLabel')}
        errorTitle={t('agents.knowledge.sheet.errorTitle')}
      >
        {(data) => <KnowledgePanel base={data} onClose={onClose} />}
      </StateView>
    </Sheet>
  );
}

function KnowledgePanel({ base, onClose }: { readonly base: KnowledgeBaseDetails; readonly onClose: () => void }) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const announce = useAnnounce();
  const confirm = useConfirm();
  const remove = useAgentMutation({
    mutationKey: DELETE_KEY,
    run: (server) => server.deleteKnowledgeBase(base.id),
    failureTitle: 'agents.common.deleteFailed',
    onSuccess: (_result, _vars, queryClient) => {
      queryClient.removeQueries({ queryKey: AGENTS_KEYS.knowledgeBase(base.id) });
      void queryClient.invalidateQueries({ queryKey: AGENTS_KEYS.knowledgeBases, exact: true });
      announce(t('agents.common.deleted', { name: base.name }));
      onClose();
    },
  });
  const removeDocument = useAgentMutation({
    mutationKey: DOCUMENT_KEY,
    run: (server, documentId: string) => server.removeKnowledgeDocument(base.id, documentId),
    onSuccess: (next, _vars, queryClient) => {
      writeBase(next, queryClient);
    },
  });
  const uploads = useUploadInto(
    (attachmentId) => api.addKnowledgeDocument(base.id, { attachmentId }),
    (next) => {
      writeBase(next, client);
    },
  );

  return (
    <Stack gap="6">
      {base.description === '' ? null : <Text tone="muted">{base.description}</Text>}
      {CAPABILITIES.knowledge.codeIndex && base.index !== undefined && base.codeIndex !== undefined ? (
        <ProjectFiles baseId={base.id} projectId={base.codeIndex.projectId} index={base.index} />
      ) : null}
      <Stack gap="2">
        <Heading level={3} size="sm">
          {t('agents.knowledge.sheet.documents')}
        </Heading>
        <FileStatusList
          label={t('agents.knowledge.sheet.documents')}
          empty={t('agents.knowledge.sheet.documentsEmpty')}
          items={[
            ...base.documents.map((document) => ({
              id: document.id,
              name: document.name,
              mimeType: document.mimeType,
              sizeBytes: document.sizeBytes,
              status: documentStatus(document),
              ...(document.error !== null
                ? { detail: errorText(document.error) }
                : document.chunkCount === null
                  ? {}
                  : { detail: counted('agents.knowledge.chunks', document.chunkCount) }),
              actions: [
                {
                  id: 'remove',
                  label: t('agents.common.remove'),
                  icon: 'trash' as const,
                  danger: true,
                  onSelect: () => {
                    removeDocument.mutate(document.id);
                  },
                },
              ],
            })),
            ...uploads.items,
          ]}
        />
        <FileDropzone
          label={t('agents.common.uploadLabel')}
          description={t('agents.common.uploadDescription', { max: formatBytes(UPLOAD_MAX_BYTES) })}
          maxSize={UPLOAD_MAX_BYTES}
          onFiles={uploads.add}
        />
      </Stack>
      <Inline justify="end">
        <Button
          variant="danger"
          icon="trash"
          loading={remove.isPending}
          onClick={() => {
            void confirm({
              title: t('agents.knowledge.deleteConfirm.title', { name: base.name }),
              description: t('agents.knowledge.deleteConfirm.description'),
              confirmLabel: t('agents.common.delete'),
              tone: 'danger',
            }).then((yes) => {
              if (yes) remove.mutate(undefined);
            });
          }}
        >
          {t('agents.common.delete')}
        </Button>
      </Inline>
    </Stack>
  );
}

/** A project index's files: what it holds, what a rule left out, the pass under way, and Re-index. */
function ProjectFiles({
  baseId,
  projectId,
  index,
}: {
  readonly baseId: string;
  readonly projectId: string;
  readonly index: KnowledgeBaseIndexSummary;
}) {
  const t = useCopy();
  const announce = useAnnounce();
  const reindex = useAgentMutation({
    mutationKey: REINDEX_KEY,
    run: (server) => server.reindexKnowledge(projectId, { mode: 'changed' }),
    onSuccess: (_status, _vars, queryClient) => {
      void queryClient.invalidateQueries({ queryKey: AGENTS_KEYS.knowledgeBase(baseId), exact: true });
      void queryClient.invalidateQueries({ queryKey: AGENTS_KEYS.knowledgeBases, exact: true });
      announce(t('agents.knowledge.index.reindexQueued'));
    },
  });
  const status = indexStatus(index);
  return (
    <Stack gap="2">
      <Heading level={3} size="sm">
        {t('agents.knowledge.index.heading')}
      </Heading>
      <Text tone="muted">{t('agents.knowledge.index.description')}</Text>
      <MetaLine
        size="sm"
        items={[
          { id: 'files', label: counted('agents.knowledge.indexedFiles', index.filesIndexed), icon: 'document' },
          ...(index.filesSkipped === 0
            ? []
            : [{ id: 'skipped', label: counted('agents.knowledge.skippedFiles', index.filesSkipped) }]),
        ]}
      />
      {status === undefined ? null : <StatusLine status={status} />}
      <Inline>
        <Button
          variant="secondary"
          icon="regenerate"
          loading={reindex.isPending}
          onClick={() => {
            reindex.mutate(undefined);
          }}
        >
          {t('agents.knowledge.index.reindex')}
        </Button>
      </Inline>
    </Stack>
  );
}
