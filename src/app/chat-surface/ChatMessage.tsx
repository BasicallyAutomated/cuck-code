/**
 * One message of a session chat, the same row on every surface that lists one (one-chat step 3: the Code tab's desk
 * and its projectless chats): the person's words, a supervisor's note (a note, never "You"), or a reply drawn by the
 * host's `Reply` (the order it happened, src/app/message-parts) with one footer, in one order: what runs now
 * (`status`), the app's own notes (its loop breaker, the tests it updated to follow the person's request), the
 * Stopped or Failed badge with its reason (the Chat tab's words; "interrupted by restart" when an update cut it off),
 * Retry on the failed latest reply, the held accounts and the account switch when its model could not answer, then the
 * info line of its AI calls. A reply the output-safety check flagged (`moderation.outputSafety`) is held behind its
 * warning, cover or withheld notice (./FlaggedReply.tsx). The person's words with other versions (an Edit or a Resend keeps the one it replaced,
 * decision D1) show the version navigator ‹n/m› under them, as the Chat tab's rows do (`MessageVersionSwitch`); the files
 * they were sent with show under them (`chat.attachments`). The actions are the chat surface's (./actions). It looks like the Chat tab's row (step 4,
 * ./row-style.ts): the settings' density and timestamps, the quiet bar, one mark per run, a glide for a new message.
 *
 * Memoized on its props: while a reply streams (or the person types) the other rows are skipped in one comparison
 * each. Every callback it takes is stable and takes the row's key; `status` is given to the streaming row only, and
 * `turnError` to the latest only, so neither breaks the memo of the others.
 */
import { memo, use, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { Badge, Button, Callout, Stack, Text, type FeedbackButtonsProps } from '@cuckcode/ui';
import { BranchNavigator, MessageFrame } from '@cuckcode/chat-ui';
import type { ApiErrorBody, FeedbackRating, Message, MessageVersions } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { HeldAccountNote } from '../ai-accounts/HeldAccountNote.tsx';
import { SwitchAccountAction } from '../code/harness/ClaudeAccountMenu.tsx';
import { MessageCallsLine } from '../message-calls/index.ts';
import type { WholeSource } from '../message-parts/whole-message.ts';
import { MessageFiles } from '../message-parts/MessageFiles.tsx';
import { ChatMessageActions } from './actions/ChatMessageActions.tsx';
import { ChatMessageActionsWithMore } from './actions/more-items.tsx';
import { MessageMoreContext } from './actions/more-context.ts';
import { actionKey, type MessageActionCaps, type MessageControls } from './actions/controls.ts';
import { testsFollowedOf } from './tests-followed.ts';
import { FlaggedReply } from './FlaggedReply.tsx';
import { cx } from '../markdown/props.ts';
import { arrivedJustNow, type ChatRowStyle } from './row-style.ts';
import styles from './ChatMessage.module.css';

/** How the host draws a reply's body (its reasoning, words, calls and cards). */
export type ReplyBody = ComponentType<{
  readonly message: Message;
  /** The transcript row the reply is (its cards' open states are kept there). */
  readonly rowKey: string;
  /** Where the reply is read whole when a card's text is a preview; null: it never is. */
  readonly whole: WholeSource | null;
}>;

export interface ChatMessageProps {
  readonly message: Message;
  /** The newest message of the chat. */
  readonly latest: boolean;
  readonly running: boolean;
  /** There is a turn to fork at (./actions/controls.ts › `canForkAt`). */
  readonly canFork: boolean;
  readonly controls: MessageControls;
  readonly caps: MessageActionCaps;
  /** The chat's session (the info line reads the reply's calls); null: none yet. */
  readonly sessionId: string | null;
  /** The reply was already running when the chat opened here: its mark shows working at once. */
  readonly wasRunning: boolean;
  /** It follows another reply: no mark of its own (one per run). */
  readonly continued?: boolean;
  /** How the rows look (./row-style.ts: heading level, density, timestamps, quiet bar); one object per change. */
  readonly rows: ChatRowStyle;
  readonly Reply: ReplyBody;
  /** What the reply does now (its live status), on the streaming row only. */
  readonly status?: ReactNode;
  /** The chat's turn error, on the latest row only: a failed reply says why with it. */
  readonly turnError?: ApiErrorBody | null;
  /** Runs the failed turn again. */
  readonly onRetry: () => void;
  /**
   * Where the chat rates replies (the Chat tab's thumbs, on a chat on sessions): a finished reply's thumbs, and a
   * thumbs-down's reason. Absent: none. Keep it stable (the row is memoized).
   */
  readonly onRate?: ((message: Message, value: FeedbackRating | null, reason: string | null) => void) | undefined;
  /** A deep link names it (the Chat tab's `?message=`): marked (`aria-current`, the accent outline). */
  readonly marked?: boolean;
}

export const ChatMessage = memo(function ChatMessage({
  message,
  latest,
  running,
  canFork,
  controls,
  caps,
  sessionId,
  wasRunning,
  continued = false,
  rows,
  Reply,
  status,
  turnError = null,
  onRetry,
  onRate,
  marked = false,
}: ChatMessageProps) {
  const t = useCopy();
  const streaming = message.status === 'streaming';
  const user = message.role === 'user';
  const key = actionKey(message);
  // It just arrived (sent, or started by a reply): it glides in as it mounts, never when mounted again.
  const [glide] = useState(() => arrivedJustNow(message.createdAt));
  // A saved reply's long texts may be previews in its page: its cards read it whole from here.
  const whole = useMemo(
    () => (sessionId === null || streaming ? null : { sessionId, messageId: message.id }),
    [sessionId, streaming, message.id],
  );
  // The tests it updated to follow the person's request (declare_test_update): every one is shown under the reply.
  const followed = useMemo(() => testsFollowedOf(message.parts), [message.parts]);
  // The files the person sent with their words (`chat.attachments`; a session turn's `<turn>:in` carries them).
  const files = useMemo(
    () =>
      user && CAPABILITIES.chat.attachments
        ? (message.parts ?? []).flatMap((part) => (part.type === 'attachment' ? [part.attachment] : []))
        : [],
    [user, message.parts],
  );
  const feedback: FeedbackButtonsProps | undefined =
    onRate === undefined || user || message.status !== 'complete'
      ? undefined
      : {
          value: message.feedback?.value ?? null,
          reason: message.feedback?.reason ?? null,
          onChange: (value) => {
            onRate(message, value, null);
          },
          onReasonChange: (reason) => {
            onRate(message, 'down', reason);
          },
        };
  // The surface's own More rows (Copy link, Report, the plugins': ./actions/more-items.tsx), where it offers them.
  const more = use(MessageMoreContext);
  const shared = {
    message,
    latest,
    running,
    canFork,
    controls,
    caps,
    ...(feedback === undefined ? {} : { feedback }),
  };
  const actions = streaming ? undefined : more === null ? (
    <ChatMessageActions {...shared} />
  ) : (
    <ChatMessageActionsWithMore {...shared} more={more} />
  );
  // Its wrapper: the glide of a message just arrived, the mark of one a deep link names.
  const wrapper = {
    className: cx(glide && styles['glide'], marked && styles['linked']),
    ...(marked ? { 'aria-current': true } : {}),
  } as const;
  // The supervisor's words, not the person's: a note in the transcript, never "You".
  if (user && message.author?.kind === 'system') {
    return (
      <div {...wrapper}>
        <Callout tone="neutral" icon="info" title={t('chatSurface.message.systemNote')}>
          <Text as="p">{message.content}</Text>
        </Callout>
      </div>
    );
  }
  // The Chat tab's row: the settings' density and timestamps, the quiet bar, and a glide for a message just arrived.
  const look = {
    headingLevel: rows.headingLevel,
    density: rows.density,
    showTimestamp: rows.showTimestamps,
    time: message.createdAt,
    entrance: glide ? ('glide' as const) : ('none' as const),
  };
  if (user) {
    const versions = versionsShown(message, controls);
    return (
      <div {...wrapper}>
        <MessageFrame
          variant="user"
          author={t('chatSurface.message.you')}
          {...look}
          // The version navigator stays in view: it says the words have other versions.
          barVisibility={rows.quietBar && versions === null ? 'quiet' : 'always'}
          {...(actions === undefined ? {} : { actions })}
          {...(files.length === 0 ? {} : { attachments: <MessageFiles files={files} /> })}
          {...(versions === null ? {} : { footer: <MessageVersionSwitch message={message} controls={controls} /> })}
        >
          <Text as="p">{message.content}</Text>
        </MessageFrame>
      </div>
    );
  }
  const failed = !streaming && message.status === 'error';
  const reason = failed ? (message.error?.code ?? turnError?.code ?? null) : null;
  const canRetry = failed && latest && !running;
  // The latest reply's bar, and one that says how it ended, stay in view.
  const quiet = rows.quietBar && !latest && message.status !== 'stopped' && !failed;
  // The output-safety check flagged it: held behind its notice (`none` shows it as it came).
  const flagged =
    CAPABILITIES.moderation.outputSafety && message.safety !== undefined && message.safety.action !== 'none'
      ? message.safety
      : null;
  const reply = <Reply message={message} rowKey={key} whole={whole} />;
  return (
    <div {...wrapper}>
      <MessageFrame
        variant="assistant"
        author={t('chatSurface.message.agent')}
        {...look}
        // One mark per run of replies: one that follows another keeps its column, without a mark of its own.
        mark={continued ? 'space' : latest ? 'brand' : 'ink'}
        busy={streaming}
        markOpens={!wasRunning}
        barVisibility={quiet ? 'quiet' : 'always'}
        {...(actions === undefined ? {} : { actions })}
        footer={
          <>
            {streaming ? status : null}
            {/* The app's own notes (its loop breaker stepped in): its words, never the model's. */}
            {(message.notes ?? []).map((note, at) => (
              <Text key={`note-${String(at)}`} tone="muted" size="sm">
                {t('chatSurface.message.loopNote', { note })}
              </Text>
            ))}
            {followed.map((test) => (
              <Text key={`followed-${test.file}`} tone="muted" size="sm">
                {t('chatSurface.message.testsFollowed', { file: test.file, was: test.was, now: test.now })}
              </Text>
            ))}
            <StoppedNote message={message} />
            {failed ? <Badge tone="danger">{t('chat.message.failed')}</Badge> : null}
            {reason === null ? null : (
              <Text tone="danger" size="sm">
                {t(`errors.code.${reason}`)}
              </Text>
            )}
            {canRetry ? (
              <Button size="sm" variant="secondary" icon="regenerate" onClick={onRetry}>
                {t('chat.message.retry')}
              </Button>
            ) : null}
            {/* Its model could not answer: the accounts held for billing (Resume), and another Claude account. */}
            {canRetry && reason === 'model_unavailable' ? (
              <Stack gap="2" align="start">
                <HeldAccountNote onResumed={onRetry} />
                {sessionId === null ? null : <SwitchAccountAction sessionId={sessionId} />}
              </Stack>
            ) : null}
            {sessionId === null ? null : (
              <MessageCallsLine
                source={{ kind: 'code', sessionId, messageId: message.replyId ?? message.id }}
                live={streaming}
              />
            )}
          </>
        }
      >
        <Stack gap="3">
          {flagged === null ? (
            reply
          ) : (
            <FlaggedReply
              safety={flagged}
              rowKey={key}
              // The surface's Report (its More menu's), on the notice too.
              onReport={more?.report === undefined ? undefined : () => more.report?.(message)}
            >
              {reply}
            </FlaggedReply>
          )}
        </Stack>
      </MessageFrame>
    </div>
  );
});

/** The person's words' versions when there is more than one and the chat can switch them; else null. */
function versionsShown(message: Message, controls: MessageControls): MessageVersions | null {
  const versions = message.versions;
  if (controls.switchVersion === undefined || message.role !== 'user' || versions === undefined) return null;
  return versions.ids.length > 1 ? versions : null;
}

/**
 * The version navigator ‹n/m› of the person's words (chat-ui `BranchNavigator`, the Chat tab's): stepping to another
 * version asks the chat to show it with what followed it (`MessageControls.switchVersion`). Nothing for words with one
 * version, or in a chat that shows none. The row's footer and the phone's timeline both show it.
 */
export function MessageVersionSwitch({
  message,
  controls,
}: {
  readonly message: Message;
  readonly controls: MessageControls;
}) {
  const versions = versionsShown(message, controls);
  if (versions === null) return null;
  return (
    <BranchNavigator
      versions={versions}
      onChange={(index) => {
        const versionId = versions.ids[index];
        if (versionId !== undefined) controls.switchVersion?.(versionId);
      }}
    />
  );
}

/**
 * A stopped reply says so: the Chat tab's Stopped badge, and when an update's restart cut it off, that the person
 * carries on by sending a message (nothing for any other reply). The row's footer and the phone's timeline both show it.
 */
export function StoppedNote({ message }: { readonly message: Message }) {
  const t = useCopy();
  if (message.status !== 'stopped') return null;
  return (
    <>
      <Badge tone="warning">{t('chat.message.stopped')}</Badge>
      {message.error?.code === 'stream_interrupted' ? (
        <Text tone="muted" size="sm">
          {t('chatSurface.message.interruptedByRestart')}
        </Text>
      ) : null}
    </>
  );
}

/**
 * A failed turn with no row of its own to say so (refused before its reply began, a rewind or a fork refused): the
 * chat's note under the conversation, with Retry and, when its model could not answer, the held accounts.
 */
export function TurnErrorNote({
  error,
  running,
  onRetry,
}: {
  readonly error: ApiErrorBody;
  readonly running: boolean;
  readonly onRetry: () => void;
}) {
  const t = useCopy();
  return (
    <Callout tone="danger" icon="warning">
      <Stack gap="2" align="start">
        <Text size="sm">{t('chatSurface.message.turnFailed', { reason: t(`errors.code.${error.code}`) })}</Text>
        {running ? null : (
          <Button size="sm" variant="secondary" icon="regenerate" onClick={onRetry}>
            {t('chatSurface.message.retry')}
          </Button>
        )}
        {running || error.code !== 'model_unavailable' ? null : <HeldAccountNote onResumed={onRetry} />}
      </Stack>
    </Callout>
  );
}
