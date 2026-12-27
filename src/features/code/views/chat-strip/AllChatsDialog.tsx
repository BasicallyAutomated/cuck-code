/**
 * "All chats" from the chat strip (./CodeChatStrip.tsx): every open chat of the person, in the strip's order, a page
 * at a time (Show more), each with its place, its state and its news, and Open. The four states via StateView.
 */
import { useInfiniteQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import type { CodeChatStripEntry } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Dialog, ListRow, RowList, Stack, StateView, UnreadDot, type StatusSpec } from '@cuckcode/ui';
import { useChatWords } from './words.ts';
import { chatStripPath } from './paths.ts';
import { allChatsQuery } from './use-chat-strip.ts';

export default function AllChatsDialog({
  openId,
  onClose,
  onOpen,
}: {
  readonly openId: string | null;
  readonly onClose: () => void;
  readonly onOpen: (chat: CodeChatStripEntry) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const navigate = useNavigate();
  const all = useInfiniteQuery(allChatsQuery(api));
  const words = useChatWords();
  const state = toAsyncState(all, () => void all.refetch());
  const statusOf = (state: 'running' | 'waiting' | null): StatusSpec | undefined =>
    state === 'waiting'
      ? { tone: 'warning', label: t('code.pinned.needsYou'), icon: 'warning' }
      : state === 'running'
        ? { tone: 'accent', label: t('code.pinned.running'), icon: 'routeTasks' }
        : undefined;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('code.chatStrip.allTitle')}
      size="lg"
    >
      <StateView
        state={state}
        label={t('code.chatStrip.allTitle')}
        errorTitle={t('code.chatStrip.errorTitle')}
        isEmpty={(data) => data.pages.every((page) => page.chats.length === 0)}
        empty={{ title: t('code.chatStrip.empty'), icon: 'assistant' }}
      >
        {(data) => (
          <Stack gap="2">
            <RowList label={t('code.chatStrip.allTitle')}>
              {data.pages
                .flatMap((page) => page.chats)
                .map((chat) => {
                  const unseen = chat.unseen && chat.sessionId !== openId;
                  const said = words(chat, unseen);
                  const status = statusOf(said.state);
                  return (
                    <ListRow
                      key={chat.sessionId}
                      title={said.label}
                      meta={[
                        { id: 'where', icon: chat.projectless ? 'assistant' : 'routeCode', label: said.place },
                        { id: 'activity', label: t('code.projects.updated'), time: chat.activityAt },
                      ]}
                      {...(status === undefined ? {} : { status })}
                      {...(unseen ? { badges: <UnreadDot label={t('code.chatStrip.new')} /> } : {})}
                      trailing={
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            onOpen(chat);
                            void navigate(chatStripPath(chat));
                          }}
                        >
                          {t('code.chatStrip.open', { title: said.label })}
                        </Button>
                      }
                    />
                  );
                })}
            </RowList>
            {all.hasNextPage ? (
              <Button
                variant="ghost"
                loading={all.isFetchingNextPage}
                onClick={() => {
                  void all.fetchNextPage();
                }}
              >
                {t('code.chatStrip.showMore')}
              </Button>
            ) : null}
          </Stack>
        )}
      </StateView>
    </Dialog>
  );
}
