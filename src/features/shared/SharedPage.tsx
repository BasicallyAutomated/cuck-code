/**
 * /shared/:token: a shared chat as its link's holder sees it, read only (contract src/api/contract/sharing.ts; the
 * engine serves it from server/features/sessions/shares.ts; capability `sharing.conversations` makes the links in a
 * chat's Share). The title (the h1), who shared it and as of when, then the snapshot's messages (MessageFrames with
 * the app's markdown). The token is the server's to check: one that never was, or whose owner stopped sharing, says
 * so (not_found), as does a link the person may not open (forbidden); other failures get Retry. Without a token, it
 * says what the page is for. Nothing here writes: these links are view only.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { Message, SharedConversation } from '../../api/contract/index.ts';
import { MarkdownPreview } from '../../app/markdown/index.ts';
import { useServices } from '../../app/services.ts';
import { formatDate, ShellPage, toApiErrorBody, toAsyncState } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { MessageFrame } from '@cuckcode/chat-ui';
import { EmptyState, Stack, StateView, Text } from '@cuckcode/ui';
import styles from './shared.module.css';

const SHARED_QUERY_KEY = ['shared'] as const;

/** Why a link opens nothing, when the server said: never made or revoked, or not the person's to open. */
function closedLinkOf(error: unknown): 'gone' | 'forbidden' | null {
  const code = toApiErrorBody(error).code;
  return code === 'not_found' ? 'gone' : code === 'forbidden' ? 'forbidden' : null;
}

export function SharedPage({ token }: { readonly token?: string | undefined }) {
  const t = useCopy();
  if (token === undefined || token === '') {
    return (
      <ShellPage title={t('shell.routes.shared')}>
        <div className={styles['content']}>
          <EmptyState icon="share" title={t('shared.empty.title')} description={t('shared.empty.description')} />
        </div>
      </ShellPage>
    );
  }
  return <SharedConversationView token={token} />;
}

function SharedConversationView({ token }: { readonly token: string }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery({
    queryKey: [...SHARED_QUERY_KEY, token],
    queryFn: ({ signal }) => api.getSharedConversation(token, { signal }),
    // A closed link stays closed: asking again changes nothing.
    retry: (count, error) => closedLinkOf(error) === null && count < 2,
  });
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const closed = query.status === 'error' ? closedLinkOf(query.error) : null;
  const data = query.data;
  return (
    <ShellPage title={data === undefined ? t('shell.routes.shared') : t('shared.title', { title: data.title })}>
      <div className={styles['content']}>
        {closed !== null ? (
          <EmptyState
            icon="share"
            title={t(`shared.${closed}.title`)}
            description={t(`shared.${closed}.description`)}
          />
        ) : (
          <StateView
            state={toAsyncState(query, retry)}
            label={t('shared.regionLabel')}
            errorTitle={t('shared.errorTitle')}
            isEmpty={(shared) => shared.messages.length === 0}
            empty={{
              icon: 'routeChat',
              title: t('shared.noMessages.title'),
              description: t('shared.noMessages.description'),
            }}
          >
            {(shared) => <Messages shared={shared} />}
          </StateView>
        )}
      </div>
    </ShellPage>
  );
}

function Messages({ shared }: { readonly shared: SharedConversation }) {
  const t = useCopy();
  const { api, markdown } = useServices();
  const scope = `shared:${shared.token}`;
  const author = (message: Message) => (message.role === 'assistant' ? t('shared.assistant') : t('shared.you'));
  return (
    <Stack gap="5">
      <Text size="sm" tone="muted">
        {t('shared.byline', { name: shared.sharedByName, date: formatDate(shared.snapshotAt) })}
      </Text>
      <Text size="sm" tone="muted">
        {t('shared.viewOnly')}
      </Text>
      <Stack as="ol" gap="4" aria-label={t('shared.messagesLabel', { title: shared.title })}>
        {shared.messages.map((message) => (
          <li key={message.id}>
            <MessageFrame
              variant={message.role === 'assistant' ? 'assistant' : 'user'}
              author={author(message)}
              time={message.createdAt}
              mark={message.role === 'assistant' ? 'ink' : 'none'}
            >
              <MarkdownPreview
                client={markdown}
                renderKey={`${scope}:${message.id}`}
                scope={scope}
                markdown={message.content}
                images={api}
              />
            </MessageFrame>
          </li>
        ))}
      </Stack>
    </Stack>
  );
}
