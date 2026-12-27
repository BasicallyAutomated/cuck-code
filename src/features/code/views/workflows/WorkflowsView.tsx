/**
 * The project's workflows (A4g.1–A4g.3): every script saved here (by an agent or a person), its versions, its last
 * run step by step (cached or run, at which tier, which loops stopped where), and the organisation's and server's
 * libraries. Picking one opens ./WorkflowDetail.tsx. A lazy chunk: it loads when its tab is first opened. Below: finding
 * and forking workflows (./LibraryFinder.tsx), the placement policies and the project's harnesses (A4g.11, A4g.12,
 * A4g.4).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeWorkflowList } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Button, ListRow, RowList, ScrollArea, SettingsSection, Stack, StateView, Text } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { LIBRARY_KEY, RUN_TONE, workflowsKey } from './keys.ts';
import { HarnessesSection } from '../harnesses/HarnessesSection.tsx';
import { LibraryFinder } from './LibraryFinder.tsx';
import { PlacementSection } from './PlacementSection.tsx';
import { WorkflowDetail } from './WorkflowDetail.tsx';

function Library() {
  const t = useCopy();
  const { api } = useServices();
  const library = useQuery({ queryKey: LIBRARY_KEY, queryFn: ({ signal }) => api.getCodeWorkflowLibrary({ signal }) });
  const { refetch } = library;
  return (
    <SettingsSection id="code-workflows-library" title={t('code.workflows.libraryTitle')}>
      <StateView
        state={toAsyncState({ status: library.status, data: library.data, error: library.error }, () => {
          void refetch();
        })}
        label={t('code.workflows.libraryTitle')}
        isEmpty={(data) => data.entries.length === 0}
        empty={{
          icon: 'archive',
          title: t('code.workflows.libraryEmpty'),
          description: t('code.workflows.libraryHelp'),
        }}
        errorTitle={t('code.workflows.libraryError')}
      >
        {(data) => (
          <RowList label={t('code.workflows.libraryTitle')}>
            {data.entries.map((entry) => (
              <ListRow
                key={entry.id}
                title={entry.name}
                titleMono
                description={entry.description}
                badges={<Badge tone="neutral">{t(`code.workflows.scope.${entry.scope}`)}</Badge>}
                meta={[
                  { id: 'version', label: t('code.workflows.version', { version: entry.version }) },
                  { id: 'at', label: t('code.workflows.promotedAt'), time: entry.promotedAt },
                ]}
              />
            ))}
          </RowList>
        )}
      </StateView>
    </SettingsSection>
  );
}

function WorkflowList({ data, onOpen }: { readonly data: CodeWorkflowList; readonly onOpen: (id: string) => void }) {
  const t = useCopy();
  return (
    <RowList label={t('code.workflows.listLabel')}>
      {data.workflows.map((workflow) => (
        <ListRow
          key={workflow.id}
          title={workflow.name}
          titleMono
          description={workflow.description}
          badges={
            workflow.lastRun === null ? undefined : (
              <Badge tone={RUN_TONE[workflow.lastRun.status]}>
                {t(`code.workflows.status.${workflow.lastRun.status}`)}
              </Badge>
            )
          }
          meta={[
            { id: 'version', label: t('code.workflows.version', { version: workflow.latestVersion }) },
            { id: 'updated', label: t('code.workflows.updated'), time: workflow.updatedAt },
          ]}
          trailing={
            <Button
              variant="secondary"
              onClick={() => {
                onOpen(workflow.id);
              }}
            >
              {t('code.workflows.open')}
            </Button>
          }
        />
      ))}
    </RowList>
  );
}

export function WorkflowsView() {
  const t = useCopy();
  const { api } = useServices();
  const { project } = useWorkspace();
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({
    queryKey: workflowsKey(project.id),
    queryFn: ({ signal }) => api.listCodeWorkflows(project.id, { signal }),
  });
  const { refetch } = list;
  const selected = open === null ? undefined : list.data?.workflows.find((workflow) => workflow.id === open);
  return (
    <ScrollArea label={t('code.workflows.label')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('code.workflows.intro')}</Text>
        {selected === undefined ? (
          <StateView
            state={toAsyncState({ status: list.status, data: list.data, error: list.error }, () => {
              void refetch();
            })}
            label={t('code.workflows.listLabel')}
            isEmpty={(data) => data.workflows.length === 0}
            empty={{
              icon: 'routeTasks',
              title: t('code.workflows.empty.title'),
              description: t('code.workflows.empty.description'),
            }}
            errorTitle={t('code.workflows.errorTitle')}
          >
            {(data) => <WorkflowList data={data} onOpen={setOpen} />}
          </StateView>
        ) : (
          <WorkflowDetail
            workflow={selected}
            canWork={list.data?.canWork ?? false}
            onBack={() => {
              setOpen(null);
            }}
          />
        )}
        <Library />
        <LibraryFinder canWork={list.data?.canWork ?? false} />
        <PlacementSection projectId={project.id} />
        <HarnessesSection projectId={project.id} />
      </Stack>
    </ScrollArea>
  );
}
