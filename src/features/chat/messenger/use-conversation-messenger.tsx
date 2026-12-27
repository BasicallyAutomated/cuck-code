/**
 * Everything an open direct, group or channel conversation adds to ConversationView (messenger mode), in one hook so
 * the view keeps one shape for both kinds of conversation:
 *  - the rows' view (MessengerTimelineView) and actions (react, reply, thread, edit, delete, retry, jump to a quote);
 *  - sending through the outbox (and edits of the user's own messages), the composer's extras (placeholder,
 *    mentions, voice, the reply preview, typing);
 *  - the header (the members' avatars and the Members button), the offline banner, the typing line;
 *  - the thread panel (SplitPane beside the conversation on expanded layouts, a Sheet elsewhere) and the members Sheet;
 *  - marking the conversation read while its newest message is in view on a visible page.
 * Inactive (assistant conversations, or the capability off) it returns `null` pieces and does nothing.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Conversation } from '../../../api/contract/index.ts';
import { formatCount, pluralForm, toApiErrorBody } from '../../../app/shell/index.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import {
  AvatarGroup,
  Banner,
  Button,
  IconButton,
  Sheet,
  useAnnounce,
  useConfirm,
  type MentionCandidate,
  type MessageDensity,
  type VoiceRecording,
} from '@cuckcode/ui';
import { TypingIndicator } from '@cuckcode/chat-ui';
import { initialsOf } from '../../../app/shell/account/local-person.ts';
import type { ComposerExtras, ComposerMessenger } from '../composer/Composer.tsx';
import type { ChatRuntime } from '../state/runtime.ts';
import type { FollowStore } from '../state/follow-store.ts';
import type { TimelineIndex, TimelineMembership } from '../state/timeline-index.ts';
import type { ChatTimelineHandle } from '../timeline/ChatTimeline.tsx';
import type { MessengerRowActions } from '../timeline/row-context.ts';
import { authorOf, excerptOf, handleOf } from './reducers.ts';
import type { MessengerTimelineView } from './row-view.ts';
import { ThreadPanel } from './ThreadPanel.tsx';
import { MembersSheet } from './MembersSheet.tsx';
import { useMessengerView, useOffline, useParticipants, useTyping, useTypingSender } from './use-messenger.ts';
import styles from './messenger.module.css';

export interface ConversationMessenger {
  readonly view: MessengerTimelineView | null;
  readonly rowActions: MessengerRowActions | undefined;
  readonly composer: ComposerMessenger | undefined;
  /** Sends (or saves an edit); true when it was taken. */
  readonly send: (text: string, extras: ComposerExtras) => boolean;
  /** The page heading: a channel's "#title", else the record's title. */
  readonly title: CopyText | null;
  readonly headerActions: ReactNode;
  readonly banner: ReactNode;
  readonly typing: ReactNode;
  /** The thread beside the conversation (expanded layouts), or null. */
  readonly sidePanel: ReactNode;
  readonly overlays: ReactNode;
  /** The participants' handles: "@handle" in a message is highlighted for these (MarkdownMentionsContext). */
  readonly mentionHandles: ReadonlySet<string> | null;
}

export interface ConversationMessengerOptions {
  readonly runtime: ChatRuntime;
  readonly conversationId: string;
  readonly record: Conversation | undefined;
  readonly active: boolean;
  readonly index: TimelineIndex;
  readonly membership: TimelineMembership;
  readonly ready: boolean;
  readonly follow: FollowStore;
  readonly timelineRef: RefObject<ChatTimelineHandle | null>;
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
  readonly expanded: boolean;
  /** The compact layout (a phone): the header keeps its room for the title. */
  readonly compact: boolean;
  readonly density: MessageDensity;
  readonly showTimestamps: boolean;
  readonly touch: boolean;
  readonly sendOnEnter: boolean;
}

/** Avatars the header draws before "+N". */
const HEADER_AVATARS = 3;

export function useConversationMessenger(options: ConversationMessengerOptions): ConversationMessenger {
  const {
    runtime,
    conversationId,
    record,
    active,
    index,
    membership,
    ready,
    follow,
    timelineRef,
    composerRef,
    expanded,
    compact,
    density,
    showTimestamps,
    touch,
    sendOnEnter,
  } = options;
  const t = useCopy();
  const announce = useAnnounce();
  const confirm = useConfirm();
  const { platform } = useServices();
  const messenger = active ? runtime.messenger : null;
  const participants = useParticipants(runtime, record, active);
  const view = useMessengerView({
    runtime,
    conversationId,
    record,
    participants,
    index,
    membership,
    ready,
    enabled: active,
  });
  const offline = useOffline(messenger);
  const typingIds = useTyping(messenger, conversationId);
  const typingSender = useTypingSender(runtime, conversationId, active);
  const [reply, setReply] = useState<string | null>(null);
  const [threadKey, setThreadKey] = useState<string | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const meId = view?.meId ?? null;

  const failed = useCallback(
    (error: unknown) => {
      announce(
        t('chat.messenger.announce.failed', { reason: t(`errors.code.${toApiErrorBody(error).code}`) }),
        'assertive',
      );
    },
    [announce, t],
  );

  // ── marking read: the newest message is in view, on a visible page ────────────────────────────────
  useEffect(() => {
    if (!messenger || !ready || record === undefined) return undefined;
    const check = (): void => {
      if (document.visibilityState !== 'visible' || !follow.isSticky()) return;
      for (let at = index.ids.length - 1; at >= 0; at -= 1) {
        const key = index.ids[at];
        const message = key === undefined ? undefined : index.get(key)?.message;
        if (!message || message.id === message.clientMessageId) continue;
        if (record.lastReadMessageId === message.id && record.unreadCount === 0) return;
        void messenger.markRead(conversationId, message.id);
        return;
      }
    };
    check();
    const offFollow = follow.subscribe(check);
    document.addEventListener('visibilitychange', check);
    return () => {
      offFollow();
      document.removeEventListener('visibilitychange', check);
    };
  }, [messenger, ready, record, follow, index, membership, conversationId]);

  // ── rows ─────────────────────────────────────────────────────────────────────────────────────────
  const rowActions = useMemo<MessengerRowActions | undefined>(() => {
    if (!messenger) return undefined;
    const messageOf = (slot: string) => index.get(slot)?.message;
    return {
      react: (slot, emoji, reacted) => {
        const message = messageOf(slot);
        if (message) messenger.react(conversationId, message.id, emoji, reacted).catch(failed);
      },
      reply: (slot) => {
        setReply(slot);
        composerRef.current?.focus();
      },
      openThread: (slot) => {
        setThreadKey(slot);
      },
      edit: (slot) => {
        const message = messageOf(slot);
        if (!message) return;
        runtime.ui.store.getState().setEditing(conversationId, { slot, text: message.content });
        composerRef.current?.focus();
      },
      remove: (slot) => {
        const message = messageOf(slot);
        if (!message) return;
        void confirm({
          title: t('chat.messenger.remove.title'),
          description: t('chat.messenger.remove.description'),
          confirmLabel: t('chat.messenger.remove.confirm'),
          tone: 'danger',
        }).then((yes) => {
          if (!yes) return;
          messenger.remove(conversationId, message.id).then(() => {
            announce(t('chat.messenger.announce.deleted'));
          }, failed);
        });
      },
      retrySend: (slot) => {
        messenger.outbox.retry(slot);
      },
      jumpTo: (messageId) => {
        const slot = index.slotOf(messageId);
        if (slot !== undefined) timelineRef.current?.reveal(slot);
      },
    };
  }, [messenger, index, conversationId, failed, composerRef, runtime, confirm, t, announce, timelineRef]);

  // ── sending ──────────────────────────────────────────────────────────────────────────────────────
  const send = useCallback(
    (text: string, extras: ComposerExtras): boolean => {
      if (!messenger) return false;
      const { editing, setEditing } = runtime.ui.store.getState();
      const slot = editing[conversationId];
      typingSender.stop();
      if (slot !== undefined) {
        const message = index.get(slot)?.message;
        setEditing(conversationId, null);
        if (message) {
          messenger.edit(conversationId, message.id, text).then(() => {
            announce(t('chat.messenger.announce.edited'));
          }, failed);
        }
        return true;
      }
      const quoted = reply === null ? undefined : index.get(reply)?.message.id;
      const key = messenger.post(conversationId, {
        content: text,
        ...(quoted === undefined ? {} : { replyToId: quoted }),
        ...(extras.attachments.length > 0 ? { attachments: extras.attachments } : {}),
      });
      if (key === null) return false;
      setReply(null);
      timelineRef.current?.follow();
      return true;
    },
    [messenger, runtime, conversationId, typingSender, index, reply, timelineRef, announce, t, failed],
  );

  const sendVoice = useCallback(
    (recording: VoiceRecording) => {
      if (!messenger) return;
      const key = messenger.post(conversationId, { content: '', recording });
      if (key !== null) timelineRef.current?.follow();
    },
    [messenger, conversationId, timelineRef],
  );

  // ── the composer's extras ────────────────────────────────────────────────────────────────────────
  const mentions = useMemo<readonly MentionCandidate[]>(
    () =>
      CAPABILITIES.messaging.mentions
        ? participants
            .filter((person) => person.id !== meId)
            .map((person) => ({
              id: person.id,
              name: person.displayName,
              handle: handleOf(person.displayName),
              initials: initialsOf(person.displayName),
            }))
        : [],
    [participants, meId],
  );
  // Everyone in the conversation, the user too: a message may mention any of them.
  const mentionHandles = useMemo<ReadonlySet<string> | null>(
    () =>
      CAPABILITIES.messaging.mentions && active
        ? new Set(participants.map((person) => handleOf(person.displayName)))
        : null,
    [participants, active],
  );
  const replying = reply === null ? undefined : index.get(reply)?.message;
  const replyAuthor = replying === undefined ? undefined : authorOf(replying, meId);
  const voice = CAPABILITIES.messaging.voiceNotes ? platform.voiceRecorder : undefined;
  const composer = useMemo<ComposerMessenger | undefined>(() => {
    if (!active || record === undefined) return undefined;
    return {
      placeholder:
        record.kind === 'channel'
          ? t('chat.messenger.composer.channelPlaceholder', { title: record.title })
          : t('chat.messenger.composer.placeholder', { title: record.title }),
      mentions,
      ...(voice === undefined ? {} : { voice, onVoice: sendVoice }),
      reply:
        replying === undefined
          ? null
          : {
              author:
                replyAuthor === meId
                  ? t('chat.message.you')
                  : (participants.find((person) => person.id === replyAuthor)?.displayName ??
                    t('chat.messenger.someone')),
              excerpt: excerptOf(replying.content),
            },
      onCancelReply: () => {
        setReply(null);
      },
      onTyped: typingSender.typed,
    };
  }, [active, record, t, mentions, voice, sendVoice, replying, replyAuthor, meId, participants, typingSender.typed]);

  // ── header, banner, typing ───────────────────────────────────────────────────────────────────────
  const others = participants.filter((person) => person.id !== meId);
  const title: CopyText | null =
    !active || record === undefined
      ? null
      : record.kind === 'channel'
        ? t('chat.messenger.channel', { title: record.title })
        : t('chat.thread.title', { title: record.title });
  const count = participants.length;
  const membersLabel =
    pluralForm(count) === 'one'
      ? t('chat.messenger.header.membersCount.one', { count: formatCount(count) })
      : t('chat.messenger.header.membersCount.other', { count: formatCount(count) });
  const openMembers = (): void => {
    setMembersOpen(true);
  };
  const headerActions = active ? (
    <span className={styles['header-actions']}>
      <span className={styles['header-avatars']}>
        <AvatarGroup
          size="sm"
          max={HEADER_AVATARS}
          label={t('chat.messenger.header.members')}
          people={others.map((person) => ({
            id: person.id,
            label: t('chat.messenger.name', { name: person.displayName }),
            ...(person.kind === 'assistant'
              ? { icon: 'assistant' as const, tone: 'accent' as const }
              : { initials: initialsOf(person.displayName) }),
          }))}
        />
      </span>
      {compact ? (
        // A phone's header has room for the title first: the members are one icon away.
        <IconButton icon="routePeople" label={membersLabel} onClick={openMembers} />
      ) : (
        <Button size="sm" variant="ghost" icon="routePeople" onClick={openMembers}>
          {membersLabel}
        </Button>
      )}
    </span>
  ) : null;

  const banner =
    active && offline ? (
      <div className={styles['banner']}>
        <Banner preset="offline" description={t('chat.messenger.offline')} announce />
      </div>
    ) : null;

  const typingNames = typingIds.flatMap((personId) => {
    const person = participants.find((candidate) => candidate.id === personId);
    return person ? [person.displayName] : [];
  });
  const typing =
    active && CAPABILITIES.messaging.typing ? (
      <div className={styles['typing']}>
        <TypingIndicator people={typingNames} />
      </div>
    ) : null;

  // ── the thread and the members ───────────────────────────────────────────────────────────────────
  const closeThread = useCallback(() => {
    setThreadKey(null);
    composerRef.current?.focus();
  }, [composerRef]);
  const threadRoot = active && CAPABILITIES.messaging.threads ? threadKey : null;
  const threadOpen = threadRoot !== null && view !== null;
  const panel = (framed: boolean) =>
    threadRoot !== null && view !== null ? (
      <ThreadPanel
        key={threadRoot}
        conversationId={conversationId}
        rootKey={threadRoot}
        index={index}
        view={view}
        mentions={mentions}
        density={density}
        showTimestamps={showTimestamps}
        touch={touch}
        sendOnEnter={sendOnEnter}
        framed={framed}
        onClose={closeThread}
      />
    ) : null;

  const overlays = active ? (
    <>
      <MembersSheet open={membersOpen} onOpenChange={setMembersOpen} people={participants} meId={meId} />
      {expanded ? null : (
        <Sheet
          open={threadOpen}
          onOpenChange={(open) => {
            if (!open) closeThread();
          }}
          title={t('chat.messenger.thread.title')}
        >
          {panel(false)}
        </Sheet>
      )}
    </>
  ) : null;

  return {
    view,
    rowActions,
    composer,
    send,
    title,
    headerActions,
    banner,
    typing,
    sidePanel: expanded ? panel(true) : null,
    overlays,
    mentionHandles,
  };
}
