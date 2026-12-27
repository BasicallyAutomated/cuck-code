/**
 * New chat's composer (/chat): the session composer every chat on sessions writes in (the one ChatComposer,
 * src/app/chat-surface/composer/ChatComposer.tsx: its line, keyboard, "/" list of commands and saved prompts and send
 * slot), with what New chat adds before the chat exists: its files (src/app/chat-surface/composer/composer-files.tsx,
 * uploaded with no chat yet), its options (./ComposerOptions.tsx: the model, memory, connectors and knowledge bases
 * held for the chat, voice mode), a limit notice, the plan lock, and the rich editor in the line when
 * `chat.richComposer` is on. Its draft is the one store's under `chat:<NEW_CHAT_DRAFT>` (the UI store's slice reads
 * through it). Nothing streams here: Send starts a chat on sessions, whose own surface stops what runs there. The Chat
 * tab's own Composer (./Composer.tsx) is the messenger's only.
 */
import { useCallback, type ReactNode, type RefObject } from 'react';
import { useStore } from 'zustand';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { ChatComposer } from '../../../app/chat-surface/composer/ChatComposer.tsx';
import { useComposerFiles } from '../../../app/chat-surface/composer/composer-files.tsx';
import { cx } from '../../../app/markdown/props.ts';
import { useLayoutClass } from '../../../app/shell/layout.ts';
import { useCopy } from '../../../copy/index.ts';
import { TourAnchor, useAnnounce } from '@cuckcode/ui';
import { chatDraftKey, NEW_CHAT_DRAFT, type ChatUiStore } from '../state/ui-store.ts';
import { useComposerPluginTarget } from '../plugins.ts';
import type { ComposerExtras } from './Composer.tsx';
import { RichComposerEditor } from './RichComposerEditor.tsx';
import styles from './composer.module.css';

export interface NewChatComposerProps {
  /** The Chat tab's UI store (its drafts slice reads through the one draft store). */
  readonly store: ChatUiStore;
  /** Sending is possible (nothing being started, a plan's limit not spent); the field stays editable. */
  readonly canSend: boolean;
  /** Touch: Enter is a newline and the Send button sends. */
  readonly touch: boolean;
  /** Settings › General › Send on Enter (desktop only). */
  readonly sendOnEnter: boolean;
  /** Starts the chat with `text`; resolves true when it was taken (the draft and the files are then cleared). */
  readonly onSend: (text: string, extras: ComposerExtras) => boolean | Promise<boolean>;
  /** The one chat's options menu over the held choices (./NewChatOptions.tsx); absent: none. */
  readonly options?: ReactNode;
  /** Above the field: a usage limit's notice. */
  readonly notice?: ReactNode;
  /** The plan has no files in chat: Add stays, named so, and opens this (the plans) instead of the picker. */
  readonly onAttachLocked?: () => void;
  /** aria-keyshortcuts of the field (the focus-composer shortcut). */
  readonly fieldShortcuts?: string;
  readonly textAreaRef: RefObject<HTMLTextAreaElement | null>;
  readonly actionRef: RefObject<HTMLButtonElement | null>;
}

/** Nothing streams under New chat: its send starts a chat on sessions (its own surface stops what runs there). */
const noStop = (): void => undefined;

export function NewChatComposer({
  store,
  canSend,
  touch,
  sendOnEnter,
  onSend,
  options,
  notice,
  onAttachLocked,
  fieldShortcuts,
  textAreaRef,
  actionRef,
}: NewChatComposerProps) {
  const t = useCopy();
  const announce = useAnnounce();
  // On the compact layout the long placeholder would wrap the one-line composer into a card.
  const placeholder =
    useLayoutClass() === 'compact' ? t('chat.composer.placeholderShort') : t('chat.composer.placeholder');
  const label = t('chat.composer.label');
  const setDraft = useStore(store, (state) => state.setDraft);
  const { zoneRef, ...files } = useComposerFiles({
    conversationId: undefined,
    touch,
    editing: false,
    onAttachLocked,
    focus: () => textAreaRef.current?.focus(),
  });
  // A plugin with `composer.write` appends to this draft (plugins.runtime); it never sends.
  useComposerPluginTarget(
    useCallback(
      (text: string) => {
        const current = store.getState().drafts[NEW_CHAT_DRAFT] ?? '';
        setDraft(NEW_CHAT_DRAFT, current === '' ? text : `${current}\n${text}`);
      },
      [store, setDraft],
    ),
  );
  const prepare = files.on
    ? {
        ready: files.some,
        run: (words: string) => {
          if (files.ready) return words;
          announce(t('chat.composer.uploading'));
          return null;
        },
        onSent: files.clear,
      }
    : undefined;

  return (
    <div ref={zoneRef} className={cx(styles['composer'], styles['welcome'])}>
      <div className={styles['inner']}>
        <TourAnchor id="chat.composer">
          <ChatComposer
            label={label}
            placeholder={placeholder}
            draftKey={chatDraftKey(NEW_CHAT_DRAFT)}
            onSend={(content) => onSend(content, { attachments: files.on ? files.attachments : [] })}
            onStop={noStop}
            running={false}
            disabled={false}
            canSend={canSend}
            enterSends={sendOnEnter && !touch}
            options={options ?? null}
            leading={files.leading}
            above={
              <>
                {notice ?? null}
                {files.above}
              </>
            }
            {...(prepare === undefined ? {} : { prepare })}
            {...(CAPABILITIES.chat.richComposer
              ? {
                  // Its words stay markdown, so what is sent is the same as the plain field's.
                  editor: (field) => (
                    <RichComposerEditor label={label} placeholder={placeholder} {...field} textAreaRef={textAreaRef} />
                  ),
                }
              : {})}
            {...(fieldShortcuts === undefined ? {} : { fieldShortcuts })}
            fieldRef={textAreaRef}
            actionRef={actionRef}
          />
        </TourAnchor>
      </div>
    </div>
  );
}
