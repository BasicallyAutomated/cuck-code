/**
 * A message's chat actions, the same on every chat surface (2026-11-26: the owner; one-chat steps 1 and 2: the projectless chat and the Chat tab too): Copy; Edit
 * on yours; Regenerate on the latest reply while nothing runs; a reply's thumbs where the chat rates replies; a reply's
 * rewind (./RewindAction.tsx); and in More, Resend and Fork (a new chat from that turn), then the chat's own rows
 * (the Chat tab: Copy link, Report, plugins' items), all in one list. On a narrow layout the library folds Edit and
 * Regenerate into More. Edit and Resend send your words from where they were, not on top of everything
 * (2026-12-09; ./resend-flow.tsx asks what it must first). `caps` says which the chat offers.
 *
 * `ChatMessageActions` takes a `Message` and asks its own resend questions. `MessageActionBar` is the bar alone, on
 * primitive props, for a row without a `Message` object whose chat asks the questions once for every row (the Chat
 * tab: its rows are memoized on primitives and never take `running`).
 */
import { useCopy } from '../../../copy/index.ts';
import { MessageActions } from '@cuckcode/chat-ui';
import type { FeedbackButtonsProps, MenuItemSpec } from '@cuckcode/ui';
import type { Message, MessageRole } from '../../../api/contract/index.ts';
import { actionKey, type MessageActionCaps, type MessageControls } from './controls.ts';
import { useResendFlow } from './resend-flow.tsx';
import { RewindAction } from './RewindAction.tsx';

/** What a chat may add to the shared bar. */
export interface MessageActionExtras {
  /** What Copy writes (default: the message's words); the Chat tab copies a reply with its citations. */
  readonly copyText?: string | undefined;
  /** A reply's thumbs (and a thumbs-down reason), where the chat rates replies. */
  readonly feedback?: FeedbackButtonsProps | undefined;
  /** The chat's own More rows, after Resend and Fork. */
  readonly extraItems?: readonly MenuItemSpec[] | undefined;
}

export interface MessageActionBarProps extends MessageActionExtras {
  /** The key the controls name the message by. */
  readonly messageKey: string;
  readonly role: MessageRole;
  /** Its words: Copy writes them (unless `copyText`), Edit and Resend send them. Empty: no Copy, no Resend. */
  readonly content: string;
  /** The newest reply (it can be regenerated). */
  readonly latest: boolean;
  readonly running: boolean;
  /** There is a turn to fork at (./controls.ts › `canForkAt`). */
  readonly canFork: boolean;
  /** The reply's turn took a copy of the files (its rewind can put them back). */
  readonly checkpointed: boolean;
  readonly controls: Pick<MessageControls, 'edit' | 'regenerate' | 'fork' | 'rewind'>;
  readonly caps: MessageActionCaps;
  /** More › Resend: the caller asks what it must, then sends (./resend-flow.tsx). */
  readonly onResend: (messageKey: string, content: string) => void;
}

export function MessageActionBar({
  messageKey,
  role,
  content,
  latest,
  running,
  canFork,
  checkpointed,
  controls,
  caps,
  onResend,
  copyText,
  feedback,
  extraItems = [],
}: MessageActionBarProps) {
  const t = useCopy();
  const user = role === 'user';
  const forkItem =
    caps.fork && canFork && !running
      ? [
          {
            id: 'fork',
            label: t('chatSurface.message.fork'),
            icon: 'branch' as const,
            onSelect: () => {
              controls.fork(messageKey);
            },
          },
        ]
      : [];
  const resendItem =
    caps.resend && user && content !== ''
      ? [
          {
            id: 'resend',
            label: t('chatSurface.message.resend'),
            icon: 'send' as const,
            onSelect: () => {
              onResend(messageKey, content);
            },
          },
        ]
      : [];
  const copy = copyText ?? content;
  const moreItems = [...resendItem, ...forkItem, ...extraItems];
  return (
    <>
      <MessageActions
        label={t('chatSurface.message.actions')}
        {...(copy === '' ? {} : { copyText: copy })}
        {...(user
          ? caps.edit
            ? {
                onEdit: () => {
                  controls.edit(messageKey, content);
                },
              }
            : {}
          : caps.regenerate && latest && !running
            ? {
                onRegenerate: () => {
                  controls.regenerate(messageKey);
                },
              }
            : {})}
        {...(feedback === undefined || user ? {} : { feedback })}
        {...(moreItems.length === 0 ? {} : { moreItems })}
      />
      {/* A finished reply goes back to before its turn (a running one is stopped first). */}
      {caps.rewind && !user ? (
        <RewindAction
          onRewind={(restore) => controls.rewind(messageKey, restore)}
          checkpointed={checkpointed}
          running={running}
        />
      ) : null}
    </>
  );
}

export function ChatMessageActions({
  message,
  latest,
  running,
  canFork,
  controls,
  caps,
  ...extras
}: {
  readonly message: Message;
  /** The newest message (a reply here can be regenerated). */
  readonly latest: boolean;
  readonly running: boolean;
  /** There is a turn to fork at: a reply, or words that follow one (./controls.ts › `canForkAt`). */
  readonly canFork: boolean;
  readonly controls: MessageControls;
  readonly caps: MessageActionCaps;
} & MessageActionExtras) {
  const resend = useResendFlow(controls, running);
  if (message.status === 'streaming') return null;
  return (
    <>
      <MessageActionBar
        messageKey={actionKey(message)}
        role={message.role}
        content={message.content}
        latest={latest}
        running={running}
        canFork={canFork}
        checkpointed={controls.checkpointed(message)}
        controls={controls}
        caps={caps}
        onResend={resend.request}
        {...extras}
      />
      {resend.dialogs}
    </>
  );
}
