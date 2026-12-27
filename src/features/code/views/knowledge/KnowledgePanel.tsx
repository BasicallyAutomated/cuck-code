/**
 * The project's Knowledge tab (A2.26, A1b.12): what `/init` wrote (the data folder's `knowledge/`) read from the project's own
 * files, the project's shared memories (the one MemoryNotes screen, `mode="project"`), and on a server project its
 * rules (invariants, tripwires, stale modules: ./KnowledgeRules.tsx) and `/init` itself (./InitReview.tsx). Every state is drawn: an
 * empty tab says how to create the knowledge. On a server project with the project index on, Index (its status and a
 * search: ./IndexStatus.tsx, ./KnowledgeSearch.tsx) and Systems (./Systems.tsx) are tabs too, each its own chunk.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Spinner, Stack, StateView, Tabs, Text, type TabSpec } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { readKnowledge, type KnowledgeDoc } from './knowledge-files.ts';
import { InitReview } from './InitReview.tsx';
import { KnowledgeRules } from './KnowledgeRules.tsx';
import { knowledgeIndexTabs } from './index-tabs.ts';

type Tab = 'docs' | 'memories' | 'rules' | 'setup' | 'index' | 'systems';

// The shared notes list (src/app/memory) is its own chunk, as in the Agents Memory view: its tabs, history dialog,
// edit form and admin filters load when the Memories tab first opens, not with the Code tab.
const MemoryNotes = lazy(() =>
  import('../../../../app/memory/MemoryNotes.tsx').then((module) => ({ default: module.MemoryNotes })),
);

// The project index's tabs are their own chunks too: they load when first opened.
const IndexTab = lazy(() =>
  Promise.all([import('./IndexStatus.tsx'), import('./KnowledgeSearch.tsx')]).then(([status, search]) => ({
    default: function IndexTab({
      projectId,
      onOpen,
    }: {
      readonly projectId: string;
      readonly onOpen: (path: string, line: number | null) => void;
    }) {
      return (
        <Stack gap="6">
          <status.IndexStatus projectId={projectId} />
          <search.KnowledgeSearch projectId={projectId} onOpen={onOpen} />
        </Stack>
      );
    },
  })),
);
const SystemsTab = lazy(() => import('./Systems.tsx').then((module) => ({ default: module.Systems })));

function KnowledgeDocs() {
  const t = useCopy();
  const { backend, openFile } = useWorkspace();
  const query = useQuery({
    queryKey: ['code', backend.projectId, 'knowledge'],
    queryFn: ({ signal }) => readKnowledge((path) => backend.readFile(path, signal)),
  });
  const { refetch } = query;
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
        void refetch();
      })}
      label={t('code.knowledge.docsLabel')}
      isEmpty={(docs: readonly KnowledgeDoc[]) => docs.every((doc) => doc.content === null)}
      empty={{
        icon: 'document',
        title: t('code.knowledge.empty.title'),
        description: t('code.knowledge.empty.description'),
      }}
      errorTitle={t('code.knowledge.errorTitle')}
    >
      {(docs) => (
        <Stack gap="4">
          {docs.map((doc) => (
            <Stack key={doc.path} gap="1">
              <Button
                variant="ghost"
                icon="document"
                onClick={() => {
                  openFile(doc.path);
                }}
              >
                {t(`code.knowledge.files.${doc.kind}`)}
              </Button>
              {doc.content === null ? (
                <Text tone="muted">{t('code.knowledge.missing')}</Text>
              ) : (
                <Text preserveLines>{doc.content}</Text>
              )}
            </Stack>
          ))}
        </Stack>
      )}
    </StateView>
  );
}

export function KnowledgePanel() {
  const t = useCopy();
  const { project, backend, openFile } = useWorkspace();
  const [tab, setTab] = useState<Tab>('docs');
  // The rules and `/init` run on the hub (the project's sandbox): server projects only.
  // The project index runs on the hub too (its folder there): server projects only, each tab behind its switch.
  const shown = knowledgeIndexTabs();
  const indexTabs: readonly TabSpec<Tab>[] = [
    ...(shown.includes('index')
      ? [
          {
            value: 'index' as const,
            label: t('code.knowledge.tabs.index'),
            panel: (
              <Suspense fallback={<Spinner label={t('code.knowledge.tabs.index')} />}>
                <IndexTab
                  projectId={project.id}
                  onOpen={(path, line) => {
                    openFile(path, line === null ? undefined : { line });
                  }}
                />
              </Suspense>
            ),
          },
        ]
      : []),
    ...(shown.includes('systems')
      ? [
          {
            value: 'systems' as const,
            label: t('code.knowledge.tabs.systems'),
            panel: (
              <Suspense fallback={<Spinner label={t('code.knowledge.tabs.systems')} />}>
                <SystemsTab projectId={project.id} />
              </Suspense>
            ),
          },
        ]
      : []),
  ];
  const server: readonly TabSpec<Tab>[] =
    backend.kind === 'server'
      ? [
          { value: 'rules', label: t('code.knowledge.tabs.rules'), panel: <KnowledgeRules /> },
          { value: 'setup', label: t('code.knowledge.tabs.setup'), panel: <InitReview /> },
          ...indexTabs,
        ]
      : [];
  const tabs: readonly TabSpec<Tab>[] = [
    { value: 'docs', label: t('code.knowledge.tabs.docs'), panel: <KnowledgeDocs /> },
    {
      value: 'memories',
      label: t('code.knowledge.tabs.memories'),
      panel: (
        <Suspense fallback={<Spinner label={t('code.knowledge.tabs.memories')} />}>
          <MemoryNotes mode="project" projectId={project.id} />
        </Suspense>
      ),
    },
    ...server,
  ];
  return <Tabs<Tab> label={t('code.knowledge.title')} value={tab} tabs={tabs} onChange={setTab} />;
}
