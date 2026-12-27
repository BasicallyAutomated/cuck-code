/**
 * The project's local inputs (devices D7): gitignored paths a new working tree needs (large data the repository does
 * not hold), one per line. A device links them from a folder it keeps itself (set there with `tree inputs set`); the
 * server never reads it, so this shows only the declared paths, and each tree says which of them its device lacked.
 * Editable by whoever may change the project; the list is saved whole.
 */
import { Button, Heading, Inline, Stack, StateView, Text, TextArea, useToast } from '@cuckcode/ui';
import { useCallback, useState } from 'react';
import { isWorktreeInputPath, MAX_WORKTREE_INPUTS, type WorktreeInputs } from '../../../../api/contract/index.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useUpdateWorktreeInputs, useWorktreeInputs } from '../../../../app/worktrees/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { parseInputLines } from './words.ts';

function Editor({ projectId, data }: { readonly projectId: string; readonly data: WorktreeInputs }) {
  const t = useCopy();
  const toast = useToast();
  const update = useUpdateWorktreeInputs(projectId);
  const [text, setText] = useState(data.paths.join('\n'));
  const paths = parseInputLines(text);
  const bad = paths.find((path) => !isWorktreeInputPath(path));
  const error =
    bad !== undefined
      ? t('worktrees.inputsSetting.invalid', { path: bad })
      : paths.length > MAX_WORKTREE_INPUTS
        ? t('worktrees.inputsSetting.invalid', { path: paths[MAX_WORKTREE_INPUTS] ?? '' })
        : undefined;
  if (!data.canChange) {
    return data.paths.length === 0 ? (
      <Text size="sm" tone="subtle">
        {t('worktrees.inputsSetting.none')}
      </Text>
    ) : (
      <Stack as="ul" gap="1">
        {data.paths.map((path) => (
          <Stack as="li" key={path} gap="1">
            <Text mono size="sm">
              {path}
            </Text>
          </Stack>
        ))}
      </Stack>
    );
  }
  const changed = paths.join('\n') !== data.paths.join('\n');
  return (
    <Stack gap="2">
      <TextArea
        label={t('worktrees.inputsSetting.label')}
        description={t('worktrees.inputsSetting.description')}
        value={text}
        onChange={setText}
        rows={4}
        mono
        {...(error === undefined ? {} : { error })}
      />
      <Inline gap="2">
        <Button
          size="sm"
          disabled={!changed || error !== undefined}
          loading={update.isPending}
          onClick={() => {
            update.mutate(paths, {
              onSuccess: (saved) => {
                setText(saved.paths.join('\n'));
                toast.show({ title: t('worktrees.inputsSetting.saved'), tone: 'success' });
              },
            });
          }}
        >
          {t('worktrees.inputsSetting.save')}
        </Button>
      </Inline>
    </Stack>
  );
}

export function InputsSetting({ projectId }: { readonly projectId: string }) {
  const t = useCopy();
  const query = useWorktreeInputs(projectId);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);
  return (
    <Stack as="section" gap="2" aria-labelledby="worktree-inputs-title">
      <Heading level={3} size="md" id="worktree-inputs-title">
        {t('worktrees.inputsSetting.title')}
      </Heading>
      <Text size="sm" tone="subtle">
        {t('worktrees.inputsSetting.intro')}
      </Text>
      <Text size="sm" tone="subtle" mono>
        {t('worktrees.inputsSetting.how', { projectId })}
      </Text>
      <StateView
        state={state}
        label={t('worktrees.inputsSetting.title')}
        errorTitle={t('worktrees.inputsSetting.errorTitle')}
      >
        {(data) => <Editor key={data.paths.join('\n')} projectId={projectId} data={data} />}
      </StateView>
    </Stack>
  );
}
