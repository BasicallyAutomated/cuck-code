/**
 * The composer's rich text (CAPABILITIES.chat.richComposer): the library's RichTextEditor in its composer variant,
 * inside the ComposerField pill. Glue only:
 *  - the draft stays markdown (the app's markdown format), so what is sent, stored and edited is unchanged;
 *  - Enter sends when the composer sends on Enter, Shift+Enter breaks the line; "@" suggests the conversation's
 *    people (messenger mode with `messaging.mentions`); "/" stays text here (the prompt library's "/" is the plain
 *    field's: docs/backlog.md › Rich text);
 *  - no images (files go through Attach, as attachments), no toolbar (the shortcuts work: Mod+B, Mod+I, Mod+K…);
 *  - the conversation's focus moves (`textAreaRef.focus()`) reach the editor: the ref points at its text.
 */
import type { RefObject } from 'react';
import { useMarkdownFormat } from '../../../app/rich-text/index.ts';
import type { CopyText } from '../../../copy/index.ts';
import { RichTextEditor, type MentionCandidate, type RichTextBlockName } from '@cuckcode/ui';

/** What a message may hold: every block but images (files are attachments). */
const MESSAGE_BLOCKS: readonly RichTextBlockName[] = [
  'heading',
  'bulletList',
  'orderedList',
  'taskList',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'table',
  'mathBlock',
];

export interface RichComposerEditorProps {
  readonly label: CopyText;
  readonly placeholder: CopyText;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Enter sends (absent: Enter starts a new paragraph, the Send button sends). */
  readonly onSubmit?: () => void;
  readonly mentions?: readonly MentionCandidate[];
  /** The conversation's handle on the composer's text (focus, and "is the composer focused?"). */
  readonly textAreaRef: RefObject<HTMLTextAreaElement | null>;
}

export function RichComposerEditor({
  label,
  placeholder,
  value,
  onChange,
  onSubmit,
  mentions,
  textAreaRef,
}: RichComposerEditorProps) {
  const format = useMarkdownFormat();
  return (
    <RichTextEditor
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={onChange}
      format={format}
      variant="composer"
      toolbar={false}
      slashCommands={false}
      blocks={MESSAGE_BLOCKS}
      {...(onSubmit === undefined ? {} : { onSubmit })}
      {...(mentions === undefined ? {} : { mentions })}
      // The shared ref is typed for the plain field; outside the composer it is only focused and compared with
      // document.activeElement, which the editor's text element answers the same way.
      textRef={textAreaRef}
    />
  );
}
