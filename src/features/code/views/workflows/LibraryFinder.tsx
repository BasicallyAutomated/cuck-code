/**
 * Finding and forking workflows (A4g.11): words searched in the organisation's and the server's libraries and in this
 * project's own workflows (name, description, how it works); a library entry is forked into this project under a
 * new name, with a note saying why, and the fork remembers its parent.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeWorkflowLibraryEntry } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Inline,
  ListRow,
  RowList,
  SettingsSection,
  Stack,
  StateView,
  TextField,
  useToast,
} from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { librarySearchKey, workflowsKey } from './keys.ts';

function ForkForm({ entry, onDone }: { readonly entry: CodeWorkflowLibraryEntry; readonly onDone: () => void }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const { project } = useWorkspace();
  const client = useQueryClient();
  const [name, setName] = useState(`${entry.name}-fork`);
  const [note, setNote] = useState('');
  const fork = useMutation({
    mutationFn: () =>
      api.forkCodeWorkflow(project.id, { from: { kind: 'library', entryId: entry.id }, name: name.trim(), note }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: workflowsKey(project.id) });
      toast.show({ title: t('code.workflows.fork.done'), tone: 'success' });
      onDone();
    },
    onError: (error) => {
      toast.show({
        title: t('code.workflows.fork.failed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  return (
    <Stack gap="2">
      <TextField
        id={`code-workflow-fork-name-${entry.id}`}
        label={t('code.workflows.fork.name')}
        value={name}
        onChange={setName}
      />
      <TextField
        id={`code-workflow-fork-note-${entry.id}`}
        label={t('code.workflows.fork.note')}
        description={t('code.workflows.noteHelp')}
        value={note}
        onChange={setNote}
      />
      <Inline gap="2">
        <Button
          variant="primary"
          disabled={name.trim() === '' || note.trim() === ''}
          loading={fork.isPending}
          onClick={() => {
            fork.mutate();
          }}
        >
          {t('code.workflows.fork.submit')}
        </Button>
      </Inline>
    </Stack>
  );
}

export function LibraryFinder({ canWork }: { readonly canWork: boolean }) {
  const t = useCopy();
  const { api } = useServices();
  const { project } = useWorkspace();
  const [q, setQ] = useState('');
  const [forking, setForking] = useState<string | null>(null);
  const words = q.trim();
  const search = useQuery({
    queryKey: librarySearchKey(words, project.id),
    queryFn: ({ signal }) => api.searchCodeWorkflowLibrary({ q: words, projectId: project.id }, { signal }),
    enabled: words !== '',
  });
  const { refetch } = search;
  return (
    <SettingsSection id="code-workflows-find" title={t('code.workflows.search.label')}>
      <Stack gap="3">
        <TextField
          id="code-workflows-find-q"
          type="search"
          label={t('code.workflows.search.label')}
          value={q}
          onChange={setQ}
        />
        {words === '' ? null : (
          <StateView
            state={toAsyncState({ status: search.status, data: search.data, error: search.error }, () => {
              void refetch();
            })}
            label={t('code.workflows.search.results')}
            isEmpty={(data) => data.entries.length === 0 && data.workflows.length === 0}
            empty={{ icon: 'search', title: t('code.workflows.search.empty') }}
            errorTitle={t('code.workflows.search.error')}
          >
            {(data) => (
              <RowList label={t('code.workflows.search.results')}>
                {data.entries.map((entry) => (
                  <ListRow
                    key={entry.id}
                    title={entry.name}
                    titleMono
                    description={entry.how?.summary ?? entry.description}
                    badges={<Badge tone="neutral">{t(`code.workflows.scope.${entry.scope}`)}</Badge>}
                    meta={[{ id: 'version', label: t('code.workflows.version', { version: entry.version }) }]}
                    trailing={
                      canWork ? (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setForking(forking === entry.id ? null : entry.id);
                          }}
                        >
                          {t('code.workflows.fork.action')}
                        </Button>
                      ) : undefined
                    }
                  />
                ))}
                {data.workflows.map((workflow) => (
                  <ListRow
                    key={workflow.workflowId}
                    title={workflow.name}
                    titleMono
                    description={workflow.description}
                    meta={[
                      { id: 'here', label: t('code.workflows.search.here') },
                      { id: 'version', label: t('code.workflows.version', { version: workflow.latestVersion }) },
                    ]}
                  />
                ))}
              </RowList>
            )}
          </StateView>
        )}
        {forking === null
          ? null
          : (() => {
              const entry = search.data?.entries.find((item) => item.id === forking);
              return entry === undefined ? null : (
                <SettingsSection id="code-workflows-fork" title={t('code.workflows.fork.title')}>
                  <ForkForm
                    entry={entry}
                    onDone={() => {
                      setForking(null);
                    }}
                  />
                </SettingsSection>
              );
            })()}
      </Stack>
    </SettingsSection>
  );
}
