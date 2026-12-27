/**
 * Two big coding sessions, sized like the live app's (2026-11-29, measured on the owner's engine: replies of 12 to 300
 * parts, a running reply that had sent 5,500 stream events, 61 MB of them, before a page opened it): what opening a
 * chat is measured and tested on (the owner).
 *
 *  - `LONG`: a finished session of 300 turns, each reply its reasoning, words with markdown and 3 to 30 tool calls (as a
 *    page carries them: long texts clipped, ../../../server/features/sessions/message-pages.ts).
 *  - `RUNNING`: 10 finished turns and a reply still running, as the script of stream events the server would send to
 *    a page re-attaching to it (`runningReplyScript`): its reasoning re-sent whole as it grows (each model call's
 *    thinking part sent again ~220 times), its words as deltas, its calls and results, what it is doing between them.
 *
 * Each exists as a project session (`…-session-…`, in the sample project) and as a projectless chat (`…-chat-…`), made
 * on first use (the mock's code workspace), so no list or default changes until one is opened. Deterministic: the same
 * ids, words and sizes on every run.
 */
import type { Message, MessagePart, ReplyActivity, StreamEvent } from '../../api/contract/index.ts';
import { MOCK_EPOCH_MS } from '../chat.mock.ts';

export const LONG_SESSION_ID = 'code-session-long';
export const LONG_CHAT_ID = 'code-chat-long';
export const RUNNING_SESSION_ID = 'code-session-running';
export const RUNNING_CHAT_ID = 'code-chat-running';

export type LongSessionKind = 'long' | 'running';

/** Each fixture's session title. */
export const LONG_SESSION_TITLES: Readonly<Record<LongSessionKind, string>> = {
  long: 'A long session',
  running: 'A session that is answering',
};

/** Which fixture an id names (null: none). */
export function longSessionKind(id: string): LongSessionKind | null {
  if (id === LONG_SESSION_ID || id === LONG_CHAT_ID) return 'long';
  if (id === RUNNING_SESSION_ID || id === RUNNING_CHAT_ID) return 'running';
  return null;
}

/** Turns of the long session, and the finished ones before the running reply. */
export const LONG_TURNS = 300;
export const RUNNING_SAVED_TURNS = 10;

const MINUTE_MS = 60_000;
const START_MS = MOCK_EPOCH_MS - 2 * 86_400_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const AUTHOR = { user: { kind: 'user', id: 'me' }, assistant: { kind: 'assistant', id: 'assistant' } } as const;

/** A small deterministic generator (the same fixture on every run). */
function random(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

const FILES = ['src/format.ts', 'src/math.ts', 'src/parse.ts', 'tests/format.test.ts', 'README.md', 'src/index.ts'];
const TOOLS = ['read_file', 'search_code', 'edit_file', 'list_files'] as const;
const WORDS =
  'the reply reads each file it needs then changes only what the request names and checks the tests before it says ' +
  'anything about the result so a person can follow every step it took and why it chose it over the others';
const WORD_LIST = WORDS.split(' ');

function sentence(next: () => number, words: number): string {
  const picked = Array.from({ length: words }, () => WORD_LIST[Math.floor(next() * WORD_LIST.length)] ?? 'the');
  const text = picked.join(' ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

function paragraph(next: () => number, sentences: number): string {
  return Array.from({ length: sentences }, () => sentence(next, 8 + Math.floor(next() * 10))).join(' ');
}

/** A reply's closing words: a paragraph, a list, sometimes a code block and a table (markdown the pipeline renders). */
function answer(next: () => number, turn: number): string {
  const lines = [paragraph(next, 2), '', '- ' + sentence(next, 6), '- ' + sentence(next, 7), '- ' + sentence(next, 5)];
  if (turn % 2 === 0)
    lines.push(
      '',
      '```ts',
      `export function step${String(turn)}(value: number): number {`,
      '  return Math.round(value * 100) / 100;',
      '}',
      '```',
    );
  if (turn % 5 === 0)
    lines.push('', '| File | Change |', '| --- | --- |', `| ${FILES[turn % FILES.length] ?? ''} | edited |`);
  lines.push('', paragraph(next, 1));
  return lines.join('\n');
}

/** A clipped preview the way a page carries a long text (240 characters, `clipped` the whole length). */
const preview = (text: string, whole: number): { readonly text: string; readonly clipped?: number } =>
  whole > 600 ? { text: text.slice(0, 240), clipped: whole } : { text };

function toolPair(next: () => number, id: string): readonly MessagePart[] {
  const name = TOOLS[Math.floor(next() * TOOLS.length)] ?? 'read_file';
  const path = FILES[Math.floor(next() * FILES.length)] ?? 'src/index.ts';
  const output = paragraph(next, 1 + Math.floor(next() * 14));
  const out = preview(output, output.length);
  return [
    { type: 'tool_call', id, name, input: JSON.stringify({ path }) },
    {
      type: 'tool_result',
      toolCallId: id,
      output: out.text,
      isError: false,
      ...(out.clipped === undefined ? {} : { clipped: out.clipped }),
    },
  ];
}

/** One finished turn: the person's words and the reply (its reasoning, words, calls and results, in order). */
function turnMessages(sessionId: string, turn: number): readonly [Message, Message] {
  const next = random(turn * 7_919 + 13);
  const at = START_MS + turn * 4 * MINUTE_MS;
  const calls = turn % 7 === 3 ? 30 : 3 + Math.floor(next() * 6);
  const parts: MessagePart[] = [];
  const thought = paragraph(next, 12);
  parts.push({ type: 'thinking', ...preview(thought, thought.length * 4), durationMs: 4_000 });
  const opening = paragraph(next, 1);
  parts.push({ type: 'text', text: opening });
  for (let call = 0; call < calls; call++)
    parts.push(...toolPair(next, `${sessionId}-t${String(turn)}-c${String(call)}`));
  const second = paragraph(next, 6);
  parts.push({ type: 'thinking', ...preview(second, second.length * 3), durationMs: 2_000 });
  const closing = `\n\n${answer(next, turn)}`;
  parts.push({ type: 'text', text: closing });
  const id = `${sessionId}-t${String(turn)}`;
  return [
    {
      id: `${id}:in`,
      conversationId: sessionId,
      role: 'user',
      content: sentence(next, 12),
      status: 'complete',
      position: turn * 2 + 1,
      createdAt: iso(at),
      author: AUTHOR.user,
    },
    {
      id,
      replyId: `${id}-reply`,
      conversationId: sessionId,
      role: 'assistant',
      content: opening + closing,
      status: 'complete',
      position: turn * 2 + 2,
      createdAt: iso(at + MINUTE_MS),
      author: AUTHOR.assistant,
      parts,
    },
  ];
}

/** The session's finished turns, oldest first. */
export function savedMessages(sessionId: string, kind: LongSessionKind): Message[] {
  const turns = kind === 'long' ? LONG_TURNS : RUNNING_SAVED_TURNS;
  return Array.from({ length: turns }, (_, turn) => turnMessages(sessionId, turn)).flat();
}

// ── the running reply ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The running reply's model calls (17 of them are done when a page opens it, the rest come while it watches), how often
 * each call's reasoning is re-sent while it grows, and how long it gets.
 */
const CALLS = 24;
const THINKING_SENDS = 220;
const THINKING_CHARS = 30_000;
/** Deltas per call's words, and calls (with their results) per model call. */
const DELTAS = 89;
const toolsPerCall = (call: number): number => 2 + (call % 2);

/** One step of the reply's script, kept small (its texts are cut from long strings when the event is made). */
type ScriptOp =
  | { readonly kind: 'think'; readonly call: number; readonly index: number; readonly length: number }
  | { readonly kind: 'open-text'; readonly index: number }
  | { readonly kind: 'delta'; readonly index: number; readonly call: number; readonly word: number }
  | { readonly kind: 'close-text'; readonly index: number; readonly call: number }
  | { readonly kind: 'tool'; readonly index: number; readonly id: string; readonly result: boolean }
  | { readonly kind: 'activity'; readonly at: number };

/**
 * A running reply as the stream events its server sends a page that re-attaches to it, from its first: what is
 * replayed (`backlog`) and what comes after (`tail`). Every event is made on demand, so the 61 MB of a backlog never
 * sit in memory at once.
 */
export interface ReplyScript {
  readonly runKey: string;
  readonly length: number;
  event(at: number): StreamEvent;
}

const reasoningOf = (runKey: string, call: number): string => {
  const next = random(call * 104_729 + runKey.length);
  let text = '';
  while (text.length < THINKING_CHARS) text += `${paragraph(next, 3)}\n`;
  return text.slice(0, THINKING_CHARS);
};

const wordsOf = (runKey: string, call: number): readonly string[] => {
  const next = random(call * 15_485_863 + runKey.length + 1);
  const text = `${call === 0 ? '' : '\n\n'}${paragraph(next, 4)}\n\n- ${sentence(next, 6)}\n- ${sentence(next, 5)}`;
  const chunks = text.match(/\S+\s*|\s+/g) ?? [];
  // `DELTAS` deltas: the words, with the last one carrying whatever is left.
  return chunks.length <= DELTAS ? chunks : [...chunks.slice(0, DELTAS - 1), chunks.slice(DELTAS - 1).join('')];
};

export function runningReplyScript(sessionId: string): ReplyScript {
  const runKey = `${sessionId}-running-reply`;
  const ops: ScriptOp[] = [];
  const reasoning = new Map<number, string>();
  const words = new Map<number, readonly string[]>();
  let parts = 0;
  let activities = 0;
  for (let call = 0; call < CALLS; call++) {
    const thinking = parts++;
    for (let send = 1; send <= THINKING_SENDS; send++) {
      ops.push({ kind: 'think', call, index: thinking, length: Math.round((THINKING_CHARS * send) / THINKING_SENDS) });
      if (send % 23 === 0) ops.push({ kind: 'activity', at: activities++ });
    }
    const text = parts++;
    ops.push({ kind: 'open-text', index: text });
    const said = wordsOf(runKey, call);
    words.set(call, said);
    for (let word = 0; word < said.length; word++) ops.push({ kind: 'delta', index: text, call, word });
    ops.push({ kind: 'close-text', index: text, call });
    for (let tool = 0; tool < toolsPerCall(call); tool++) {
      const id = `${runKey}-c${String(call)}-${String(tool)}`;
      ops.push({ kind: 'tool', index: parts++, id, result: false });
      ops.push({ kind: 'tool', index: parts++, id, result: true });
    }
  }
  const reasoningFor = (call: number): string => {
    let text = reasoning.get(call);
    if (text === undefined) {
      text = reasoningOf(runKey, call);
      reasoning.set(call, text);
    }
    return text;
  };
  let seq = 0;
  const seqAt = new Map<number, number>();
  ops.forEach((op, at) => {
    if (op.kind === 'delta') seqAt.set(at, ++seq);
  });
  return {
    runKey,
    length: ops.length,
    event(at) {
      const op = ops[at];
      if (op === undefined) throw new RangeError(`no event ${String(at)}`);
      switch (op.kind) {
        case 'think':
          return {
            type: 'message.part',
            messageId: runKey,
            index: op.index,
            part: { type: 'thinking', text: reasoningFor(op.call).slice(0, op.length) },
          };
        case 'open-text':
          return { type: 'message.part', messageId: runKey, index: op.index, part: { type: 'text', text: '' } };
        case 'delta':
          return {
            type: 'message.delta',
            messageId: runKey,
            seq: seqAt.get(at) ?? 0,
            delta: words.get(op.call)?.[op.word] ?? '',
          };
        case 'close-text':
          return {
            type: 'message.part',
            messageId: runKey,
            index: op.index,
            part: { type: 'text', text: (words.get(op.call) ?? []).join('') },
          };
        case 'tool':
          return {
            type: 'message.part',
            messageId: runKey,
            index: op.index,
            part: op.result
              ? { type: 'tool_result', toolCallId: op.id, output: `${op.id}: done`, isError: false }
              : { type: 'tool_call', id: op.id, name: 'read_file', input: JSON.stringify({ path: 'src/format.ts' }) },
          };
        case 'activity': {
          const activity: ReplyActivity = { kind: 'model', since: iso(START_MS + op.at * 1_000) };
          return { type: 'message.activity', messageId: runKey, activity };
        }
      }
    },
  };
}

/** How many of the running reply's events had been sent when a page first opens it (the live one had sent 5,500). */
export const RUNNING_BACKLOG = 5_500;

/**
 * The reply as it stands after its first `count` events: its parts, its words, and the stretch of words still open
 * (null: none), the way a page that received them would hold it.
 */
export interface FoldedReply {
  readonly parts: readonly MessagePart[];
  readonly content: string;
  readonly openText: number | null;
  readonly activity: ReplyActivity | null;
}

export function foldReply(script: ReplyScript, count: number): FoldedReply {
  const parts: MessagePart[] = [];
  let content = '';
  let openText: number | null = null;
  let activity: ReplyActivity | null = null;
  for (let at = 0; at < count && at < script.length; at++) {
    const event = script.event(at);
    if (event.type === 'message.part') {
      parts[event.index] = event.part;
      if (event.part.type === 'text') openText = openText === event.index ? null : event.index;
    } else if (event.type === 'message.delta') {
      content += event.delta;
      const index = openText;
      const open = index === null ? undefined : parts[index];
      if (index !== null && open?.type === 'text') parts[index] = { type: 'text', text: open.text + event.delta };
    } else if (event.type === 'message.activity') activity = event.activity;
  }
  return { parts, content, openText, activity };
}

/** The running reply's two messages as a page lists them (the person's words, the reply so far). */
export function runningMessages(sessionId: string, script: ReplyScript, count: number): readonly [Message, Message] {
  const folded = foldReply(script, count);
  const position = RUNNING_SAVED_TURNS * 2 + 2;
  const at = START_MS + RUNNING_SAVED_TURNS * 4 * MINUTE_MS;
  return [
    {
      id: `${script.runKey}:in`,
      conversationId: sessionId,
      role: 'user',
      content: 'Go through the whole parser and make every error say which line it came from.',
      status: 'complete',
      position: position - 1,
      createdAt: iso(at),
      author: AUTHOR.user,
    },
    {
      id: script.runKey,
      clientMessageId: script.runKey,
      replyId: script.runKey,
      conversationId: sessionId,
      role: 'assistant',
      content: folded.content,
      status: 'streaming',
      position,
      createdAt: iso(at),
      author: AUTHOR.assistant,
      parts: folded.parts,
    },
  ];
}
