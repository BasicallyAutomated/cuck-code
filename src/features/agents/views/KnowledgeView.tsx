/**
 * Knowledge: knowledge bases as ItemCards (documents, how many are ready; a project's index counts the files it holds
 * and follows its pass); "New knowledge base" creates one; a card opens its documents (KnowledgeSheet,
 * `?knowledge=`) to upload more and follow their indexing. A chat uses a
 * knowledge base when the composer's tools turn it on (or its assistant has it); answers cite the documents.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback } from 'react';
import type { KnowledgeBaseInput, KnowledgeBaseList } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useUrlOverlay } from '../../../app/url-overlay.ts';
import { useCopy } from '../../../copy/index.ts';
import { Button, Grid, Inline, ItemCard, Stack, StateView, useAnnounce } from '@cuckcode/ui';
import { AGENTS_DETAIL_PARAMS } from '../params.ts';
import { AGENTS_KEYS, knowledgeBasesQuery } from '../queries.ts';
import { counted, indexStatus, readiness } from '../status.ts';
import { useAgentMutation } from '../use-agents.ts';
import { LazyFieldsDialog } from './lazy-fields-dialog.ts';
import { useCreateDialog, useOpenCreated } from '../use-create-dialog.ts';

// Sheets load when first opened: the list is what the view shows first.
const KnowledgeSheet = lazy(() =>
  import('./KnowledgeSheet.tsx').then((module) => ({ default: module.KnowledgeSheet })),
);

const CREATE_KEY = ['agents', 'knowledge', 'create'] as const;

/** The ids of the dialog's fields start with this. */
const FIELD_PREFIX = 'agents-knowledge';

export function KnowledgeView() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(knowledgeBasesQuery(api));
  const sheet = useUrlOverlay(AGENTS_DETAIL_PARAMS.knowledge);
  const announce = useAnnounce();
  const [creating, setCreating] = useCreateDialog();
  const openCreated = useOpenCreated(AGENTS_DETAIL_PARAMS.knowledge);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const create = useAgentMutation({
    mutationKey: CREATE_KEY,
    run: (client, body: KnowledgeBaseInput) => client.createKnowledgeBase(body),
    failureTitle: 'agents.common.createFailed',
    onSuccess: (base, _vars, client) => {
      void client.invalidateQueries({ queryKey: AGENTS_KEYS.knowledgeBases, exact: true });
      client.setQueryData(AGENTS_KEYS.knowledgeBase(base.id), base);
      announce(t('agents.common.saved', { name: base.name }));
      openCreated(base.id);
    },
  });

  return (
    <Stack gap="4">
      <Inline justify="end">
        <Button
          variant="primary"
          icon="plus"
          onClick={() => {
            setCreating(true);
          }}
        >
          {t('agents.knowledge.newBase')}
        </Button>
      </Inline>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.knowledge.regionLabel')}
        isEmpty={(data: KnowledgeBaseList) => data.knowledgeBases.length === 0}
        empty={{
          icon: 'knowledge',
          title: t('agents.knowledge.empty.title'),
          description: t('agents.knowledge.empty.description'),
        }}
        errorTitle={t('agents.knowledge.errorTitle')}
      >
        {(data) => (
          <Grid as="ul" minColumn="md" gap="4" aria-label={t('agents.knowledge.listLabel')}>
            {data.knowledgeBases.map((base) => {
              const status =
                (base.index === undefined ? undefined : indexStatus(base.index)) ??
                readiness(base.readyCount, base.documentCount);
              // A project's base: the files its index holds, and its uploads only when it has some.
              const counts =
                base.index === undefined
                  ? [
                      {
                        id: 'documents',
                        label: counted('agents.knowledge.documentCount', base.documentCount),
                        icon: 'document' as const,
                      },
                    ]
                  : [
                      {
                        id: 'files',
                        label: counted('agents.knowledge.indexedFiles', base.index.filesIndexed),
                        icon: 'document' as const,
                      },
                      ...(base.documentCount === 0
                        ? []
                        : [
                            {
                              id: 'documents',
                              label: counted('agents.knowledge.documentCount', base.documentCount),
                              icon: 'document' as const,
                            },
                          ]),
                    ];
              return (
                <ItemCard
                  key={base.id}
                  as="li"
                  icon="knowledge"
                  title={base.name}
                  description={base.description}
                  {...(status === undefined ? {} : { status })}
                  meta={[...counts, { id: 'updated', label: t('agents.common.updatedLabel'), time: base.updatedAt }]}
                  onOpen={() => {
                    sheet.open(base.id);
                  }}
                  openLabel={t('agents.common.details')}
                />
              );
            })}
          </Grid>
        )}
      </StateView>
      {creating ? (
        <Suspense fallback={null}>
          <LazyFieldsDialog<'name' | 'description'>
            idPrefix={FIELD_PREFIX}
            title={t('agents.knowledge.dialog.createTitle')}
            submitLabel={t('agents.knowledge.dialog.create')}
            fields={[
              { key: 'name', label: t('agents.common.nameLabel'), required: t('agents.common.nameRequired') },
              { key: 'description', label: t('agents.common.descriptionLabel') },
            ]}
            pending={create.isPending}
            onSubmit={(values) => {
              create.mutate({ name: values.name.trim(), description: values.description.trim() });
            }}
            onClose={() => {
              setCreating(false);
            }}
          />
        </Suspense>
      ) : null}
      {sheet.value === null ? null : (
        <Suspense fallback={null}>
          <KnowledgeSheet knowledgeBaseId={sheet.value} onClose={sheet.close} />
        </Suspense>
      )}
    </Stack>
  );
}
