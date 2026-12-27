/**
 * A Code-tab chat's composer (the project's agent column, a projectless chat, the phone's chat): the one ChatComposer
 * (src/app/chat-surface/composer/ChatComposer.tsx: its draft, keyboard, commands, "/" list, edit bar and send slot),
 * with what only the Code tab has: elements picked in the live preview, shown as chips above the field and sent as a
 * block after the words, and the Code tab's words for an edit ("takes the chat back to before it").
 */
import type { ReactNode, RefObject } from 'react';
import { Chip, Inline, useAnnounce, type ComposerAccent } from '@cuckcode/ui';
import type { CommandInvocation } from '@cuckcode/ui/commands';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import type { ChatCommandHandlers } from '../../../app/chat-surface/composer/commands.ts';
import { ChatComposer } from '../../../app/chat-surface/composer/ChatComposer.tsx';
import type { ChatVoice } from '../../../app/chat-surface/voice/use-chat-voice.ts';
import type { ComposerFiles } from '../../../app/chat-surface/composer/composer-files.tsx';
import type { EditingMessage } from './message-actions/editing-state.ts';
import { referencesBlock, type PreviewReference, type ReferencesBlockWords } from '../state/preview-refs.ts';

interface ComposerAreaProps {
  readonly label: CopyText;
  readonly placeholder: CopyText;
  /** Whose draft this is: `sessionDraftKey` (../state/drafts.ts), the open session's id or its project's new one. */
  readonly draftKey: string;
  /** Text to put in the composer once (a takeover's draft); taken, then cleared on the agent. */
  readonly prefill?: string | null;
  readonly onClearPrefill?: () => void;
  /** Sends the trimmed text (never empty). */
  readonly onSend: (content: string) => void;
  readonly onStop: () => void;
  /** The commands this chat offers besides `/stop` (the one table: a handler given is a command offered). */
  readonly commands?: ChatCommandHandlers;
  /** A host's own commands the table does not run yet (true: it ran). */
  readonly onCommand?: (invocation: CommandInvocation) => boolean;
  readonly running: boolean;
  readonly disabled: boolean;
  /** Sending is possible (a plan's spent meter turns Send off; the field stays editable). Default true. */
  readonly canSend?: boolean;
  readonly options: ReactNode;
  /** Elements picked in the live preview: shown as chips, sent as a block after the text, then cleared. */
  readonly references?: readonly PreviewReference[];
  readonly onRemoveReference?: (id: string) => void;
  readonly onReferencesSent?: () => void;
  /** A message of yours being edited (null: none): the field holds its words until Send or Cancel. */
  readonly editing?: EditingMessage | null;
  readonly onCancelEdit?: () => void;
  /** Sends the edited words (trimmed, never empty) from where the message was. */
  readonly onSaveEdit?: (content: string) => void;
  /** Voice turns (src/app/chat-surface/voice, `useChatVoice`); null or absent: no microphone. */
  readonly voice?: ChatVoice | null;
  /**
   * A chat's files (src/app/chat-surface/composer/composer-files.tsx; a projectless chat, the Chat tab's on sessions):
   * the Add menu, the drop area and chips above the field, and the send waiting for the uploads.
   */
  readonly files?: Pick<ComposerFiles, 'leading' | 'above' | 'on' | 'some' | 'ready' | 'clear'>;
  /** The text field (a host that puts the focus back in it). */
  readonly fieldRef?: RefObject<HTMLTextAreaElement | null>;
  /** The field's outline: which harness answers the chat. */
  readonly accent?: ComposerAccent;
}

/** The one chat composer with the Code tab's preview references. */
export function ComposerArea({
  references = [],
  onRemoveReference,
  onReferencesSent,
  files,
  ...rest
}: ComposerAreaProps) {
  const t = useCopy();
  const words: ReferencesBlockWords = {
    intro: t('code.livePreview.block.intro'),
    heading: (n, page, selector) => t('code.livePreview.block.heading', { n: String(n), page, selector }),
    element: (reference, text) =>
      t('code.livePreview.block.element', {
        tag: reference.tag,
        text: text === '' ? '' : ` "${text}"`,
        width: String(reference.rect.width),
        height: String(reference.rect.height),
        x: String(reference.rect.x),
        y: String(reference.rect.y),
        viewWidth: String(reference.viewport.width),
        viewHeight: String(reference.viewport.height),
      }),
  };
  const editing = rest.editing ?? null;
  const announce = useAnnounce();
  return (
    <ChatComposer
      {...rest}
      editingWords={{
        title: t('code.agent.editing.title'),
        description: t('code.agent.editing.description'),
        cancel: t('code.agent.editing.cancel'),
      }}
      {...(files?.leading === undefined ? {} : { leading: files.leading })}
      {...(files?.on === true && references.length === 0
        ? {
            prepare: {
              ready: files.some,
              // The send waits until every file has uploaded.
              run: (content: string) => {
                if (files.ready) return content;
                announce(t('chat.composer.uploading'));
                return null;
              },
              onSent: files.clear,
            },
          }
        : {})}
      {...(references.length === 0
        ? {}
        : {
            prepare: {
              ready: true,
              run: (content: string) =>
                (content === '' ? t('code.livePreview.refsOnly') : content) + referencesBlock(references, words),
              onSent: () => onReferencesSent?.(),
            },
          })}
      above={
        references.length === 0 || editing !== null ? (
          (files?.above ?? null)
        ) : (
          <Inline gap="1" wrap>
            {references.map((reference) => (
              <Chip
                key={reference.id}
                icon="mention"
                label={`<${reference.tag}> · ${reference.page}`}
                detail={reference.selector}
                removeLabel={t('code.livePreview.removeRef')}
                {...(onRemoveReference === undefined
                  ? {}
                  : {
                      onRemove: () => {
                        onRemoveReference(reference.id);
                      },
                    })}
              />
            ))}
          </Inline>
        )
      }
    />
  );
}
