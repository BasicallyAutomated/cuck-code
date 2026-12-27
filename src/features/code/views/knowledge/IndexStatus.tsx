/**
 * The project index's status (Knowledge › Index; contract: src/api/contract/knowledge-index.ts › getKnowledgeIndex):
 * how far it got and everything it left out, per rule (no silent cap), whether meaning search is on (and the spend
 * guard's OK when the first full embedding waits for one), its symbols and systems, the reranker, and Re-index.
 * While the index is queued or running the status is read again every few seconds.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { KnowledgeIndexStatus, KnowledgeSkipRule } from '../../../../api/contract/index.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Callout,
  DescriptionList,
  Disclosure,
  Inline,
  ProgressBar,
  Stack,
  StateView,
  Text,
  type Tone,
} from '@cuckcode/ui';

const TONE: Readonly<Record<KnowledgeIndexStatus['status'], Tone>> = {
  idle: 'success',
  queued: 'neutral',
  indexing: 'accent',
  failed: 'danger',
  off: 'neutral',
};

/** How often the status is read again while the index is queued or running. */
export const INDEX_POLL_MS = 4_000;

export function IndexStatus({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const key = ['knowledge-index', projectId] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.getKnowledgeIndex(projectId, { signal }),
    refetchInterval: (state) =>
      state.state.data?.status === 'queued' || state.state.data?.status === 'indexing' ? INDEX_POLL_MS : false,
  });
  const reindex = useMutation({
    mutationFn: (mode: 'changed' | 'full') => api.reindexKnowledge(projectId, { mode }),
    onSuccess: (status) => {
      client.setQueryData(key, status);
    },
  });
  const approve = useMutation({
    mutationFn: (estimateUsd: number) => api.approveKnowledgeEmbedding(projectId, { estimateUsd }),
    onSuccess: (status) => {
      client.setQueryData(key, status);
    },
  });
  const failure = reindex.error ?? approve.error;
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
        void query.refetch();
      })}
      label={t('code.knowledge.index.label')}
      isEmpty={(status: KnowledgeIndexStatus) => status.files.total === 0 && status.status !== 'off'}
      empty={{
        icon: 'search',
        title: t('code.knowledge.index.empty.title'),
        description: t('code.knowledge.index.empty.description'),
      }}
      errorTitle={t('code.knowledge.index.errorTitle')}
    >
      {(status) => {
        const skipped = (Object.entries(status.skipped) as [KnowledgeSkipRule, number | undefined][]).filter(
          (entry): entry is [KnowledgeSkipRule, number] => entry[1] !== undefined && entry[1] > 0,
        );
        const cost = status.vectors.estimateUsd === null ? '' : `$${status.vectors.estimateUsd.toFixed(2)}`;
        return (
          <Stack gap="4">
            <Inline gap="2">
              <Badge tone={TONE[status.status]}>{t(`code.knowledge.index.status.${status.status}`)}</Badge>
              {status.headCommit === null ? null : (
                <Text tone="muted" size="sm">
                  {t('code.knowledge.index.built', { commit: status.headCommit.slice(0, 10) })}
                </Text>
              )}
            </Inline>
            {status.status === 'off' && status.offReason !== null ? (
              <Callout tone="neutral">
                <Text>{t('code.knowledge.index.off', { reason: status.offReason })}</Text>
              </Callout>
            ) : null}
            {status.stale ? <Text tone="muted">{t('code.knowledge.index.stale')}</Text> : null}
            {status.lastError === null ? null : (
              <Callout tone="danger">
                <Text>{t('code.knowledge.index.lastError', { error: status.lastError })}</Text>
              </Callout>
            )}
            {status.vectors.state === 'waiting-approval' ? (
              <Callout tone="warning" title={t('code.knowledge.index.approveTitle')}>
                <Stack gap="2">
                  <Text>{t('code.knowledge.index.approveDescription', { cost })}</Text>
                  <Inline gap="2">
                    <Button
                      variant="primary"
                      disabled={approve.isPending || status.vectors.estimateUsd === null}
                      onClick={() => {
                        if (status.vectors.estimateUsd !== null) approve.mutate(status.vectors.estimateUsd);
                      }}
                    >
                      {t('code.knowledge.index.approve', { cost })}
                    </Button>
                  </Inline>
                </Stack>
              </Callout>
            ) : null}
            <ProgressBar
              label={t('code.knowledge.index.embedded')}
              value={status.chunks.embeddable === 0 ? 0 : status.chunks.embedded}
              max={Math.max(1, status.chunks.embeddable)}
              valueText={t('code.knowledge.index.embeddedValue', {
                embedded: status.chunks.embedded,
                embeddable: status.chunks.embeddable,
              })}
            />
            <DescriptionList
              layout="properties"
              label={t('code.knowledge.index.label')}
              items={[
                {
                  id: 'files',
                  term: t('code.knowledge.index.files'),
                  details: t('code.knowledge.index.filesValue', {
                    indexed: status.files.indexed,
                    total: status.files.total,
                    pending: status.files.pending,
                    lexicalOnly: status.files.lexicalOnly,
                    skipped: status.files.skipped,
                  }),
                },
                { id: 'passages', term: t('code.knowledge.index.passages'), details: String(status.chunks.total) },
                {
                  id: 'vectors',
                  term: t(`code.knowledge.index.vectors.${status.vectors.state}`),
                  details: [
                    status.vectors.model === null
                      ? null
                      : t('code.knowledge.index.vectorModel', { model: status.vectors.model }),
                    status.vectors.note,
                  ]
                    .filter((part) => part !== null)
                    .join(' · '),
                },
                {
                  id: 'symbols',
                  term: t('code.knowledge.index.symbols'),
                  details: t('code.knowledge.index.symbolsValue', {
                    total: status.symbols.total,
                    fallback: status.symbols.fallback,
                    edges: status.symbols.edges,
                  }),
                },
                {
                  id: 'systems',
                  term: t('code.knowledge.index.systems'),
                  details: t('code.knowledge.index.systemsValue', {
                    confirmed: status.systems.confirmed,
                    suggested: status.systems.suggested,
                    untagged: status.systems.untaggedFiles,
                  }),
                },
                {
                  id: 'reranker',
                  term: t('code.knowledge.index.reranker'),
                  details: [status.reranker.id ?? t('code.knowledge.index.rerankerNone'), status.reranker.note]
                    .filter((part) => part !== null)
                    .join(' · '),
                },
              ]}
            />
            {skipped.length === 0 ? null : (
              <Stack gap="1">
                <Text weight="semibold">{t('code.knowledge.index.skippedTitle')}</Text>
                {skipped.map(([rule, count]) => (
                  <Text key={rule} size="sm">
                    {t('code.knowledge.index.skippedCount', {
                      rule: t(`code.knowledge.index.skippedRule.${rule}`),
                      count,
                    })}
                  </Text>
                ))}
              </Stack>
            )}
            {status.truncatedPaths.length === 0 ? null : (
              <Disclosure
                showLabel={t('code.knowledge.index.truncatedShow')}
                hideLabel={t('code.knowledge.index.truncatedHide')}
              >
                <Stack gap="1">
                  {status.truncatedPaths.map((path) => (
                    <Text key={path} size="sm" mono>
                      {path}
                    </Text>
                  ))}
                </Stack>
              </Disclosure>
            )}
            {failure === null ? null : <Text tone="danger">{toApiErrorBody(failure).message}</Text>}
            {reindex.isSuccess ? <Text tone="muted">{t('code.knowledge.index.reindexQueued')}</Text> : null}
            <Inline gap="2">
              <Button
                variant="secondary"
                disabled={reindex.isPending}
                onClick={() => {
                  reindex.mutate('changed');
                }}
              >
                {t('code.knowledge.index.reindex')}
              </Button>
              <Button
                variant="ghost"
                disabled={reindex.isPending}
                onClick={() => {
                  reindex.mutate('full');
                }}
              >
                {t('code.knowledge.index.reindexFull')}
              </Button>
            </Inline>
          </Stack>
        );
      }}
    </StateView>
  );
}
