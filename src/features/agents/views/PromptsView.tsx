/**
 * Prompts: the prompt library — saved prompts as ItemCards (the text's start, "Shared"), searched in place;
 * "New prompt" and Edit (PromptDialog), Copy link for a shared one (the platform clipboard), Delete (asks first).
 * The composer inserts them with "/" (`chat.promptInsert`).
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import type { PromptList, SavedPrompt } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Button,
  EmptyState,
  Grid,
  ItemCard,
  Stack,
  StateView,
  TextField,
  useAnnounce,
  useConfirm,
  type ActionSpec,
} from '@cuckcode/ui';
import { AGENTS_KEYS, promptsQuery } from '../queries.ts';
import { removeFrom, useAgentMutation } from '../use-agents.ts';
import { useCreateDialog } from '../use-create-dialog.ts';
import styles from '../agents.module.css';

// Dialogs and sheets load when first opened: the list is what the view shows first.
const PromptDialog = lazy(() => import('./PromptDialog.tsx').then((module) => ({ default: module.PromptDialog })));

const DELETE_KEY = ['agents', 'prompts', 'delete'] as const;
/** How much of a prompt's text a card shows. */
const EXCERPT = 160;

const excerpt = (text: string): string => (text.length > EXCERPT ? `${text.slice(0, EXCERPT).trimEnd()}…` : text);

export function PromptsView() {
  const t = useCopy();
  const { api, platform } = useServices();
  const query = useQuery(promptsQuery(api));
  const announce = useAnnounce();
  const confirm = useConfirm();
  const [creating, setCreating] = useCreateDialog();
  const [editing, setEditing] = useState<SavedPrompt | null>(null);
  const [search, setSearch] = useState('');
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const remove = useAgentMutation({
    mutationKey: DELETE_KEY,
    run: (client, prompt: SavedPrompt) => client.deletePrompt(prompt.id),
    failureTitle: 'agents.common.deleteFailed',
    onSuccess: (result, prompt, client) => {
      removeFrom(client, AGENTS_KEYS.prompts, 'prompts', result.id);
      announce(t('agents.common.deleted', { name: prompt.title }));
    },
  });

  const copyLink = (url: string): void => {
    void platform.copyText(url).then(
      () => {
        announce(t('agents.prompts.linkCopied'));
      },
      () => {
        announce(t('agents.prompts.linkCopyFailed'), 'assertive');
      },
    );
  };

  const words = search.trim().toLocaleLowerCase();
  const matches = (prompt: SavedPrompt): boolean =>
    words === '' || `${prompt.title}\n${prompt.body}`.toLocaleLowerCase().includes(words);

  return (
    <Stack gap="4">
      <div className={styles['toolbar']}>
        <div className={styles['search']}>
          <TextField
            type="search"
            label={t('agents.prompts.searchLabel')}
            hideLabel
            placeholder={t('agents.common.search')}
            value={search}
            onChange={setSearch}
            autoComplete="off"
          />
        </div>
        <Button
          variant="primary"
          icon="plus"
          onClick={() => {
            setCreating(true);
          }}
        >
          {t('agents.prompts.newPrompt')}
        </Button>
      </div>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.prompts.regionLabel')}
        isEmpty={(data: PromptList) => data.prompts.length === 0}
        empty={{
          icon: 'prompt',
          title: t('agents.prompts.empty.title'),
          description: t('agents.prompts.empty.description'),
        }}
        errorTitle={t('agents.prompts.errorTitle')}
      >
        {(data) => {
          const shown = data.prompts.filter(matches);
          if (shown.length === 0) return <EmptyState icon="search" title={t('agents.common.noMatch')} />;
          return (
            <Grid as="ul" minColumn="md" gap="4" aria-label={t('agents.prompts.listLabel')}>
              {shown.map((prompt) => {
                const url = prompt.shareUrl;
                const actions: ActionSpec[] = [
                  {
                    id: 'edit',
                    label: t('agents.common.edit'),
                    icon: 'edit',
                    onSelect: () => {
                      setEditing(prompt);
                    },
                  },
                  ...(url === null
                    ? []
                    : [
                        {
                          id: 'link',
                          label: t('agents.prompts.copyLink'),
                          icon: 'link',
                          onSelect: () => {
                            copyLink(url);
                          },
                        } satisfies ActionSpec,
                      ]),
                ];
                return (
                  <ItemCard
                    key={prompt.id}
                    as="li"
                    icon="prompt"
                    title={prompt.title}
                    description={excerpt(prompt.body)}
                    meta={[
                      ...(prompt.visibility === 'shared'
                        ? [{ id: 'shared', label: t('agents.prompts.shared'), icon: 'link' as const }]
                        : []),
                      { id: 'updated', label: t('agents.common.updatedLabel'), time: prompt.updatedAt },
                    ]}
                    actions={actions}
                    overflow={[
                      {
                        id: 'delete',
                        label: t('agents.common.delete'),
                        icon: 'trash',
                        danger: true,
                        onSelect: () => {
                          void confirm({
                            title: t('agents.prompts.deleteConfirm.title', { name: prompt.title }),
                            description: t('agents.prompts.deleteConfirm.description'),
                            confirmLabel: t('agents.common.delete'),
                            tone: 'danger',
                          }).then((yes) => {
                            if (yes) remove.mutate(prompt);
                          });
                        },
                      },
                    ]}
                    actionsLabel={t('agents.common.actions', { name: prompt.title })}
                  />
                );
              })}
            </Grid>
          );
        }}
      </StateView>
      {creating || editing !== null ? (
        <Suspense fallback={null}>
          <PromptDialog
            key={editing?.id ?? 'new'}
            prompt={editing}
            onClose={() => {
              setCreating(false);
              setEditing(null);
            }}
          />
        </Suspense>
      ) : null}
    </Stack>
  );
}
