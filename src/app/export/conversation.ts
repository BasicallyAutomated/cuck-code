/**
 * A conversation as a file (capability `export.conversations`), from the contract's shapes, on the device:
 *
 *  - Markdown: the title, then each message under a heading naming its author (with the time and the model when
 *    `metadata` is on), its text as written (markdown, code fences and all), and its parts: thinking and tool calls
 *    before the text (where the chat shows them), sources, attachments (as links) and references after. Each
 *    optional part follows its option; references to documents, apps, pictures and calls are always written.
 *  - JSON: `{ kind, version, exportedAt, conversation, messages }`, the API's own `Conversation` and `Message`
 *    objects as they arrived (options do not apply: it is the complete record).
 *
 * Every word the file adds comes from the copy catalog (`exporting.file.*`); dates use the catalog's locale.
 */
import type { Conversation, Message, MessagePart } from '../../api/contract/index.ts';
import { LOCALE, t } from '../../copy/index.ts';
import { formatCount, pluralForm } from '../shell/format.ts';
import type { ConversationOptions } from './formats.ts';

/** Everything an export of one conversation is made from. */
export interface ConversationExport {
  readonly conversation: Conversation;
  /** In conversation order (`position`), the active branch only. */
  readonly messages: readonly Message[];
}

/** The JSON file's envelope; bump `version` when its shape changes. */
export const CONVERSATION_JSON_KIND = 'conversation';
export const CONVERSATION_JSON_VERSION = 1;

const dateTime = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });

/** A contract timestamp with its time of day, in the catalog's locale (the raw value if it does not parse). */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateTime.format(date);
}

/** A fence that no backtick run inside `text` can close. */
export function fenced(text: string, language = ''): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${text.replace(/\n$/, '')}\n${fence}`;
}

/** `[text](url)`, with brackets in the text escaped and a URL with spaces or parentheses in angle brackets. */
export function markdownLink(text: string, url: string): string {
  const label = text.replace(/[[\]\\]/g, (char) => `\\${char}`);
  const target = /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url;
  return `[${label}](${target})`;
}

const quote = (text: string): string =>
  text
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');

/** Who wrote a message, as the file names them: a person by name in messenger conversations, else the role. */
export function authorName(message: Message, conversation: Conversation): string {
  const kind = message.author?.kind ?? (message.role === 'assistant' ? 'assistant' : 'user');
  if (kind === 'user' && conversation.kind !== 'assistant' && message.author !== undefined) {
    const person = conversation.participants.find((participant) => participant.id === message.author?.id);
    if (person !== undefined) return person.displayName;
  }
  return t(`exporting.file.author.${kind}`);
}

/** The parts of a message (a message without `parts` is its `content` as one text part). */
export function partsOf(message: Message): readonly MessagePart[] {
  return message.parts ?? [{ type: 'text', text: message.content }];
}

/** One line for a reference part (always written), or undefined for any other part. */
export function referenceLine(part: MessagePart): string | undefined {
  switch (part.type) {
    case 'document':
      return t('exporting.file.document', { title: part.title, version: formatCount(part.version) });
    case 'app':
      return t('exporting.file.app', { title: part.title, version: formatCount(part.version) });
    case 'image_generation':
      return t('exporting.file.images', { prompt: part.prompt });
    case 'call':
      return t('exporting.file.call');
    case 'approval_request':
      return t('exporting.file.approval', { title: part.approval.title, status: part.approval.status });
    case 'research_progress':
      return t('exporting.file.research', { title: part.title, count: formatCount(part.sources.length) });
    default:
      return undefined;
  }
}

function messageMarkdown(message: Message, conversation: Conversation, options: ConversationOptions): string {
  const heading = [authorName(message, conversation)];
  if (options.metadata) heading.push(formatDateTime(message.createdAt));
  const out: string[] = [`## ${heading.join(` ${t('ui.print.separator')} `)}`];
  if (options.metadata && message.model !== undefined)
    out.push(`*${t('exporting.file.model', { model: message.model })}*`);
  if (message.deletedAt !== undefined) {
    out.push(`*${t('exporting.file.deleted')}*`);
    return out.join('\n\n');
  }
  const parts = partsOf(message);
  const results = new Map<string, Extract<MessagePart, { type: 'tool_result' }>>();
  for (const part of parts) if (part.type === 'tool_result') results.set(part.toolCallId, part);

  for (const part of parts) {
    if (part.type === 'thinking' && options.thinking) {
      out.push(quote(`**${t('exporting.file.thinking')}**\n\n${part.text}`));
    }
    if (part.type === 'tool_call' && options.toolCalls) {
      const result = results.get(part.id);
      const lines = [`**${t('exporting.file.toolCall', { name: part.name })}**`, fenced(part.input, 'json')];
      if (result !== undefined) {
        const label = result.isError
          ? `${t('exporting.file.toolResult')} ${t('ui.print.separator')} ${t('exporting.file.toolFailed')}`
          : t('exporting.file.toolResult');
        lines.push(`*${label}*`, fenced(result.output));
      }
      out.push(lines.join('\n\n'));
    }
  }

  const text = message.content.trim();
  if (text !== '') out.push(text);
  if (message.status === 'error' || message.status === 'stopped') out.push(`*${t('exporting.file.failed')}*`);

  const sources = parts.filter((part) => part.type === 'citation');
  if (options.citations && sources.length > 0) {
    const items = sources.map((source, index) => {
      const link = markdownLink(source.title, source.url);
      const snippet =
        source.snippet === undefined || source.snippet === '' ? '' : ` ${t('ui.print.separator')} ${source.snippet}`;
      return `${String(index + 1)}. ${link}${snippet}`;
    });
    out.push(`**${t('exporting.file.sources')}**\n\n${items.join('\n')}`);
  }
  const files = parts.filter((part) => part.type === 'attachment');
  if (options.attachments && files.length > 0) {
    const items = files.map(({ attachment }) =>
      attachment.url === null ? `- ${attachment.name}` : `- ${markdownLink(attachment.name, attachment.url)}`,
    );
    out.push(`**${t('exporting.file.attachments')}**\n\n${items.join('\n')}`);
  }
  for (const part of parts) {
    const line = referenceLine(part);
    if (line !== undefined) out.push(`*${line}*`);
  }
  return out.join('\n\n');
}

/** The conversation as one Markdown file. `now`: the export's time (a seam for tests). */
export function conversationMarkdown(
  input: ConversationExport,
  options: ConversationOptions,
  now: Date = new Date(),
): string {
  const { conversation, messages } = input;
  const title = conversation.title.trim() === '' ? t('exporting.file.untitled') : conversation.title;
  const out = [`# ${title}`];
  if (options.metadata) {
    const count = { count: formatCount(messages.length) };
    out.push(
      [
        `- ${t('exporting.file.exported', { date: formatDateTime(now.toISOString()) })}`,
        `- ${pluralForm(messages.length) === 'one' ? t('exporting.file.messages.one', count) : t('exporting.file.messages.other', count)}`,
      ].join('\n'),
    );
  }
  for (const message of messages) out.push(messageMarkdown(message, conversation, options));
  return `${out.join('\n\n')}\n`;
}

/** The conversation as JSON: the contract's shapes, complete, in an envelope that names the format. */
export function conversationJson(input: ConversationExport, now: Date = new Date()): string {
  return `${JSON.stringify(
    {
      kind: CONVERSATION_JSON_KIND,
      version: CONVERSATION_JSON_VERSION,
      exportedAt: now.toISOString(),
      conversation: input.conversation,
      messages: input.messages,
    },
    null,
    2,
  )}\n`;
}

/** History pages hold every version of a branch point; the export keeps the conversation as it reads now. */
export function activeBranch(messages: readonly Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const message of messages) byId.set(message.id, message);
  const replaced = new Set<string>();
  for (const message of byId.values())
    if (message.replacesMessageId !== undefined) replaced.add(message.replacesMessageId);
  return [...byId.values()]
    .filter((message) => !replaced.has(message.id))
    .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
}
