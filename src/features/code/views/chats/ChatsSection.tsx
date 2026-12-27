/**
 * The Chats list on the project picker (2026-11-24): the person's projectless chats, pinned first (the newest
 * pin first, ../sessions/pin-order.ts) then newest, each opened with its own button (`/code?chat=<id>`) and pinned or
 * unpinned with its own toggle. They have no project, folder, files or git; in the
 * chat gives them one. Four states through StateView. New chat is the page's own action (./use-new-chat.ts).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeSession } from '../../../../api/contract/index.ts';
import { useNavigate } from 'react-router';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { Button, Heading, ListRow, RowList, Stack, StateView, Text, useToast } from '@cuckcode/ui';
import { chatsQuery } from '../../queries.ts';
import { chatPath } from './paths.ts';
import { isPinned, pinnedFirst } from '../sessions/pin-order.ts';
import { PinSessionAction } from '../sessions/PinSessionAction.tsx';
import { usePinRefresh } from '../sessions/use-pin-refresh.ts';

export function ChatsSection() {
  const t = useCopy();
  const { api } = useServices();
  const navigate = useNavigate();
  const chats = useQuery(chatsQuery(api));
  const refreshPins = usePinRefresh();
  const [pinning, setPinning] = useState<string | null>(null);
  const toast = useToast();
  const togglePin = (chat: CodeSession, pinned: boolean): void => {
    setPinning(chat.id);
    api
      .updateCodeSession(chat.id, { pinned })
      .then(
        () => {
          refreshPins(chat.projectId);
        },
        () => {
          toast.show({ title: t('code.pinned.failed'), tone: 'danger' });
        },
      )
      .finally(() => {
        setPinning(null);
      });
  };
  const state = toAsyncState(chats, () => void chats.refetch());
  return (
    <Stack gap="2">
      <Heading level={2}>{t('code.chats.title')}</Heading>
      <Text tone="muted">{t('code.chats.intro')}</Text>
      <StateView
        state={state}
        label={t('code.chats.regionLabel')}
        errorTitle={t('code.chats.errorTitle')}
        isEmpty={(list) => list.chats.length === 0}
        empty={{ title: t('code.chats.empty') }}
      >
        {(list) => (
          <RowList label={t('code.chats.regionLabel')}>
            {pinnedFirst(list.chats).map((chat) => {
              // A chat's title is the person's own text.
              const title = (chat.title === '' ? t('code.chats.untitled') : chat.title) as CopyText;
              return (
                <ListRow
                  key={chat.id}
                  title={title}
                  meta={[{ id: 'updated', label: t('code.projects.updated'), time: chat.updatedAt }]}
                  // Two items: the row's trailing slot wraps them on a narrow row.
                  trailing={
                    <>
                      <Button
                        variant="secondary"
                        onClick={() => {
                          void navigate(chatPath(chat.id));
                        }}
                      >
                        {t('code.chats.open', { title })}
                      </Button>
                      <PinSessionAction
                        title={title}
                        pinned={isPinned(chat)}
                        disabled={pinning === chat.id}
                        onToggle={(next) => {
                          togglePin(chat, next);
                        }}
                      />
                    </>
                  }
                />
              );
            })}
          </RowList>
        )}
      </StateView>
    </Stack>
  );
}
