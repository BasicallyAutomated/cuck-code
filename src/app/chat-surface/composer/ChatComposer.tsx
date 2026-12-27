/**
 * ChatComposer — THE chat composer (one-chat step 9): one line (A2.40: Add · the text · Options · the send slot) over
 * its own draft, for every chat that talks to an agent: the Code tab's agent column, its projectless chats and phone
 * (src/features/code/views/ComposerArea.tsx adds their preview references), and the Chat tab's assistant chats
 * (src/features/chat/composer/Composer.tsx adds its files, options and plan). A keystroke re-renders this, never the
 * transcript above it.
 *
 *  - The draft is the one store's (./drafts.ts, by `draftKey`): switching chats and back, or a reload, keeps it.
 *  - Edit (`editing`): the field holds the message's words, the EditingBar above says what Send does there
 *    (`editingWords`) with Cancel, and Send hands the edited words to `onSaveEdit`; the draft waits, untouched.
 *  - Keyboard (./keyboard.ts): Enter sends only on a desktop with Send on Enter on; Escape stops a running reply from
 *    anywhere in the chat; Ctrl/⌘ + . opens the options.
 *  - Commands (./commands.ts) and "/" (./slash-menu.tsx): `/stop` always, what `commands` offers, saved prompts.
 *  - Mid-turn (`midTurn`, default on): a message still goes while the agent works (the send slot's Send now).
 *  - Capability slots, each absent unless the chat has it (nothing drawn, nothing fetched): `leading` (the Add menu),
 *    `above` (a limit notice, the drop area, files or references waiting to go), `editor` (the rich editor), and
 *    `prepare` (what goes out with the words: a references block; null holds the send, files still uploading), and
 *    `voice` (../voice: the microphone after the options, the voice bar above the field; not while editing).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { AgentComposer, type ComposerAccent } from '@cuckcode/ui';
import { EditingBar } from '@cuckcode/chat-ui';
import type { CommandInvocation } from '@cuckcode/ui/commands';
import type { CopyText } from '../../../copy/index.ts';
import { useRenderProbe } from '../../../dev/probes.ts';
import type { EditingMessage } from '../actions/index.ts';
import { offeredCommands, useChatCommands, type ChatCommandHandlers } from './commands.ts';
import { draftOf, useDraft } from './drafts.ts';
import { useChatStopShortcut, useEnterSends } from './keyboard.ts';
import { useSlashMenu } from './slash-menu.tsx';
import { ChatVoiceBar, ChatVoiceMic } from '../voice/ChatVoice.tsx';
import type { ChatVoice } from '../voice/use-chat-voice.ts';

export interface ChatComposerProps {
  readonly label: CopyText;
  readonly placeholder: CopyText;
  /** Whose draft this is, in the one draft store (./drafts.ts). */
  readonly draftKey: string;
  /** Text to put in the composer once (a takeover's draft); taken, then `onClearPrefill`. */
  readonly prefill?: string | null;
  readonly onClearPrefill?: () => void;
  /**
   * Sends the trimmed words (with what `prepare` added). The draft clears once it is taken: at once, or when the promise
   * says true (and only if nothing new was typed meanwhile); false keeps it.
   */
  readonly onSend: ((content: string) => void) | ((content: string) => boolean | Promise<boolean>);
  readonly onStop: () => void;
  /** The commands this chat offers besides `/stop` (a handler given is a command offered). */
  readonly commands?: ChatCommandHandlers;
  /** A host's own commands the table does not run (true: it ran). */
  readonly onCommand?: (invocation: CommandInvocation) => boolean;
  readonly running: boolean;
  readonly disabled: boolean;
  /** While a reply runs a message still goes (a steer). Default true. */
  readonly midTurn?: boolean;
  /** The options menu (AgentOptions, or the Chat tab's ComposerOptions). */
  readonly options: ReactNode;
  /** A message of yours being edited (null: none): the field holds its words until Send or Cancel. */
  readonly editing?: EditingMessage | null;
  /** The edit bar's words: what an edit does in this chat. */
  readonly editingWords?: { readonly title: CopyText; readonly description: CopyText; readonly cancel: CopyText };
  readonly onCancelEdit?: () => void;
  /** Sends the edited words (trimmed, never empty) from where the message was. */
  readonly onSaveEdit?: (content: string) => void;
  /** Before the text: the Add menu. */
  readonly leading?: ReactNode;
  /** Above the field (and the edit bar): a limit notice, the drop area, what waits to be sent. */
  readonly above?: ReactNode;
  /** A rich editor in place of the plain text, over the same words (`ComposerEditorField`). */
  readonly editor?: (field: ComposerEditorField) => ReactNode;
  /**
   * What goes out for the trimmed words: the words with what the chat adds (a references block), or null to hold the
   * send (files still uploading). `ready` says there is something to send even with no words. Absent: the words.
   */
  readonly prepare?: {
    readonly ready: boolean;
    readonly run: (words: string) => string | null;
    readonly onSent: () => void;
  };
  /** The send and stop buttons' names (default: every chat's). */
  readonly sendLabel?: CopyText;
  readonly stopLabel?: CopyText;
  /** The send button's name while editing (default: the send slot's). */
  readonly editSendLabel?: CopyText;
  /** The field's aria-keyshortcuts (the focus-composer shortcut). */
  readonly fieldShortcuts?: string;
  /** The field's outline colour: which harness answers the chat (../../code/harness/harnesses.ts › harnessAccent). */
  readonly accent?: ComposerAccent;
  /** Sending is possible now (the chat ready; a plan's limit not spent). Default true; the field stays editable. */
  readonly canSend?: boolean;
  /** Enter sends: default the person's setting on this device (./keyboard.ts › useEnterSends). */
  readonly enterSends?: boolean;
  /** The send slot's button (focus return). */
  readonly actionRef?: Ref<HTMLButtonElement>;
  /** The field's element (the host focuses it); default: its own. */
  readonly fieldRef?: RefObject<HTMLTextAreaElement | null>;
  /** Voice turns (`useChatVoice`, capability `media.sessionVoice`); null or absent: no microphone. */
  readonly voice?: ChatVoice | null;
}

/** What a rich editor in the composer works on: the words shown, their change, and Send (Enter, where it sends). */
export interface ComposerEditorField {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Sends as the send slot does; absent where Enter does not send (touch, or Send on Enter off). */
  readonly onSubmit?: () => void;
}

export function ChatComposer({
  label,
  placeholder,
  draftKey,
  prefill = null,
  onClearPrefill,
  onSend,
  onStop,
  commands,
  onCommand,
  running,
  disabled,
  midTurn = true,
  options,
  editing = null,
  editingWords,
  onCancelEdit,
  onSaveEdit,
  leading,
  above,
  editor,
  prepare,
  editSendLabel,
  fieldShortcuts,
  accent,
  fieldRef,
  voice = null,
  canSend = true,
  sendLabel,
  stopLabel,
  enterSends: enterSendsGiven,
  actionRef,
}: ChatComposerProps) {
  useRenderProbe('chatSurface.composer');
  const [draft, setDraft] = useDraft(draftKey);
  // The edited words, apart from the draft; a new message to edit starts from its words (set while rendering).
  const [edit, setEdit] = useState<{ readonly messageId: string; readonly text: string } | null>(null);
  if ((edit?.messageId ?? null) !== (editing?.messageId ?? null))
    setEdit(editing === null ? null : { messageId: editing.messageId, text: editing.content });
  const ownField = useRef<HTMLTextAreaElement>(null);
  const field = fieldRef ?? ownField;
  const enterSendsHere = useEnterSends();
  const enterSends = enterSendsGiven ?? enterSendsHere;
  const [sending, setSending] = useState(false);
  useChatStopShortcut(field, running, onStop);
  const text = edit === null ? draft : edit.text;
  const write = (next: string): void => {
    if (edit === null) setDraft(next);
    else setEdit({ ...edit, text: next });
  };
  // "/" lists the commands this chat offers and the saved prompts (decision D3); `/prompt <title>` puts one in.
  const offered = useMemo(
    () => offeredCommands({ ...commands, stop: onStop, prompt: () => false }),
    [commands, onStop],
  );
  const slash = useSlashMenu({ active: true, offered, draft: text, setDraft: write, textAreaRef: field });
  const runCommand = useChatCommands(
    { ...commands, stop: onStop, prompt: (words) => slash.promptFor(words) ?? text },
    onCommand,
  );
  const editingId = editing?.messageId ?? null;
  // Edit moves the focus to the words it put here (from a message's actions, maybe its More menu).
  useEffect(() => {
    if (editingId !== null) field.current?.focus();
  }, [editingId, field]);
  // A view that opened a session for the person (Continue from Claude Code) hands its draft over once.
  // The draft lives outside React (a store), so it is set in an effect, never while rendering.
  const takenPrefill = useRef<string | null>(null);
  useEffect(() => {
    if (prefill === null) {
      takenPrefill.current = null;
      return;
    }
    if (prefill !== takenPrefill.current) {
      takenPrefill.current = prefill;
      setDraft(prefill);
    }
    onClearPrefill?.();
  }, [prefill, onClearPrefill, setDraft]);

  const send = (): void => {
    if (edit !== null) {
      const edited = edit.text.trim();
      if (edited !== '') onSaveEdit?.(edited);
      return;
    }
    const words = draft.trim();
    if (words === '' && prepare?.ready !== true) return;
    const content = prepare === undefined ? words : prepare.run(words);
    if (content === null) return;
    const typed = draft;
    const taken = (): void => {
      // Only if nothing new was typed meanwhile.
      if (draftOf(draftKey) === typed) setDraft('');
      prepare?.onSent();
    };
    const result = onSend(content);
    if (result === false) return;
    if (result === undefined || result === true) {
      taken();
      return;
    }
    setSending(true);
    void result.then(
      (accepted) => {
        setSending(false);
        if (accepted) taken();
      },
      () => {
        setSending(false);
      },
    );
  };

  // One shape whatever shows above the field, so the field is never remounted (its focus and caret stay).
  return (
    <>
      {above}
      {edit === null ? <ChatVoiceBar voice={voice} running={running} /> : null}
      {edit === null || editingWords === undefined ? null : (
        <EditingBar
          title={editingWords.title}
          description={editingWords.description}
          cancelLabel={editingWords.cancel}
          onCancel={() => onCancelEdit?.()}
        />
      )}
      <AgentComposer
        label={label}
        placeholder={placeholder}
        ref={field}
        value={text}
        onChange={write}
        suggest={slash}
        onSend={send}
        onStop={onStop}
        onCommand={runCommand}
        running={running}
        steer={midTurn}
        enterSends={enterSends}
        disabled={disabled}
        options={
          voice === null || edit !== null ? (
            options
          ) : (
            <>
              {options}
              <ChatVoiceMic voice={voice} disabled={disabled} />
            </>
          )
        }
        sendable={prepare?.ready === true}
        canSend={canSend && !sending}
        {...(sendLabel === undefined ? {} : { sendLabel })}
        {...(stopLabel === undefined ? {} : { stopLabel })}
        {...(actionRef === undefined ? {} : { actionRef })}
        {...(edit === null || editSendLabel === undefined
          ? {}
          : { sendLabel: editSendLabel, midTurnLabel: editSendLabel })}
        {...(leading === undefined || edit !== null ? {} : { leading })}
        {...(editor === undefined
          ? {}
          : { editor: editor({ value: text, onChange: write, ...(enterSends ? { onSubmit: send } : {}) }) })}
        {...(fieldShortcuts === undefined || fieldShortcuts === '' ? {} : { fieldShortcuts })}
        {...(accent === undefined ? {} : { accent })}
      />
    </>
  );
}
