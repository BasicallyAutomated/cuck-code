/**
 * Searching the project index from the Knowledge panel (contract: searchKnowledgeIndex; the same search the agent's
 * `search_knowledge_bases` runs): words, optionally narrowed to systems (any or all of them) and a kind of file.
 * Every hit is a pointer — its path and lines, symbol and systems — and opens the file. What the search could not do
 * (a system name that matched nothing, no reranker, meaning search off, an index older than the checkout) is said
 * under the results, never hidden.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  KNOWLEDGE_SEARCH_KINDS,
  type KnowledgeIndexSearchRequest,
  type KnowledgeIndexSearchResult,
  type KnowledgeSearchKind,
} from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Inline, ListRow, RowList, Select, Stack, StateView, TagInput, Text, TextField } from '@cuckcode/ui';
import { hitTitle } from './knowledge-index-model.ts';

type KindChoice = KnowledgeSearchKind | 'all';

/** A hit's snippet in the list: its first lines, at most this many characters. */
const SNIPPET_CHARS = 280;

export function KnowledgeSearch({
  projectId,
  onOpen,
}: {
  readonly projectId: string;
  /** Opens a hit's file at its first line (the workspace's editor). */
  readonly onOpen?: (path: string, line: number | null) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const [query, setQuery] = useState('');
  const [systems, setSystems] = useState<readonly string[]>([]);
  const [match, setMatch] = useState<'any' | 'all'>('any');
  const [kind, setKind] = useState<KindChoice>('all');
  const [request, setRequest] = useState<KnowledgeIndexSearchRequest | null>(null);
  const search = useQuery({
    queryKey: ['knowledge-index-search', projectId, request],
    enabled: request !== null,
    queryFn: ({ signal }) =>
      request === null
        ? Promise.reject(new Error('no search'))
        : api.searchKnowledgeIndex(projectId, request, { signal }),
  });
  const submit = () => {
    const words = query.trim();
    if (words === '') return;
    setRequest({
      query: words.slice(0, 400),
      limit: 12,
      ...(systems.length === 0 ? {} : { systems, match }),
      ...(kind === 'all' ? {} : { kinds: [kind] }),
      scope: 'project',
    });
  };
  return (
    <Stack gap="3">
      <Text tone="muted">{t('code.knowledge.search.prompt')}</Text>
      <TextField
        type="search"
        label={t('code.knowledge.search.query')}
        placeholder={t('code.knowledge.search.placeholder')}
        value={query}
        onChange={setQuery}
      />
      <TagInput
        label={t('code.knowledge.search.systems')}
        description={t('code.knowledge.search.systemsHint')}
        value={systems}
        onChange={setSystems}
        max={8}
      />
      <Inline gap="3">
        <Select<'any' | 'all'>
          label={t('code.knowledge.search.match')}
          value={match}
          onChange={setMatch}
          options={[
            { value: 'any', label: t('code.knowledge.search.matchAny') },
            { value: 'all', label: t('code.knowledge.search.matchAll') },
          ]}
        />
        <Select<KindChoice>
          label={t('code.knowledge.search.kinds')}
          value={kind}
          onChange={setKind}
          options={[
            { value: 'all', label: t('code.knowledge.search.kindsAll') },
            ...KNOWLEDGE_SEARCH_KINDS.map((value) => ({ value, label: t(`code.knowledge.search.kind.${value}`) })),
          ]}
        />
      </Inline>
      <Inline gap="2">
        <Button variant="primary" disabled={query.trim() === '' || search.isFetching} onClick={submit}>
          {t('code.knowledge.search.run')}
        </Button>
      </Inline>
      {request === null ? null : (
        <StateView
          state={toAsyncState({ status: search.status, data: search.data, error: search.error }, () => {
            void search.refetch();
          })}
          label={t('code.knowledge.search.resultsLabel')}
          isEmpty={(result: KnowledgeIndexSearchResult) => result.hits.length === 0}
          empty={{
            icon: 'search',
            title: t('code.knowledge.search.empty.title'),
            description: t('code.knowledge.search.empty.description'),
          }}
          errorTitle={t('code.knowledge.search.errorTitle')}
        >
          {(result) => <Results result={result} onOpen={onOpen} />}
        </StateView>
      )}
      {search.data === undefined ? null : <ReportNotes result={search.data} />}
    </Stack>
  );
}

function Results({
  result,
  onOpen,
}: {
  readonly result: KnowledgeIndexSearchResult;
  readonly onOpen: ((path: string, line: number | null) => void) | undefined;
}) {
  const t = useCopy();
  return (
    <RowList label={t('code.knowledge.search.resultsLabel')}>
      {result.hits.map((hit) => (
        <ListRow
          key={hit.chunkId}
          title={hitTitle(hit)}
          titleMono
          description={hit.snippet.length > SNIPPET_CHARS ? `${hit.snippet.slice(0, SNIPPET_CHARS)}…` : hit.snippet}
          meta={[
            ...(hit.symbol === null ? [] : [{ id: 'symbol', label: `${hit.symbol.kind} ${hit.symbol.qualifiedName}` }]),
            ...hit.systems.map((system) => ({
              id: `sys-${system.key}`,
              label: system.role === 'home' ? system.key : `~${system.key}`,
            })),
            ...(hit.why.length === 0
              ? []
              : [{ id: 'why', label: t('code.knowledge.search.foundBy', { why: hit.why.join(', ') }) }]),
          ]}
          trailing={
            hit.path === null || onOpen === undefined ? undefined : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (hit.path !== null) onOpen(hit.path, hit.startLine);
                }}
              >
                {t('code.knowledge.search.open')}
              </Button>
            )
          }
        />
      ))}
    </RowList>
  );
}

function ReportNotes({ result }: { readonly result: KnowledgeIndexSearchResult }) {
  const t = useCopy();
  const { report } = result;
  const notes = [
    report.scope?.note ?? null,
    report.reranked
      ? t('code.knowledge.search.reranked')
      : report.rerankNote === null
        ? null
        : t('code.knowledge.search.notReranked', { why: report.rerankNote }),
    report.vectors === 'on' || report.vectorsNote === null
      ? null
      : t('code.knowledge.search.vectorsOff', { why: report.vectorsNote }),
    report.index.stale ? t('code.knowledge.search.staleNote') : null,
  ].filter((note): note is string => note !== null);
  if (notes.length === 0) return null;
  return (
    <Stack gap="1">
      {notes.map((note) => (
        <Text key={note} tone="muted" size="sm">
          {note}
        </Text>
      ))}
    </Stack>
  );
}
