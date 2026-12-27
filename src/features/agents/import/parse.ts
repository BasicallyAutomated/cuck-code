/**
 * Parsers for the conversation exports other assistants produce (the `conversations.json` of a data export), into
 * the contract's `ImportedConversation` (src/api/contract/agents.ts). Pure functions over untrusted JSON: every
 * field is checked before it is read, anything unexpected is skipped, nothing throws. They run inside the import
 * worker (./import.worker.ts), off the main thread, so a large export never blocks the page.
 *
 *  - ChatGPT: an array of conversations, each a tree of messages (`mapping`: node id → { message, parent,
 *    children }). The conversation as last seen is the path from `current_node` up to the root; without it, the
 *    path from the root down the newest child of each node. Text comes from `content.parts` (strings joined by blank
 *    lines); system and tool messages, hidden ones and messages without text are left out.
 *  - Claude: an array of conversations with `uuid`, `name`, `created_at` and `chat_messages` (`sender` human or
 *    assistant, `text`, or `content` blocks of type text).
 */
import type { ImportedConversation, ImportedMessage, ImportSource } from '../../../api/contract/index.ts';

/** Why a file could not be read as an export. */
export type ImportParseFailure = 'not_json' | 'unknown_format' | 'empty';

export type ImportParseResult =
  | {
      readonly ok: true;
      readonly source: ImportSource;
      readonly conversations: readonly ImportedConversation[];
      /** Conversations of the file left out (no message with text). */
      readonly skippedCount: number;
    }
  | { readonly ok: false; readonly reason: ImportParseFailure };

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A title derived from the first words of the first user message, when the export has none. */
const TITLE_CHARS = 60;

/** ISO-8601 UTC from Unix seconds (ChatGPT), or null. */
function fromSeconds(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** ISO-8601 UTC from a date string (Claude), or null. */
function fromIso(value: unknown): string | null {
  if (typeof value !== 'string' || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function titleFrom(title: string, messages: readonly ImportedMessage[]): string {
  const trimmed = title.trim();
  if (trimmed !== '') return trimmed;
  const first =
    messages
      .find((message) => message.role === 'user')
      ?.content.replace(/\s+/gu, ' ')
      .trim() ?? '';
  return first.length > TITLE_CHARS ? `${first.slice(0, TITLE_CHARS).trimEnd()}…` : first;
}

// ── ChatGPT ──

interface MappingNode {
  readonly parent: string | null;
  readonly children: readonly string[];
  readonly message: unknown;
}

function mappingOf(value: unknown): ReadonlyMap<string, MappingNode> | null {
  if (!isRecord(value)) return null;
  const nodes = new Map<string, MappingNode>();
  for (const [id, raw] of Object.entries(value)) {
    if (!isRecord(raw)) continue;
    const children = Array.isArray(raw['children'])
      ? raw['children'].filter((child): child is string => typeof child === 'string')
      : [];
    nodes.set(id, {
      parent: typeof raw['parent'] === 'string' ? raw['parent'] : null,
      children,
      message: raw['message'],
    });
  }
  return nodes;
}

/** Node ids from the root to the conversation's current message. */
function activePath(nodes: ReadonlyMap<string, MappingNode>, currentNode: unknown): string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  if (typeof currentNode === 'string' && nodes.has(currentNode)) {
    let id: string | null = currentNode;
    // `seen` guards against a cycle in a malformed file.
    while (id !== null && !seen.has(id)) {
      const node = nodes.get(id);
      if (node === undefined) break;
      seen.add(id);
      path.push(id);
      id = node.parent;
    }
    return path.reverse();
  }
  // No current node: from the root, follow the newest (last) child.
  let id: string | undefined = [...nodes].find(([, node]) => node.parent === null || !nodes.has(node.parent))?.[0];
  while (id !== undefined && !seen.has(id)) {
    seen.add(id);
    path.push(id);
    id = nodes.get(id)?.children.at(-1);
  }
  return path;
}

function chatGptMessage(value: unknown, fallbackTime: string | null): ImportedMessage | null {
  if (!isRecord(value)) return null;
  const author = isRecord(value['author']) ? value['author'] : {};
  const role = author['role'];
  if (role !== 'user' && role !== 'assistant') return null;
  const metadata = isRecord(value['metadata']) ? value['metadata'] : {};
  if (metadata['is_visually_hidden_from_conversation'] === true) return null;
  const content = isRecord(value['content']) ? value['content'] : {};
  const type = content['content_type'];
  if (type !== undefined && type !== 'text' && type !== 'multimodal_text') return null;
  const parts = Array.isArray(content['parts']) ? content['parts'] : [];
  const body = parts
    .filter((part): part is string => typeof part === 'string')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join('\n\n');
  if (body === '') return null;
  return { role, content: body, createdAt: fromSeconds(value['create_time']) ?? fallbackTime };
}

function chatGptConversation(value: unknown, index: number): ImportedConversation | null {
  if (!isRecord(value)) return null;
  const nodes = mappingOf(value['mapping']);
  if (nodes === null) return null;
  const createdAt = fromSeconds(value['create_time']);
  const messages = activePath(nodes, value['current_node']).flatMap((id) => {
    const message = chatGptMessage(nodes.get(id)?.message, null);
    return message === null ? [] : [message];
  });
  if (messages.length === 0) return null;
  const sourceId = text(value['conversation_id']) || text(value['id']) || `chatgpt-${String(index + 1)}`;
  return { sourceId, title: titleFrom(text(value['title']), messages), createdAt, messages };
}

// ── Claude ──

function claudeMessage(value: unknown): ImportedMessage | null {
  if (!isRecord(value)) return null;
  const sender = value['sender'];
  const role = sender === 'human' ? 'user' : sender === 'assistant' ? 'assistant' : null;
  if (role === null) return null;
  let body = text(value['text']).trim();
  if (body === '' && Array.isArray(value['content'])) {
    body = value['content']
      .flatMap((block) => (isRecord(block) && block['type'] === 'text' ? [text(block['text']).trim()] : []))
      .filter((part) => part !== '')
      .join('\n\n');
  }
  if (body === '') return null;
  return { role, content: body, createdAt: fromIso(value['created_at']) };
}

function claudeConversation(value: unknown, index: number): ImportedConversation | null {
  if (!isRecord(value) || !Array.isArray(value['chat_messages'])) return null;
  const messages = value['chat_messages'].flatMap((raw) => {
    const message = claudeMessage(raw);
    return message === null ? [] : [message];
  });
  if (messages.length === 0) return null;
  const sourceId = text(value['uuid']) || `claude-${String(index + 1)}`;
  return {
    sourceId,
    title: titleFrom(text(value['name']), messages),
    createdAt: fromIso(value['created_at']),
    messages,
  };
}

// ── detection ──

/** Which export an array of conversations is, from its first record that looks like either. */
export function detectSource(items: readonly unknown[]): ImportSource | null {
  for (const item of items) {
    if (!isRecord(item)) continue;
    if (isRecord(item['mapping'])) return 'chatgpt';
    if (Array.isArray(item['chat_messages'])) return 'claude';
  }
  return null;
}

/** Parses an export's JSON value. */
export function parseExport(value: unknown): ImportParseResult {
  // Some exports wrap the list (`{ conversations: [...] }`).
  const items = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value['conversations'])
      ? value['conversations']
      : null;
  if (items === null) return { ok: false, reason: 'unknown_format' };
  if (items.length === 0) return { ok: false, reason: 'empty' };
  const source = detectSource(items);
  if (source === null) return { ok: false, reason: 'unknown_format' };
  const parseOne = source === 'chatgpt' ? chatGptConversation : claudeConversation;
  const conversations = items.flatMap((item, index) => {
    const conversation = parseOne(item, index);
    return conversation === null ? [] : [conversation];
  });
  if (conversations.length === 0) return { ok: false, reason: 'empty' };
  return { ok: true, source, conversations, skippedCount: items.length - conversations.length };
}

/** Parses an export file's text (JSON). */
export function parseExportText(content: string): ImportParseResult {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  return parseExport(value);
}
