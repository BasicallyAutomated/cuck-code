/**
 * An OpenCode chat's messages as turns (pure; ./store.ts reads the rows). The same form the Claude Code transfer
 * gives a chat: the person's messages, and each answer with its consecutive model calls joined (their words, and the
 * tools they called by name). Verified on OpenCode 2.3.0's own database (buildhost, 2026-12-01: 778 chats) and its
 * older message / part shapes (sst/opencode v0.15 `session/message-v2.ts`).
 *
 * Nothing with words is dropped for want of a shape (2026-12-01): a compaction's summary, what OpenCode put into the conversation itself (a shell job's or a subagent's
 * result), a failed answer's error, a switch of agent, model or folder, a file or agent the person attached, a patch,
 * a subtask and any item or message of a type this reader does not know that holds words come as the answer's (or the
 * person's) plain text, marked `[OpenCode …]`. Left out, as Claude Code's transfer leaves them out: reasoning, tool
 * inputs and outputs, OpenCode's own context (its `system` notices and `<system-reminder>` messages) and bookkeeping
 * (`idle`, step starts and finishes, snapshots).
 */

export interface OpenCodeTurn {
  readonly role: 'user' | 'assistant';
  readonly at: number | null;
  readonly text: string;
  readonly tools: readonly string[];
}

export type Row = Record<string, unknown>;
export const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
export const num = (value: unknown): number | null =>
  typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : null;
const record = (value: unknown): Row => (typeof value === 'object' && value !== null ? (value as Row) : {});
const list = (value: unknown): Row[] => (Array.isArray(value) ? value.map(record) : []);

/** Consecutive answers are one turn (each model call of an answer is its own message). */
export function pushTurn(turns: OpenCodeTurn[], next: OpenCodeTurn): void {
  const last = turns[turns.length - 1];
  if (last?.role === 'assistant' && next.role === 'assistant') {
    turns[turns.length - 1] = {
      role: 'assistant',
      at: last.at ?? next.at,
      text: [last.text, next.text].filter((part) => part.trim() !== '').join('\n\n'),
      tools: [...last.tools, ...next.tools],
    };
    return;
  }
  if (next.text.trim() === '' && next.tools.length === 0) return;
  turns.push(next);
}

/** A message's words: its text pieces run together, each marked note its own paragraph. */
class Words {
  readonly #parts: string[] = [];
  #open = false;
  piece(value: string): void {
    const last = this.#parts.length - 1;
    if (this.#open && last >= 0) this.#parts[last] = `${this.#parts[last] ?? ''}${value}`;
    else this.#parts.push(value);
    this.#open = true;
  }
  note(value: string): void {
    if (value.trim() === '') return;
    this.#parts.push(value);
    this.#open = false;
  }
  toString(): string {
    return this.#parts.filter((part) => part.trim() !== '').join('\n\n');
  }
}

const note = (label: string, body: string): string => (body.trim() === '' ? '' : `[OpenCode ${label}]\n${body.trim()}`);

/** What a file, agent or subtask attached to a message is called (never a data URL's bytes). */
function attached(item: Row): string {
  const source = record(item['source']);
  const url = text(item['url']);
  return (
    text(item['filename']) ??
    text(source['path']) ??
    text(item['path']) ??
    text(item['name']) ??
    (url !== null && !url.startsWith('data:') ? url : null) ??
    text(item['mime']) ??
    'a file'
  );
}

/** A part (older layout) or a content item (newer) into the message's words and tools. */
function readPart(part: Row, words: Words, tools: string[]): void {
  const type = text(part['type']) ?? '';
  switch (type) {
    case 'text':
      if (part['synthetic'] === true) words.note(note('added', text(part['text']) ?? ''));
      else words.piece(text(part['text']) ?? '');
      return;
    case 'tool':
      tools.push(text(part['tool']) ?? text(part['name']) ?? 'tool');
      return;
    case 'file':
      words.note(`[OpenCode file: ${attached(part)}]`);
      return;
    case 'agent':
      words.note(`[OpenCode agent: ${text(part['name']) ?? 'an agent'}]`);
      return;
    case 'patch': {
      const files = Array.isArray(part['files']) ? part['files'].filter((file) => typeof file === 'string') : [];
      if (files.length > 0) words.note(note('changed files', files.join('\n')));
      return;
    }
    case 'subtask':
      words.note(note(`subtask for ${text(part['agent']) ?? 'an agent'}`, text(part['prompt']) ?? ''));
      return;
    case 'reasoning':
    case 'step-start':
    case 'step-finish':
    case 'snapshot':
    case 'compaction':
    case 'retry':
      return;
    default:
      words.note(note(type || 'item', text(part['text']) ?? ''));
  }
}

/** The newer layout's `session_message` rows (in `seq` order) as turns. */
export function turnsFromV2(
  rows: readonly { readonly type: unknown; readonly data: Row; readonly at: number | null }[],
): OpenCodeTurn[] {
  const turns: OpenCodeTurn[] = [];
  for (const { type, data, at } of rows) {
    const words = new Words();
    const tools: string[] = [];
    let role: 'user' | 'assistant' = 'assistant';
    switch (type) {
      case 'user':
        role = 'user';
        words.piece(text(data['text']) ?? '');
        for (const file of list(data['files'])) words.note(`[OpenCode file: ${attached(file)}]`);
        for (const agent of list(data['agents'])) words.note(`[OpenCode agent: ${attached(agent)}]`);
        break;
      case 'assistant': {
        for (const item of list(data['content'])) readPart(item, words, tools);
        const error = record(data['error']);
        const why = text(error['message']) ?? text(record(error['data'])['message']);
        if (why !== null) words.note(note('the answer failed', why));
        break;
      }
      case 'synthetic': {
        const body = text(data['text']) ?? '';
        if (body.trimStart().startsWith('<system-reminder>')) continue;
        words.note(note(text(record(data['metadata'])['source']) ?? 'note', body));
        break;
      }
      case 'compaction':
        words.note(note('compacted the conversation; its summary:', text(data['summary']) ?? ''));
        break;
      case 'agent-switched':
        words.note(`[OpenCode: switched to the ${text(data['agent']) ?? 'other'} agent]`);
        break;
      case 'model-switched': {
        const model = record(data['model']);
        const id = [text(model['providerID']), text(model['id'])].filter((part) => part !== null).join('/');
        words.note(`[OpenCode: switched to the model ${id || 'another model'}]`);
        break;
      }
      case 'location-switched':
        words.note(`[OpenCode: now working in ${text(record(data['location'])['directory']) ?? 'another folder'}]`);
        break;
      case 'system':
      case 'idle':
        continue;
      default:
        words.note(note(text(type) ?? 'message', text(data['text']) ?? text(data['summary']) ?? ''));
    }
    pushTurn(turns, { role, at, text: words.toString(), tools });
  }
  return turns;
}

/** The older layout's messages (`data`: role, …; in order) with their parts (in order) as turns. */
export function turnsFromV1(
  messages: readonly { readonly id: string; readonly data: Row; readonly at: number | null }[],
  partsOf: (messageId: string) => readonly Row[],
): OpenCodeTurn[] {
  const turns: OpenCodeTurn[] = [];
  for (const message of messages) {
    const role = message.data['role'] === 'user' ? 'user' : message.data['role'] === 'assistant' ? 'assistant' : null;
    if (role === null) continue;
    const words = new Words();
    const tools: string[] = [];
    for (const part of partsOf(message.id)) readPart(part, words, tools);
    const error = record(message.data['error']);
    const why = text(record(error['data'])['message']) ?? text(error['message']);
    if (why !== null) words.note(note('the answer failed', why));
    pushTurn(turns, { role, at: message.at, text: words.toString(), tools });
  }
  return turns;
}
