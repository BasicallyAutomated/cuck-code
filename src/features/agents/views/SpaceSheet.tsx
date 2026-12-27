/**
 * A space's details in a Sheet (`?space=<id>`): its instructions (saved with a button), its files (FileStatusList,
 * uploads through FileDropzone), its chats (each a link to the chat, when the chat ships) with "New chat in this
 * space", and Delete (asks first).
 */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router';
import type { ConversationSummary, CursorPage, SpaceDetails } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Button,
  FileDropzone,
  FileStatusList,
  formatBytes,
  Heading,
  Inline,
  Link,
  ListRow,
  RowList,
  Sheet,
  Stack,
  StateView,
  TextArea,
  useAnnounce,
  useConfirm,
} from '@cuckcode/ui';
import { CHAT_SHIPS, conversationPath } from '../links.ts';
import { AGENTS_KEYS, spaceConversationsQuery, spaceQuery } from '../queries.ts';
import { useAgentMutation } from '../use-agents.ts';
import { UPLOAD_MAX_BYTES, useUploadInto } from '../use-upload-into.ts';

const SAVE_KEY = ['agents', 'spaces', 'save'] as const;
const DELETE_KEY = ['agents', 'spaces', 'delete'] as const;
const FILE_KEY = ['agents', 'spaces', 'file'] as const;
const CHAT_KEY = ['agents', 'spaces', 'chat'] as const;

export interface SpaceSheetProps {
  readonly spaceId: string;
  readonly onClose: () => void;
}

export function SpaceSheet({ spaceId, onClose }: SpaceSheetProps) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(spaceQuery(api, spaceId));
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const space = query.data;

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={space === undefined ? t('agents.spaces.sheet.regionLabel') : t('agents.data', { value: space.name })}
    >
      <StateView
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('agents.spaces.sheet.regionLabel')}
        errorTitle={t('agents.spaces.sheet.errorTitle')}
      >
        {(data) => <SpaceDetailsPanel key={data.id} space={data} onClose={onClose} />}
      </StateView>
    </Sheet>
  );
}

function SpaceDetailsPanel({ space, onClose }: { readonly space: SpaceDetails; readonly onClose: () => void }) {
  const t = useCopy();
  const { api } = useServices();
  const announce = useAnnounce();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [instructions, setInstructions] = useState(space.instructions);
  const chats = useQuery(spaceConversationsQuery(api, space.id));
  const writeSpace = useCallback((next: SpaceDetails, client: QueryClient) => {
    client.setQueryData(AGENTS_KEYS.space(next.id), next);
    void client.invalidateQueries({ queryKey: AGENTS_KEYS.spaces, exact: true });
  }, []);

  const save = useAgentMutation({
    mutationKey: SAVE_KEY,
    run: (client, text: string) => client.updateSpace(space.id, { instructions: text }),
    onSuccess: (next, _vars, client) => {
      writeSpace(next, client);
      announce(t('agents.spaces.sheet.saved'));
    },
  });
  const remove = useAgentMutation({
    mutationKey: DELETE_KEY,
    run: (client) => client.deleteSpace(space.id),
    failureTitle: 'agents.common.deleteFailed',
    onSuccess: (_result, _vars, client) => {
      client.removeQueries({ queryKey: AGENTS_KEYS.space(space.id) });
      void client.invalidateQueries({ queryKey: AGENTS_KEYS.spaces, exact: true });
      announce(t('agents.common.deleted', { name: space.name }));
      onClose();
    },
  });
  const removeFile = useAgentMutation({
    mutationKey: FILE_KEY,
    run: (client, fileId: string) => client.removeSpaceFile(space.id, fileId),
    onSuccess: (next, _vars, queryClient) => {
      writeSpace(next, queryClient);
    },
  });
  const newChat = useAgentMutation({
    mutationKey: CHAT_KEY,
    run: (client) => client.createConversation({ kind: 'assistant', spaceId: space.id }),
    failureTitle: 'agents.assistants.chatFailed',
    onSuccess: (conversation) => {
      const to = conversationPath(conversation.id);
      if (to !== null) void navigate(to);
    },
  });
  const client = useQueryClient();
  const uploads = useUploadInto(
    (attachmentId) => api.addSpaceFile(space.id, { attachmentId }),
    (next) => {
      writeSpace(next, client);
    },
  );

  return (
    <Stack gap="6">
      <Stack gap="2">
        <Heading level={3} size="sm">
          {t('agents.spaces.sheet.instructions')}
        </Heading>
        <TextArea
          label={t('agents.spaces.sheet.instructions')}
          hideLabel
          value={instructions}
          onChange={setInstructions}
          rows={4}
        />
        <Inline justify="end">
          <Button
            size="sm"
            loading={save.isPending}
            onClick={() => {
              if (!save.isPending) save.mutate(instructions);
            }}
          >
            {t('agents.spaces.sheet.saveInstructions')}
          </Button>
        </Inline>
      </Stack>
      <Stack gap="2">
        <Heading level={3} size="sm">
          {t('agents.spaces.sheet.files')}
        </Heading>
        <FileStatusList
          label={t('agents.spaces.sheet.files')}
          empty={t('agents.spaces.sheet.filesEmpty')}
          items={[
            ...space.files.map((file) => ({
              id: file.id,
              name: file.attachment.name,
              mimeType: file.attachment.mimeType,
              sizeBytes: file.attachment.sizeBytes,
              actions: [
                {
                  id: 'remove',
                  label: t('agents.common.remove'),
                  icon: 'trash' as const,
                  danger: true,
                  onSelect: () => {
                    removeFile.mutate(file.id);
                  },
                },
              ],
            })),
            ...uploads.items,
          ]}
        />
        <FileDropzone
          label={t('agents.common.uploadLabel')}
          description={t('agents.common.uploadDescription', { max: formatBytes(UPLOAD_MAX_BYTES) })}
          maxSize={UPLOAD_MAX_BYTES}
          onFiles={uploads.add}
        />
      </Stack>
      <Stack gap="2">
        <Heading level={3} size="sm">
          {t('agents.spaces.sheet.chats')}
        </Heading>
        <StateView
          state={toAsyncState({ status: chats.status, data: chats.data, error: chats.error }, () => {
            void chats.refetch();
          })}
          label={t('agents.spaces.sheet.chats')}
          isEmpty={(page: CursorPage<ConversationSummary>) => page.data.length === 0}
          empty={{ icon: 'routeChat', title: t('agents.spaces.sheet.chatsEmpty') }}
          errorTitle={t('agents.spaces.sheet.chatsError')}
        >
          {(page) => (
            <RowList label={t('agents.spaces.sheet.chats')}>
              {page.data.map((chat) => {
                const to = conversationPath(chat.id);
                return (
                  <ListRow
                    key={chat.id}
                    title={chat.title}
                    meta={[{ id: 'updated', label: t('agents.common.updatedLabel'), time: chat.updatedAt }]}
                    {...(to === null ? {} : { trailing: <Link to={to}>{t('agents.common.openChat')}</Link> })}
                  />
                );
              })}
            </RowList>
          )}
        </StateView>
        {CHAT_SHIPS ? (
          <Inline>
            <Button
              icon="newChat"
              loading={newChat.isPending}
              onClick={() => {
                if (!newChat.isPending) newChat.mutate(undefined);
              }}
            >
              {t('agents.spaces.sheet.newChat')}
            </Button>
          </Inline>
        ) : null}
      </Stack>
      <Inline justify="end">
        <Button
          variant="danger"
          icon="trash"
          loading={remove.isPending}
          onClick={() => {
            void confirm({
              title: t('agents.spaces.deleteConfirm.title', { name: space.name }),
              description: t('agents.spaces.deleteConfirm.description'),
              confirmLabel: t('agents.common.delete'),
              tone: 'danger',
            }).then((yes) => {
              if (yes) remove.mutate(undefined);
            });
          }}
        >
          {t('agents.common.delete')}
        </Button>
      </Inline>
    </Stack>
  );
}
