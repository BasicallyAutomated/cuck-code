/**
 * The Scratch list (P.20) on the project picker: the projects sessions started with no project got, newest first, each
 * with Promote (a name; the folder moves to a real project's place, files and history kept). A session answering in
 * the project refuses it (`conflict`), which says so. Four states through StateView.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeProject } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, FormDialog, ListRow, RowList, Stack, StateView, Text, TextField, useToast } from '@cuckcode/ui';
import { CODE_PROJECTS_QUERY_KEY, scratchProjectsQuery } from '../../queries.ts';

export function ScratchSection() {
  const t = useCopy();
  const { api } = useServices();
  const [promoting, setPromoting] = useState<CodeProject | null>(null);
  const scratch = useQuery(scratchProjectsQuery(api));
  const state = toAsyncState(scratch, () => void scratch.refetch());
  return (
    <Stack gap="2">
      <Text tone="muted">{t('projectFolders.scratch.intro')}</Text>
      <StateView
        state={state}
        label={t('projectFolders.scratch.regionLabel')}
        errorTitle={t('projectFolders.scratch.errorTitle')}
        isEmpty={(list) => list.projects.length === 0}
        empty={{ title: t('projectFolders.scratch.empty') }}
      >
        {(list) => (
          <RowList label={t('projectFolders.scratch.title')}>
            {list.projects.map((project) => (
              <ListRow
                key={project.id}
                title={project.name}
                meta={[{ id: 'updated', label: t('code.projects.updated'), time: project.updatedAt }]}
                trailing={
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setPromoting(project);
                    }}
                  >
                    {t('projectFolders.scratch.promote', { name: project.name })}
                  </Button>
                }
              />
            ))}
          </RowList>
        )}
      </StateView>
      {promoting ? (
        <PromoteDialog
          project={promoting}
          onClose={() => {
            setPromoting(null);
          }}
        />
      ) : null}
    </Stack>
  );
}

function PromoteDialog({ project, onClose }: { readonly project: CodeProject; readonly onClose: () => void }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [empty, setEmpty] = useState(false);
  const promote = useMutation({
    mutationFn: () => api.promoteScratchProject(project.id, { name: name.trim() }),
    onSuccess: async () => {
      toast.show({ title: t('projectFolders.scratch.promoted'), tone: 'success' });
      await Promise.all([
        client.invalidateQueries({ queryKey: scratchProjectsQuery(api).queryKey }),
        client.invalidateQueries({ queryKey: CODE_PROJECTS_QUERY_KEY }),
      ]);
      onClose();
    },
    onError: (error) => {
      const code = toApiErrorBody(error).code;
      toast.show({
        title: t('projectFolders.scratch.failed'),
        description: code === 'conflict' ? t('projectFolders.scratch.refused') : t(`errors.code.${code}`),
        tone: 'danger',
      });
      onClose();
    },
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('projectFolders.scratch.dialog.title')}
      submitLabel={t('projectFolders.scratch.dialog.submit')}
      pending={promote.isPending}
      errors={
        empty ? [{ fieldId: 'scratch-promote-name', message: t('projectFolders.scratch.dialog.nameRequired') }] : []
      }
      onSubmit={() => {
        if (name.trim() === '') {
          setEmpty(true);
          return;
        }
        setEmpty(false);
        promote.mutate();
      }}
    >
      <TextField
        id="scratch-promote-name"
        label={t('projectFolders.scratch.dialog.name')}
        value={name}
        onChange={(value) => {
          setName(value);
          if (value.trim() !== '') setEmpty(false);
        }}
        required
        autoComplete="off"
      />
    </FormDialog>
  );
}
