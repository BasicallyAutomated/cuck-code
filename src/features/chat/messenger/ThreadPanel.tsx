/**
 * The thread panel (capability `messaging.threads`): a message and the replies hanging off it, and a composer that
 * replies in the thread. ConversationView shows it beside the conversation in a SplitPane on wide layouts and in a
 * Sheet elsewhere; `framed` says whether this panel draws its own heading and Close (the Sheet has its own).
 *
 * Not virtualized (a thread is short): the root and the replies are MessengerRows (the same row the timeline draws,
 * at heading level 3 under the panel's h2), given their own row services here — renders from the same markdown
 * RenderStore, replies parsed as they arrive. Replies post through the outbox (optimistic, retried), land in the
 * thread's query cache, and reach everyone else as `message.created` with `threadId`.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../../../api/contract/index.ts';
import { toApiErrorBody, toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Heading, IconButton, StateView, useAnnounce, type MentionCandidate, type MessageDensity } from '@cuckcode/ui';
import { Composer, type ComposerExtras } from '../composer/Composer.tsx';
import { useChatRuntime, useTimelineRow } from '../state/hooks.ts';
import { renderKeyOf, type TimelineIndex } from '../state/timeline-index.ts';
import { RenderGate } from '../timeline/render-gate.ts';
import { RowServicesContext, type RowServices } from '../timeline/row-context.ts';
import { MessengerRow } from './MessengerRow.tsx';
import { threadQueryOptions } from './queries.ts';
import { authorOf, startsDay, startsGroup } from './reducers.ts';
import { useOutboxStates } from './use-messenger.ts';
import type { MessengerTimelineView } from './row-view.ts';
import styles from './messenger.module.css';
import { initialsOf } from '../../../app/shell/account/local-person.ts';

export interface ThreadPanelProps {
  readonly conversationId: string;
  /** The root message's slot in the conversation's timeline. */
  readonly rootKey: string;
  readonly index: TimelineIndex;
  readonly view: MessengerTimelineView;
  readonly mentions: readonly MentionCandidate[];
  readonly density: MessageDensity;
  readonly showTimestamps: boolean;
  readonly touch: boolean;
  readonly sendOnEnter: boolean;
  /** Draw the panel's own heading and Close (in the SplitPane; the Sheet has its own). */
  readonly framed: boolean;
  readonly onClose: () => void;
}

const NO_ONE = [] as const;

export function ThreadPanel({
  conversationId,
  rootKey,
  index,
  view,
  mentions,
  density,
  showTimestamps,
  touch,
  sendOnEnter,
  framed,
  onClose,
}: ThreadPanelProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const runtime = useChatRuntime();
  const { api, markdown } = runtime.services;
  const { messenger } = runtime;
  const root = useTimelineRow(index, rootKey);
  const rootId = root?.message.id ?? rootKey;
  const thread = useQuery(threadQueryOptions(api, conversationId, rootId));
  const pending = useOutboxStates(messenger, conversationId);
  const [gate] = useState(() => new RenderGate());
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const replies = thread.data?.data;

  // Replies are parsed as they arrive (the root already is: it is a timeline row).
  useEffect(() => {
    if (replies === undefined || replies.length === 0) return;
    const items = replies
      .filter((reply) => reply.deletedAt === undefined && markdown.store.get(renderKeyOf(reply)) === undefined)
      .map((reply) => ({ key: renderKeyOf(reply), content: reply.content, conversationId }));
    if (items.length > 0) void markdown.renderMessages(items).catch(() => undefined);
  }, [replies, markdown, conversationId]);

  const latest = useRef(replies);
  useEffect(() => {
    latest.current = replies;
  });
  const failed = useCallback(
    (error: unknown) => {
      announce(
        t('chat.messenger.announce.failed', { reason: t(`errors.code.${toApiErrorBody(error).code}`) }),
        'assertive',
      );
    },
    [announce, t],
  );
  const messageOf = useCallback(
    (slot: string): Message | undefined =>
      slot === rootKey
        ? index.get(rootKey)?.message
        : latest.current?.find((reply) => renderKeyOf(reply) === slot || reply.id === slot),
    [index, rootKey],
  );

  const services = useMemo<RowServices>(
    () => ({
      store: markdown.store,
      gate,
      ensureRendered: (slot) => {
        const message = messageOf(slot);
        if (message)
          void markdown.renderMessages([{ key: renderKeyOf(message), content: message.content, conversationId }]);
      },
      messenger: {
        react: (slot, emoji, reacted) => {
          const message = messageOf(slot);
          if (message && messenger) messenger.react(conversationId, message.id, emoji, reacted).catch(failed);
        },
        reply: () => {
          textAreaRef.current?.focus();
        },
        openThread: () => undefined,
        edit: () => undefined,
        remove: (slot) => {
          const message = messageOf(slot);
          if (message && messenger) messenger.remove(conversationId, message.id).catch(failed);
        },
        retrySend: (slot) => {
          messenger?.outbox.retry(slot);
        },
        jumpTo: () => undefined,
      },
    }),
    [markdown, gate, messageOf, messenger, conversationId, failed],
  );

  const send = useCallback(
    (text: string, extras: ComposerExtras): boolean => {
      if (!messenger) return false;
      const attachments = extras.attachments.length > 0 ? { attachments: extras.attachments } : {};
      return messenger.postInThread(conversationId, rootId, { content: text, ...attachments }) !== null;
    },
    [messenger, conversationId, rootId],
  );

  const state = toAsyncState({ status: thread.status, data: replies, error: thread.error }, () => {
    void thread.refetch();
  });
  const rootAuthor = root
    ? (view.people.get(authorOf(root.message, view.meId))?.displayName ?? t('chat.messenger.someone'))
    : '';

  const rowFor = (message: Message, previous: Message | undefined, key: string, renderKey = key) => {
    const author = authorOf(message, view.meId);
    const outgoing = author === view.meId;
    const name = view.people.get(author)?.displayName ?? t('chat.messenger.someone');
    const state = pending.get(key);
    return (
      <li key={key} className={styles['thread-item']}>
        <MessengerRow
          rowKey={key}
          renderKey={renderKey}
          outgoing={outgoing}
          authorName={name}
          authorInitials={initialsOf(name)}
          bot={message.author?.kind === 'assistant'}
          createdAt={message.createdAt}
          groupStart={startsGroup(previous, message, view.meId)}
          dayStart={startsDay(previous, message)}
          unreadBefore={0}
          density={density}
          showTimestamp={showTimestamps}
          reactions={message.reactions}
          parts={message.parts}
          quoteAuthor={null}
          quoteExcerpt={null}
          quoteId={null}
          threadCount={0}
          threadLastAt={null}
          delivery={state ?? null}
          readers={NO_ONE}
          edited={message.editedAt !== undefined}
          deleted={message.deletedAt !== undefined}
          own={outgoing && state === undefined && message.deletedAt === undefined}
          threads={false}
          headingLevel={3}
          engaged
          glide={false}
        />
      </li>
    );
  };

  return (
    <RowServicesContext value={services}>
      <section
        className={styles['thread']}
        aria-label={t('chat.messenger.thread.label', { name: rootAuthor })}
        data-ui="thread-panel"
      >
        {framed ? (
          <div className={styles['thread-header']}>
            <Heading level={2} size="md">
              {t('chat.messenger.thread.title')}
            </Heading>
            <IconButton icon="close" label={t('chat.messenger.thread.close')} onClick={onClose} />
          </div>
        ) : null}
        <div className={styles['thread-body']}>
          {root ? (
            <ul className={styles['thread-list']}>{rowFor(root.message, undefined, rootKey, root.renderKey)}</ul>
          ) : null}
          <StateView
            state={state}
            label={t('chat.messenger.thread.replies')}
            isEmpty={(list) => list.length === 0}
            empty={{ title: t('chat.messenger.thread.empty') }}
            errorTitle={t('chat.messenger.thread.error')}
          >
            {(list) => (
              <ul className={styles['thread-list']} aria-label={t('chat.messenger.thread.replies')}>
                {list.map((reply, at) => rowFor(reply, list[at - 1] ?? root?.message, renderKeyOf(reply)))}
              </ul>
            )}
          </StateView>
        </div>
        <Composer
          draftKey={`thread:${rootId}`}
          conversationId={conversationId}
          store={runtime.ui.store}
          canSend={root !== undefined}
          touch={touch}
          sendOnEnter={sendOnEnter}
          onSend={send}
          textAreaRef={textAreaRef}
          actionRef={actionRef}
          label={t('chat.messenger.thread.composer')}
          messenger={{ placeholder: t('chat.messenger.thread.placeholder'), mentions }}
        />
      </section>
    </RowServicesContext>
  );
}
