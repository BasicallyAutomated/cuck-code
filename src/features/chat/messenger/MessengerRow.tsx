/**
 * MessengerRow — one message of a direct, group or channel conversation, drawn by the library's MessageFrame as an
 * `incoming` bubble (another person or the bot: avatar and name on the first message of a group) or an `outgoing`
 * one (the user). Around it, from the chat kit: the DaySeparator before the first message of a day and the
 * UnreadDivider before the first unread one; the QuotedMessage it replies to; voice messages (AudioPlayer) and files;
 * reactions (ReactionBar, with the EmojiPicker) and the thread's ThreadSummaryChip; and in the bar, the user's own
 * message's DeliveryStatus ("Sending…", "Sent", "Delivered", "Read" with the readers, "Not sent" with Retry), the
 * actions (react, copy, reply, reply in thread, edit, delete) and the time.
 *
 * Same render discipline as MessageRow: memoized on primitives and arrays that keep their identity until they change
 * (`reactions`, `parts`, `readers`); its subscription is its render key in the RenderStore. Reacting, a delivery
 * change, an edit or a delete re-renders this row only. Heavy controls (the reaction popover, the menu) mount once
 * the row is engaged (pointer or focus has been in it; always on screens that cannot hover), like MessageRow's thumbs.
 */
import { memo, useEffect, useMemo } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { MessagePart, ReactionSummary } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useRenderProbe } from '../../../dev/probes.ts';
import {
  BlockedNotice,
  Text,
  type ChatPerson,
  type DeliveryState,
  type MenuItemSpec,
  type MessageDensity,
  CallLogEntry,
} from '@cuckcode/ui';
import {
  DaySeparator,
  DeliveryStatus,
  MessageActions,
  MessageFrame,
  QuotedMessage,
  ReactionBar,
  ThreadSummaryChip,
  UnreadDivider,
} from '@cuckcode/chat-ui';
import { MarkdownBlocks, type RowKey } from '../../../app/markdown/index.ts';
import { MessageFiles } from '../../../app/message-parts/MessageFiles.tsx';
import { useRenderedMessage, useRowServices } from '../timeline/row-context.ts';
import { useMessageLinkItem } from '../timeline/message-link-context.ts';
import { useModerationItems } from '../timeline/moderation-context.ts';
import { authorIdOf, timeIdOf } from '../timeline/row-ids.ts';
import styles from './messenger.module.css';
import { VoiceNote } from './VoiceNote.tsx';

export interface MessengerRowProps {
  readonly rowKey: RowKey;
  readonly renderKey: RowKey;
  readonly outgoing: boolean;
  /** Data: the author's display name. */
  readonly authorName: string;
  readonly authorInitials: string;
  /** The author is the assistant (a bot in the conversation). */
  readonly bot: boolean;
  readonly createdAt: string;
  readonly groupStart: boolean;
  readonly dayStart: boolean;
  /** > 0: the unread divider (with this count) goes before the message. */
  readonly unreadBefore: number;
  readonly density: MessageDensity;
  readonly showTimestamp: boolean;
  readonly reactions?: readonly ReactionSummary[] | undefined;
  readonly parts?: readonly MessagePart[] | undefined;
  readonly quoteAuthor: string | null;
  readonly quoteExcerpt: string | null;
  /** The quoted message's id (its quote jumps there). */
  readonly quoteId: string | null;
  readonly threadCount: number;
  readonly threadLastAt: string | null;
  readonly delivery: DeliveryState | null;
  readonly readers: readonly ChatPerson[];
  readonly edited: boolean;
  readonly deleted: boolean;
  /** The user's own message the server has: edit and delete. */
  readonly own: boolean;
  /** Offer "Reply in thread" and the thread chip (not inside a thread panel). */
  readonly threads: boolean;
  /** Heading level of the author (3 inside the thread panel, whose title is the h2). */
  readonly headingLevel?: 2 | 3;
  readonly engaged: boolean;
  /** Its author is someone the user blocked (`moderation.blockMute`): collapsed to a BlockedNotice. */
  readonly blocked?: boolean;
  /** Another person wrote it: Report and Block {author} in its More menu (capability group `moderation`). */
  readonly fromPerson?: boolean;
  readonly glide: boolean;
}

const isAudio = (mimeType: string): boolean => mimeType.startsWith('audio/');

export const MessengerRow = memo(function MessengerRow({
  rowKey,
  renderKey,
  outgoing,
  authorName,
  authorInitials,
  bot,
  createdAt,
  groupStart,
  dayStart,
  unreadBefore,
  density,
  showTimestamp,
  reactions,
  parts,
  quoteAuthor,
  quoteExcerpt,
  quoteId,
  threadCount,
  threadLastAt,
  delivery,
  readers,
  edited,
  deleted,
  own,
  threads,
  headingLevel = 2,
  engaged,
  glide,
  blocked = false,
  fromPerson = false,
}: MessengerRowProps) {
  useRenderProbe(`chat.row:${rowKey}`);
  const t = useCopy();
  const services = useRowServices();
  const linkItems = useMessageLinkItem(rowKey, t('reach.link.copy'));
  const moderationItems = useModerationItems(rowKey, authorName, fromPerson && !deleted);
  /** A blocked person's message: one quiet line until the user shows it. */
  const hidden = CAPABILITIES.moderation.blockMute && blocked && !deleted;
  const rendered = useRenderedMessage(services, renderKey);
  const missing = rendered === undefined && !deleted;
  const { ensureRendered, messenger } = services;

  useEffect(() => {
    if (missing) ensureRendered(rowKey);
  }, [missing, ensureRendered, rowKey]);

  const files = useMemo(
    () => (parts ?? []).flatMap((part) => (part.type === 'attachment' ? [part.attachment] : [])),
    [parts],
  );
  /** The call this message logs (`media.calls`): shown as its CallLogEntry instead of text. */
  const call = CAPABILITIES.media.calls ? (parts?.find((part) => part.type === 'call') ?? null) : null;
  const voices = CAPABILITIES.messaging.voiceNotes ? files.filter((file) => isAudio(file.mimeType)) : [];
  // With voice notes off, a voice message is still a file: it shows as an attachment, never as nothing.
  const others = CAPABILITIES.chat.attachments ? files.filter((file) => !voices.includes(file)) : [];
  const author = outgoing ? t('chat.message.you') : t('chat.messenger.name', { name: authorName });
  const text = rendered?.plainText ?? '';
  const pending = delivery === 'sending' || delivery === 'failed';
  const reacting = CAPABILITIES.messaging.reactions && !deleted && !pending;
  const shown = reacting && reactions !== undefined && reactions.length > 0 ? reactions : null;
  const thread = CAPABILITIES.messaging.threads && threads && threadCount > 0 && threadLastAt !== null;

  const toggle = (emoji: string): void => {
    const mine = shown?.some((reaction) => reaction.emoji === emoji && reaction.reactedByMe) === true;
    messenger.react(rowKey, emoji, !mine);
  };
  const add = (emoji: string): void => {
    messenger.react(rowKey, emoji, true);
  };

  const more: MenuItemSpec[] = [];
  if (!deleted && !pending) {
    more.push({
      id: 'reply',
      label: t('chat.messenger.actions.reply'),
      icon: 'reply',
      onSelect: () => {
        messenger.reply(rowKey);
      },
    });
    if (CAPABILITIES.messaging.threads && threads) {
      more.push({
        id: 'thread',
        label: t('chat.messenger.actions.thread'),
        icon: 'thread',
        onSelect: () => {
          messenger.openThread(rowKey);
        },
      });
    }
    more.push(...linkItems);
    more.push(...moderationItems);
    if (own) {
      more.push({
        id: 'delete',
        label: t('chat.messenger.actions.delete'),
        icon: 'trash',
        onSelect: () => {
          messenger.remove(rowKey);
        },
      });
    }
  }

  const footer =
    delivery !== null && outgoing && !deleted ? (
      <DeliveryStatus
        status={delivery}
        {...(delivery === 'read' && CAPABILITIES.messaging.readReceipts ? { readBy: readers } : {})}
        {...(delivery === 'failed'
          ? {
              onRetry: () => {
                messenger.retrySend(rowKey);
              },
            }
          : {})}
      />
    ) : edited && !deleted ? (
      <Text size="xs" tone="subtle">
        {t('chat.messenger.edited')}
      </Text>
    ) : null;

  const fileNodes =
    voices.length > 0 || others.length > 0 ? (
      <>
        {voices.map((voice) => (
          <VoiceNote
            key={voice.id}
            attachment={voice}
            label={outgoing ? t('chat.messenger.voice.yours') : t('chat.messenger.voice.from', { name: authorName })}
          />
        ))}
        {others.length > 0 ? <MessageFiles files={others} /> : null}
      </>
    ) : null;

  const reactionsSlot =
    shown !== null || thread ? (
      <div className={styles['under']}>
        {shown === null ? null : (
          <ReactionBar reactions={shown} onToggle={toggle} {...(engaged ? { onAdd: add } : {})} />
        )}
        {thread ? (
          <ThreadSummaryChip
            thread={{ replyCount: threadCount, lastReplyAt: threadLastAt }}
            onOpen={() => {
              messenger.openThread(rowKey);
            }}
          />
        ) : null}
      </div>
    ) : undefined;

  return (
    <>
      {dayStart ? <DaySeparator date={createdAt} /> : null}
      {unreadBefore > 0 ? <UnreadDivider count={unreadBefore} /> : null}
      <MessageFrame
        variant={outgoing ? 'outgoing' : 'incoming'}
        author={author}
        authorId={authorIdOf(rowKey)}
        headingLevel={headingLevel}
        time={createdAt}
        timeId={timeIdOf(rowKey)}
        showTimestamp={showTimestamp}
        density={density}
        groupStart={groupStart || dayStart || unreadBefore > 0}
        {...(outgoing ? {} : { avatar: bot ? { icon: 'assistant', tone: 'accent' } : { initials: authorInitials } })}
        barVisibility={delivery !== null ? 'always' : 'quiet'}
        entrance={glide ? 'glide' : 'none'}
        {...(quoteAuthor !== null && quoteExcerpt !== null && !hidden
          ? {
              quote: (
                <QuotedMessage
                  author={quoteAuthor}
                  excerpt={quoteExcerpt}
                  {...(quoteId === null
                    ? {}
                    : {
                        onJump: () => {
                          messenger.jumpTo(quoteId);
                        },
                      })}
                />
              ),
            }
          : {})}
        {...(fileNodes !== null && !hidden ? { attachments: fileNodes } : {})}
        {...(reactionsSlot === undefined || hidden ? {} : { reactions: reactionsSlot })}
        footer={footer}
        actions={
          deleted || pending || !engaged ? null : (
            <>
              {reacting && shown === null ? <ReactionBar reactions={[]} onToggle={toggle} onAdd={add} /> : null}
              <MessageActions
                label={t('chat.messenger.actions.label')}
                {...(text === '' ? {} : { copyText: text })}
                {...(own && text !== ''
                  ? {
                      onEdit: () => {
                        messenger.edit(rowKey);
                      },
                    }
                  : {})}
                moreItems={more}
                overflow="inline"
              />
            </>
          )
        }
      >
        {hidden ? (
          <BlockedNotice>
            {fileNodes}
            {rendered === undefined ? null : <MarkdownBlocks message={rendered} />}
          </BlockedNotice>
        ) : deleted ? (
          <Text tone="subtle">{t('chat.messenger.deleted')}</Text>
        ) : call !== null ? (
          <CallLogEntry
            media={call.media}
            outcome={call.outcome}
            direction={outgoing ? 'outgoing' : 'incoming'}
            {...(call.durationMs === undefined ? {} : { durationMs: call.durationMs })}
            {...(call.outcome === 'ongoing'
              ? {}
              : {
                  action: {
                    label: t('chat.calls.callBack'),
                    icon: call.media === 'video' ? 'video' : 'phone',
                    onPress: () => {
                      messenger.call?.(call.media);
                    },
                  },
                })}
          />
        ) : rendered === undefined || (voices.length > 0 && rendered.plainText.trim() === '') ? null : (
          <MarkdownBlocks message={rendered} />
        )}
      </MessageFrame>
    </>
  );
});
