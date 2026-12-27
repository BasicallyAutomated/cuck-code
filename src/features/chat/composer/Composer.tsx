/**
 * Composer — the messenger's message field and its action bar (a direct, group or channel conversation, and a thread's
 * replies). The Chat tab's other composer is New chat's, the session composer (./NewChatComposer.tsx: the one chat
 * composer line every chat on sessions writes in); an open assistant chat is the one chat's surface. Nothing streams
 * here: a post goes through the outbox.
 *
 *  - Auto-growing TextArea (UI library) with the conversation's draft (persisted per conversation).
 *  - Enter: on desktop with "Send on Enter" (Settings → General, default on) Enter sends and Shift+Enter
 *    inserts a newline; on touch devices Enter always inserts a newline (`enterkeyhint="enter"`) and the Send
 *    button sends. Keys that belong to an input method never send (IME guard: isComposing, keyCode 229, and
 *    a composition flag for WebKit's late keydown).
 *  - Add (`attachments`): a menu — Files from this device (the picker opens at once) and, on touch devices, Take a
 *    photo. Files dragged over the composer show the drop area. Picked files upload at once and wait above the text
 *    as AttachmentChips (progress, Retry, Remove), inside the composer card; Send waits until they have uploaded.
 *  - The field names the conversation; "@" suggests its participants (MentionSuggest, `messaging.mentions`); a reply
 *    shows its ReplyPreview above the field; while the box is empty the send slot is a microphone that records a voice
 *    message (VoiceRecorder over the platform's recorder, `messaging.voiceNotes`); typing is reported (`onTyped`,
 *    throttled by the caller).
 *  - editing: in edit mode (`editing`) a bar above the field says so (with Cancel), the field holds the message
 *    being edited and Send sends the edit.
 *  - `chat.richComposer`: the rich editor in place of the plain text (markdown out).
 *
 * Layout: one ComposerField (UI library) — a pill with Add, the text and, at its end, the round accent Send; it becomes
 * a rounded card once the text wraps, its controls by the last line. It is docked under the timeline.
 *
 * Re-render budget: the composer re-renders on typing (its own draft), never for another row.
 */
import { memo, useCallback, useEffect, useMemo, useState, type KeyboardEvent, type RefObject } from 'react';
import { useStore } from 'zustand';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Attachment } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { useRenderProbe } from '../../../dev/probes.ts';
import { createCompositionTracker, isImeComposing } from '../../../lib/ime.ts';
import {
  ComposerField,
  ComposerSendSlot,
  IconButton,
  MentionSuggest,
  TourAnchor,
  applyMention,
  findMentionQuery,
  useAnnounce,
  useCaretAnchor,
  useMentionSuggest,
  type MentionCandidate,
  type MentionQuery,
  type VoiceRecorderAdapter,
  type VoiceRecording,
} from '@cuckcode/ui';
import { EditingBar, ReplyPreview, VoiceRecorder } from '@cuckcode/chat-ui';
import { useLayoutClass } from '../../../app/shell/layout.ts';
import type { ChatUiStore } from '../state/ui-store.ts';
import { useComposerFiles } from '../../../app/chat-surface/composer/composer-files.tsx';
import styles from './composer.module.css';
import { RichComposerEditor } from './RichComposerEditor.tsx';
import { useComposerPluginTarget } from '../plugins.ts';

/** What goes with the text (each piece only when its capability is on). */
export interface ComposerExtras {
  /** Uploaded files (`CAPABILITIES.chat.attachments`). */
  readonly attachments: readonly Attachment[];
}

/** The messenger's extras (a direct, group or channel conversation; absent while it loads). */
export interface ComposerMessenger {
  /** The field's placeholder ("Message #general"). */
  readonly placeholder: CopyText;
  /** Who "@" suggests (the participants, without the user); empty: no suggestions. */
  readonly mentions: readonly MentionCandidate[];
  /** A new voice recording session; absent: no microphone button. */
  readonly voice?: () => VoiceRecorderAdapter;
  readonly onVoice?: (recording: VoiceRecording) => void;
  /** The message being replied to (its preview sits above the field). */
  readonly reply?: { readonly author: string; readonly excerpt: string } | null;
  readonly onCancelReply?: () => void;
  /** The user typed (the caller reports typing, throttled). */
  readonly onTyped?: () => void;
}

export interface ComposerProps {
  /** Draft slot: the conversation id (or its edit's, or a thread's). */
  readonly draftKey: string;
  readonly store: ChatUiStore;
  /** Sending is possible (history loaded, nothing being created). */
  readonly canSend: boolean;
  /** Desktop keyboard semantics (Enter sends) vs touch (Enter = newline). */
  readonly touch: boolean;
  /** Settings → General → Send on Enter (desktop only). */
  readonly sendOnEnter: boolean;
  /** Sends `text`; resolves true when it was accepted (the draft and the files are then cleared). */
  readonly onSend: (text: string, extras: ComposerExtras) => boolean | Promise<boolean>;
  /** The conversation files upload for. */
  readonly conversationId?: string;
  /** Edit mode: the field holds a sent message being edited (no attachments); Cancel (`onCancelEdit`) leaves it. */
  readonly editing?: boolean;
  readonly onCancelEdit?: () => void;
  /** aria-keyshortcuts of the field (the focus-composer shortcut). */
  readonly fieldShortcuts?: string;
  readonly textAreaRef: RefObject<HTMLTextAreaElement | null>;
  readonly actionRef: RefObject<HTMLButtonElement | null>;
  /** The messenger's extras: see ComposerMessenger. */
  readonly messenger?: ComposerMessenger;
  /** The field's name (default "Message"; the thread panel's says "Reply in thread"). */
  readonly label?: CopyText;
}

/** Most mention suggestions shown at once. */
const MAX_MENTIONS = 8;

/** Memoized: the conversation view re-renders for many reasons (rows, records); the composer only for its props. */
export const Composer = memo(function Composer(props: ComposerProps) {
  useRenderProbe('chat.composer');
  return <MessengerComposer {...props} />;
});

/** Nothing streams under this composer (see the file header). */
const noStop = (): void => undefined;

function MessengerComposer({
  draftKey,
  store,
  canSend,
  touch,
  sendOnEnter,
  onSend,
  conversationId,
  editing = false,
  onCancelEdit,
  fieldShortcuts,
  textAreaRef,
  actionRef,
  messenger,
  label,
}: ComposerProps) {
  const t = useCopy();
  // On the compact layout the long placeholder would wrap the one-line composer into a card.
  const placeholder =
    useLayoutClass() === 'compact' ? t('chat.composer.placeholderShort') : t('chat.composer.placeholder');
  const draft = useStore(store, (state) => state.drafts[draftKey] ?? '');
  const setDraft = useStore(store, (state) => state.setDraft);
  const [composition] = useState(createCompositionTracker);
  const [sending, setSending] = useState(false);
  const announce = useAnnounce();
  // Its files (`chat.attachments`): the shared composer's Add menu, drop area and chips.
  const { zoneRef, ...files } = useComposerFiles({
    conversationId,
    touch,
    editing,
    onAttachLocked: undefined,
    focus: () => textAreaRef.current?.focus(),
  });
  const enterSends = sendOnEnter && !touch;
  const empty = draft.trim() === '';
  // A plugin with `composer.write` appends to this draft (plugins.runtime); it never sends.
  useComposerPluginTarget(
    useCallback(
      (text: string) => {
        const current = store.getState().drafts[draftKey] ?? '';
        setDraft(draftKey, current === '' ? text : `${current}\n${text}`);
      },
      [store, draftKey, setDraft],
    ),
  );
  // ── mentions and voice notes ──────────────────────────────────────────────────────────────
  const [mention, setMention] = useState<MentionQuery | null>(null);
  const [recorder, setRecorder] = useState<VoiceRecorderAdapter | null>(null);
  const caret = useCaretAnchor(textAreaRef);
  const people = messenger?.mentions;
  const candidates = useMemo(() => {
    if (mention === null || people === undefined) return [];
    const query = mention.query.toLocaleLowerCase();
    return people
      .filter((person) => person.handle.startsWith(query) || person.name.toLocaleLowerCase().includes(query))
      .slice(0, MAX_MENTIONS);
  }, [mention, people]);
  const mentioning = mention !== null && candidates.length > 0;
  const pickMention = (candidate: MentionCandidate): void => {
    if (mention === null) return;
    const next = applyMention(draft, mention, candidate.handle);
    setDraft(draftKey, next.text);
    setMention(null);
    requestAnimationFrame(() => {
      textAreaRef.current?.setSelectionRange(next.caret, next.caret);
    });
  };
  const suggest = useMentionSuggest({
    open: mentioning,
    candidates,
    onSelect: pickMention,
    onClose: () => {
      setMention(null);
    },
  });

  useEffect(
    () => () => {
      composition.dispose();
    },
    [composition],
  );

  const submit = (): void => {
    if (empty || !canSend || sending) return;
    if (files.on && !files.ready) {
      announce(t('chat.composer.uploading'));
      return;
    }
    const text = draft;
    const result = onSend(text, { attachments: files.on ? files.attachments : [] });
    if (typeof result === 'boolean') {
      if (result) {
        setDraft(draftKey, '');
        files.clear();
      }
      return;
    }
    setSending(true);
    void result.then(
      (accepted) => {
        setSending(false);
        if (accepted) files.clear();
        // Only if the user has not typed something new meanwhile.
        if (accepted && store.getState().drafts[draftKey] === text) setDraft(draftKey, '');
      },
      () => {
        setSending(false);
      },
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (suggest.onKeyDown(event)) return;
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!enterSends || isImeComposing(event, composition.ref)) return;
    event.preventDefault();
    submit();
  };

  const voiceNote =
    CAPABILITIES.messaging.voiceNotes && messenger?.voice !== undefined && !editing && (empty || recorder !== null);

  return (
    <div ref={zoneRef} className={styles['composer']}>
      <div className={styles['inner']}>
        {!editing ? null : (
          <EditingBar
            title={t('chat.messenger.composer.editing.title')}
            description={t('chat.messenger.composer.editing.description')}
            cancelLabel={t('chat.composer.editing.cancel')}
            onCancel={() => onCancelEdit?.()}
          />
        )}
        {CAPABILITIES.messaging.enabled && messenger?.reply != null && !editing ? (
          <ReplyPreview
            author={messenger.reply.author}
            excerpt={messenger.reply.excerpt}
            onCancel={() => {
              messenger.onCancelReply?.();
              textAreaRef.current?.focus();
            }}
          />
        ) : null}
        {CAPABILITIES.messaging.voiceNotes && recorder !== null && messenger?.onVoice !== undefined ? (
          <VoiceRecorder
            adapter={recorder}
            onRecorded={(recording) => {
              setRecorder(null);
              messenger.onVoice?.(recording);
              textAreaRef.current?.focus();
            }}
            onCancel={() => {
              setRecorder(null);
              textAreaRef.current?.focus();
            }}
          />
        ) : null}
        {files.above}
        <TourAnchor id="chat.composer">
          <ComposerField
            ref={textAreaRef}
            label={label ?? t('chat.composer.label')}
            placeholder={messenger?.placeholder ?? placeholder}
            {...(CAPABILITIES.chat.richComposer
              ? {
                  editor: (
                    <RichComposerEditor
                      label={label ?? t('chat.composer.label')}
                      placeholder={messenger?.placeholder ?? placeholder}
                      value={draft}
                      onChange={(value) => {
                        setDraft(draftKey, value);
                        messenger?.onTyped?.();
                      }}
                      {...(enterSends ? { onSubmit: submit } : {})}
                      {...(CAPABILITIES.messaging.mentions && messenger !== undefined && messenger.mentions.length > 0
                        ? { mentions: messenger.mentions }
                        : {})}
                      textAreaRef={textAreaRef}
                    />
                  ),
                }
              : {})}
            value={draft}
            onChange={(value) => {
              setDraft(draftKey, value);
              if (messenger === undefined) return;
              messenger.onTyped?.();
              if (messenger.mentions.length > 0) {
                setMention(findMentionQuery(value, textAreaRef.current?.selectionEnd ?? value.length));
              }
            }}
            {...suggest.fieldProps}
            onKeyDown={onKeyDown}
            onCompositionStart={composition.onCompositionStart}
            onCompositionEnd={composition.onCompositionEnd}
            enterKeyHint={enterSends ? 'send' : 'enter'}
            {...(fieldShortcuts === undefined || fieldShortcuts === '' ? {} : { 'aria-keyshortcuts': fieldShortcuts })}
            {...(files.leading === undefined ? {} : { leading: files.leading })}
            actions={
              voiceNote ? (
                <IconButton
                  icon="mic"
                  variant="primary"
                  label={t('chat.messenger.voice.record')}
                  pressed={recorder !== null}
                  onClick={() => {
                    setRecorder((current) => (current === null ? (messenger.voice?.() ?? null) : null));
                  }}
                />
              ) : (
                <ComposerSendSlot
                  actionRef={actionRef}
                  running={false}
                  canSend={!empty && canSend && !sending}
                  onSend={submit}
                  onStop={noStop}
                  sendLabel={editing ? t('chat.messenger.composer.editing.send') : t('ui.chat.sendSlot.send')}
                  stopLabel={t('ui.chat.sendSlot.stop')}
                  enterSends={enterSends}
                />
              )
            }
          />
        </TourAnchor>
        {CAPABILITIES.messaging.mentions && messenger !== undefined && mention !== null ? (
          <MentionSuggest
            open={mentioning}
            candidates={candidates}
            activeIndex={suggest.activeIndex}
            listId={suggest.listId}
            onSelect={pickMention}
            onClose={() => {
              setMention(null);
            }}
            anchor={caret}
          />
        ) : null}
      </div>
    </div>
  );
}
