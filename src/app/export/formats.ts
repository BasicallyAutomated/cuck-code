/**
 * The export formats and options (capability `export`), as registries: a format or an option is added or removed
 * in one list, and the ExportDialog, the file writers and the print view all read these.
 *
 *  - FORMAT_FILES: what a downloadable format writes (extension, MIME type). `pdf` is not a file the app writes:
 *    it opens the print view, and the system print dialog saves the PDF.
 *  - conversationFormats / documentFormats: the formats each dialog offers (PDF only with `export.pdf`).
 *  - CONVERSATION_OPTIONS: what a conversation's Markdown or PDF can include, each only while the chat shows that
 *    part at all (its `chat.*` switch), so an export never reveals more than the conversation does.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';

export type ExportFileFormat = 'markdown' | 'json' | 'html';
export type ConversationFormat = 'markdown' | 'json' | 'pdf';
export type DocumentFormat = 'markdown' | 'html' | 'pdf';
export type AnyExportFormat = ConversationFormat | DocumentFormat;

export interface ExportFile {
  readonly extension: string;
  readonly type: string;
}

export const FORMAT_FILES: Readonly<Record<ExportFileFormat, ExportFile>> = {
  markdown: { extension: 'md', type: 'text/markdown;charset=utf-8' },
  json: { extension: 'json', type: 'application/json;charset=utf-8' },
  html: { extension: 'html', type: 'text/html;charset=utf-8' },
};

/** The formats of a conversation's ExportDialog (`pdf`: the switch, a seam for tests). */
export function conversationFormats(pdf: boolean = CAPABILITIES.export.pdf): readonly ConversationFormat[] {
  return pdf ? ['markdown', 'json', 'pdf'] : ['markdown', 'json'];
}

/** The formats of a document's ExportDialog. */
export function documentFormats(pdf: boolean = CAPABILITIES.export.pdf): readonly DocumentFormat[] {
  return pdf ? ['markdown', 'html', 'pdf'] : ['markdown', 'html'];
}

export type ConversationOption = 'metadata' | 'attachments' | 'citations' | 'toolCalls' | 'thinking';

/** What a conversation export includes: one flag per option (an option not offered is false). */
export type ConversationOptions = Readonly<Record<ConversationOption, boolean>>;

interface OptionSpec {
  readonly id: ConversationOption;
  /** Whether the chat shows this part at all. */
  readonly available: boolean;
  /** Checked when the dialog opens. */
  readonly checked: boolean;
}

/** In dialog order. Thinking and tool calls start unchecked: they are long, and rarely what a reader wants. */
export const CONVERSATION_OPTIONS: readonly OptionSpec[] = [
  { id: 'metadata', available: true, checked: true },
  { id: 'attachments', available: CAPABILITIES.chat.attachments, checked: true },
  { id: 'citations', available: CAPABILITIES.chat.citations, checked: true },
  { id: 'toolCalls', available: CAPABILITIES.chat.toolCalls, checked: false },
  { id: 'thinking', available: CAPABILITIES.chat.thinking, checked: false },
];

/** The options a dialog offers, in order. */
export function availableOptions(specs: readonly OptionSpec[] = CONVERSATION_OPTIONS): readonly ConversationOption[] {
  return specs.filter((spec) => spec.available).map((spec) => spec.id);
}

/** The options as the dialog opens: the defaults, and false for every option not offered. */
export function defaultOptions(specs: readonly OptionSpec[] = CONVERSATION_OPTIONS): ConversationOptions {
  const out: Record<ConversationOption, boolean> = {
    metadata: false,
    attachments: false,
    citations: false,
    toolCalls: false,
    thinking: false,
  };
  for (const spec of specs) out[spec.id] = spec.available && spec.checked;
  return out;
}

/** A file name from a title: letters, digits and dashes, at most 80 characters, else `fallback`. */
export function fileNameOf(title: string, fallback: string, extension: string): string {
  const base = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return `${base === '' ? fallback : base}.${extension}`;
}
