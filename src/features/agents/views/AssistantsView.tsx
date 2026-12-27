/**
 * Assistants: custom assistants (presets) as ItemCards — what each is for, its model, tools and knowledge — with
 * Edit (AssistantDialog), Start chat (a conversation with `assistantId`, when the chat ships) and Delete (asks first).
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useState } from 'react';
import { useNavigate } from 'react-router';
import type { Assistant, AssistantList } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Button,
  Grid,
  Inline,
  ItemCard,
  Stack,
  StateView,
  useAnnounce,
  useConfirm,
  type ActionSpec,
  type MetaItem,
} from '@cuckcode/ui';
import { CHAT_SHIPS, conversationPath } from '../links.ts';
import { AGENTS_KEYS, assistantsQuery, modelsQuery } from '../queries.ts';
import { counted } from '../status.ts';
import { removeFrom, useAgentMutation } from '../use-agents.ts';
import { useCreateDialog } from '../use-create-dialog.ts';

// Dialogs and sheets load when first opened: the list is what the view shows first.
const AssistantDialog = lazy(() =>
  import('./AssistantDialog.tsx').then((module) => ({ default: module.AssistantDialog })),
);

const DELETE_KEY = ['agents', 'assistants', 'delete'] as const;
const CHAT_KEY = ['agents', 'assistants', 'chat'] as const;

export function AssistantsView() {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(assistantsQuery(api));
  const models = useQuery(modelsQuery(api));
  const confirm = useConfirm();
  const announce = useAnnounce();
  const navigate = useNavigate();
  const [creating, setCreating] = useCreateDialog();
  const [editing, setEditing] = useState<Assistant | null>(null);
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);

  const remove = useAgentMutation({
    mutationKey: DELETE_KEY,
    run: (client, assistant: Assistant) => client.deleteAssistant(assistant.id),
    failureTitle: 'agents.common.deleteFailed',
    onSuccess: (result, assistant, client) => {
      removeFrom(client, AGENTS_KEYS.assistants, 'assistants', result.id);
      announce(t('agents.common.deleted', { name: assistant.name }));
    },
  });
  const startChat = useAgentMutation({
    mutationKey: CHAT_KEY,
    run: (client, assistant: Assistant) => client.createConversation({ kind: 'assistant', assistantId: assistant.id }),
    failureTitle: 'agents.assistants.chatFailed',
    onSuccess: (conversation) => {
      const to = conversationPath(conversation.id);
      if (to !== null) void navigate(to);
    },
  });

  const modelName = (modelId: string | null): string | null =>
    modelId === null ? null : (models.data?.models.find((model) => model.id === modelId)?.name ?? null);

  const metaOf = (assistant: Assistant): MetaItem[] => {
    const name = modelName(assistant.modelId);
    return [
      { id: 'model', label: name ?? t('agents.assistants.defaultModel'), icon: 'assistant' },
      { id: 'tools', label: counted('agents.assistants.toolCount', assistant.toolIds.length), icon: 'tool' },
      {
        id: 'knowledge',
        label: counted('agents.assistants.knowledgeCount', assistant.knowledgeBaseIds.length),
        icon: 'knowledge',
      },
    ];
  };

  const actionsOf = (assistant: Assistant): ActionSpec[] => [
    ...(CHAT_SHIPS
      ? [
          {
            id: 'chat',
            label: t('agents.assistants.startChat'),
            icon: 'newChat',
            loading: startChat.isPending && startChat.variables.id === assistant.id,
            onSelect: () => {
              startChat.mutate(assistant);
            },
          } satisfies ActionSpec,
        ]
      : []),
    {
      id: 'edit',
      label: t('agents.common.edit'),
      icon: 'edit',
      onSelect: () => {
        setEditing(assistant);
      },
    },
  ];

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
          {t('agents.assistants.newAssistant')}
        </Button>
      </Inline>
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.assistants.regionLabel')}
        isEmpty={(data: AssistantList) => data.assistants.length === 0}
        empty={{
          icon: 'assistant',
          title: t('agents.assistants.empty.title'),
          description: t('agents.assistants.empty.description'),
        }}
        errorTitle={t('agents.assistants.errorTitle')}
      >
        {(data) => (
          <Grid as="ul" minColumn="md" gap="4" aria-label={t('agents.assistants.listLabel')}>
            {data.assistants.map((assistant) => (
              <ItemCard
                key={assistant.id}
                as="li"
                icon="assistant"
                title={assistant.name}
                description={assistant.description}
                meta={metaOf(assistant)}
                actions={actionsOf(assistant)}
                overflow={[
                  {
                    id: 'delete',
                    label: t('agents.common.delete'),
                    icon: 'trash',
                    danger: true,
                    onSelect: () => {
                      void confirm({
                        title: t('agents.assistants.deleteConfirm.title', { name: assistant.name }),
                        description: t('agents.assistants.deleteConfirm.description'),
                        confirmLabel: t('agents.common.delete'),
                        tone: 'danger',
                      }).then((yes) => {
                        if (yes) remove.mutate(assistant);
                      });
                    },
                  },
                ]}
                actionsLabel={t('agents.common.actions', { name: assistant.name })}
              />
            ))}
          </Grid>
        )}
      </StateView>
      {creating || editing !== null ? (
        <Suspense fallback={null}>
          <AssistantDialog
            key={editing?.id ?? 'new'}
            assistant={editing}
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
