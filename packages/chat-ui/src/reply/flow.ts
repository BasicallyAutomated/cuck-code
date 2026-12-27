/**
 * A reply as what it draws, in the order it happened: ONE model of a reply for every view of it (2026-11-30, the
 * owner: the desk and the phone chats share one model, so a change to the order updates both). The desk transcript
 * draws it as cards (src/app/message-parts/ReplyFlow.tsx), the phone's timeline as one entry per row
 * (../PhoneSession/timeline.ts); only how each row looks differs between them.
 *
 * 2026-11-29, the owner. So: its reasoning, its words, the tools it called and its own cards, each where it sits in the
 * reply's parts.
 *
 * The parts are already in that order, live and saved alike (server/features/sessions/view.ts): a model call's
 * reasoning is one thinking part, each stretch of words between other parts one `text` part
 * (src/api/contract/stream.ts). So a reply's reasoning reads as one block per stretch (thinking parts side by side
 * join: a reply saved before parts grew in place held one per word), and each stretch of words is its own render
 * document (the host's `textKey`), streamed into while the reply runs. A reply with no text part (saved before words
 * were placed, or a host whose stream never places them) has its words last, from `content`, in the reply's own
 * document. Pure: the same message and options always give the same items.
 */
import type { AgentPart, AgentPartType, Message, MessagePart } from '../types.ts';

export type ThinkingPart = Extract<MessagePart, { readonly type: 'thinking' }>;
type ToolCallPart = Extract<MessagePart, { readonly type: 'tool_call' }>;
type ToolResultPart = Extract<MessagePart, { readonly type: 'tool_result' }>;

/**
 * The parts only the Chat tab's replies carry that are drawn where they came (2026-12-02, one chat everywhere): a
 * document the reply wrote (its canvas card), the pictures it made, an app it built, an approval it asks for, a
 * research run's progress. The rest of the chat-only kinds belong to the whole reply and are never items: its sources
 * (numbered like the markers in its words), the files it carries and a messenger call log.
 */
const PLACED_TYPES = {
  document: true,
  image_generation: true,
  app: true,
  approval_request: true,
  research_progress: true,
} as const;
export type PlacedPart = Extract<MessagePart, { readonly type: keyof typeof PLACED_TYPES }>;
const isPlacedPart = (part: MessagePart): part is PlacedPart => Object.hasOwn(PLACED_TYPES, part.type);

/** Every agent part type, so a new one cannot be missed here (the contract's AGENT_PART_TYPES, by type). */
const AGENT_TYPES = {
  plan: true,
  file_edit: true,
  command: true,
  permission_request: true,
  test_run: true,
  checkpoint: true,
  subagent_started: true,
  subagent_result: true,
  question: true,
  known_unknowns: true,
  plan_step: true,
  review_hunk: true,
  question_batch: true,
  hand_back: true,
  choice_pick: true,
  model_route: true,
  hub_approval: true,
  hub_publish: true,
  steer: true,
  peer_message: true,
} as const satisfies Readonly<Record<AgentPartType, true>>;

export const isAgentPart = (part: MessagePart): part is AgentPart => Object.hasOwn(AGENT_TYPES, part.type);

/** What a host decides about a reply's drawing (its capabilities, its render documents, its own cards). */
export interface ReplyFlowOptions {
  /** Whether replies show their reasoning at all (the app's `chat.thinking`). */
  readonly showThinking: boolean;
  /** The render document of the stretch of words at `index` in the parts of the reply whose row key is `rowKey`. */
  readonly textKey: (rowKey: string, index: number) => string;
  /** Tools whose own card shows them (a command card, live): their calls get no tool item of their own. */
  readonly ownCardTools: ReadonlySet<string>;
  /**
   * Which parts the host draws at all (its capabilities): a part it does not draw is passed over like a tool's result,
   * breaking no stretch of reasoning. Absent: every part but the chat-only placed kinds (`PlacedPart`), which only a
   * host that names them draws.
   */
  readonly draws?: (part: MessagePart) => boolean;
}

/** A reply's cards: its agent parts and its tool calls, in the order they happened. */
export type ReplyItem =
  | { readonly kind: 'agent'; readonly part: AgentPart }
  /** A tool it called, from the moment the model decided on it (`result` null: still running). */
  | { readonly kind: 'tool'; readonly call: ToolCallPart; readonly result: ToolResultPart | null }
  /** A chat-only part drawn where it came (`at`: its index in the reply's parts, its key in the row). */
  | { readonly kind: 'part'; readonly part: PlacedPart; readonly at: number };

/** Everything a reply draws, in the order it happened: its cards, its reasoning and its words. */
export type ReplyFlowItem =
  | ReplyItem
  /**
   * One stretch of reasoning (`at`: its first part's index, its key in the row). `last`: nothing came after it yet,
   * so while the reply runs it may still be thinking; anything after it means it is over.
   */
  | { readonly kind: 'thinking'; readonly part: ThinkingPart; readonly at: number; readonly last: boolean }
  /** One stretch of words: its render document (`key`), and its text (shown plain until the render is in). */
  | { readonly kind: 'text'; readonly key: string; readonly text: string };

/** The reply's row key (its render document): its client id when it has one. */
export const replyRowKey = (message: Message): string => message.clientMessageId ?? message.id;

/** Whether the reply's parts place its words (a reply saved before they did has them only in `content`). */
export const placesWords = (message: Message): boolean => message.parts?.some((part) => part.type === 'text') ?? false;

/**
 * A reply's reasoning as the one block its row draws. Each run holds thinking parts that sat side by side: one part per
 * model call today (growing as it streams), or, in a reply saved before parts grew in place, one part per streamed
 * word, so a run's parts join with nothing between them. Runs (model calls, with tool calls between) join by a blank
 * line. It is over once every part is (each carries `durationMs`): their times add up.
 */
export function joinedThinking(runs: readonly (readonly ThinkingPart[])[]): ThinkingPart | null {
  const thoughts = runs.flat();
  const [first, ...rest] = thoughts;
  if (first === undefined) return null;
  if (rest.length === 0) return first;
  const text = runs
    .map((run) =>
      run
        .map((part) => part.text)
        .join('')
        .trim(),
    )
    .filter((piece) => piece !== '')
    .join('\n\n');
  const done = thoughts.every((part) => part.durationMs !== undefined);
  const durationMs = thoughts.reduce((sum, part) => sum + (part.durationMs ?? 0), 0);
  return done ? { type: 'thinking', text, durationMs } : { type: 'thinking', text };
}

/**
 * A reply in order: each part where it is, a tool call with its result (a call no agent card already shows: 2026-11-25,
 * a read, a search or a write ran with nothing on screen until the reply ended), reasoning side by side as one block,
 * each stretch of words. What still waits for the person (an open question) goes last, just above the reply's last
 * words: a Claude Code run's questions are filed early in its reply, so after a reload a long reply drew them above
 * hundreds of tool calls, out of sight (2026-11-28: two cards at parts 1 and 2 of 489).
 */
export function replyFlowOf(message: Message, options: ReplyFlowOptions): ReplyFlowItem[] {
  const parts = message.parts ?? [];
  const results = new Map<string, ToolResultPart>();
  for (const part of parts) if (part.type === 'tool_result') results.set(part.toolCallId, part);
  const key = replyRowKey(message);
  const items: ReplyFlowItem[] = [];
  /** The reasoning being gathered: its parts side by side, and where it began. */
  let thinking: { readonly at: number; readonly parts: ThinkingPart[] } | null = null;
  const endThinking = (last: boolean): void => {
    if (thinking === null) return;
    const part = joinedThinking([thinking.parts]);
    if (part !== null) items.push({ kind: 'thinking', part, at: thinking.at, last });
    thinking = null;
  };
  parts.forEach((part, index) => {
    if (options.draws !== undefined && !options.draws(part)) return;
    if (part.type === 'thinking') {
      if (!options.showThinking) return;
      thinking ??= { at: index, parts: [] };
      thinking.parts.push(part);
      return;
    }
    // A part a reply does not draw (a tool's result: drawn with its call; a divider) breaks no stretch of reasoning.
    const item = itemOf(part, index, key, results, options);
    if (item === null) return;
    endThinking(false);
    items.push(item);
  });
  endThinking(true);
  if (!placesWords(message) && message.content !== '') items.push({ kind: 'text', key, text: message.content });
  return withWaitingLast(items);
}

function itemOf(
  part: MessagePart,
  index: number,
  key: string,
  results: ReadonlyMap<string, ToolResultPart>,
  options: ReplyFlowOptions,
): ReplyFlowItem | null {
  if (isAgentPart(part)) return { kind: 'agent', part };
  if (part.type === 'tool_call')
    return options.ownCardTools.has(part.name)
      ? null
      : { kind: 'tool', call: part, result: results.get(part.id) ?? null };
  // A stretch still being written is sent empty (its words stream into its document): it is drawn all the same.
  if (part.type === 'text') return { kind: 'text', key: options.textKey(key, index), text: part.text };
  if (isPlacedPart(part)) return options.draws === undefined ? null : { kind: 'part', part, at: index };
  return null;
}

const isWaiting = (item: ReplyFlowItem): boolean =>
  item.kind === 'agent' && item.part.type === 'question' && item.part.status === 'pending';

/** Open questions moved to just above the reply's last words (the stretch it ends with), else to its end. */
function withWaitingLast(items: ReplyFlowItem[]): ReplyFlowItem[] {
  const waiting = items.filter(isWaiting);
  if (waiting.length === 0) return items;
  const rest = items.filter((item) => !isWaiting(item));
  const end = rest.at(-1)?.kind === 'text' ? rest.length - 1 : rest.length;
  return [...rest.slice(0, end), ...waiting, ...rest.slice(end)];
}

type ToolFlowItem = Extract<ReplyFlowItem, { readonly kind: 'tool' }>;
/** What folds under a row of calls: the calls and the reasoning between them. */
export type FoldedItem = ToolFlowItem | Extract<ReplyFlowItem, { readonly kind: 'thinking' }>;

/** What a reply draws, row by row: an item where it is, or the row its folded calls (and reasoning between) go under. */
export type FlowRow =
  | ReplyFlowItem
  | {
      readonly kind: 'group';
      readonly entries: readonly FoldedItem[];
      /** The folded calls are a running reply's earlier ones (the newest are drawn below). */
      readonly earlier: boolean;
    };

const isFolded = (item: ReplyFlowItem): item is FoldedItem => item.kind === 'tool' || item.kind === 'thinking';

/**
 * The rows of a reply's items. What folds is every call of a finished reply that made more than one, a running reply's
 * all but its newest `liveTail`. The row stands where the first folded call was and holds the folded calls with the
 * reasoning between them; the words and cards between them follow it, in their order.
 */
export function flowRows(items: readonly ReplyFlowItem[], streaming: boolean, liveTail: number): FlowRow[] {
  const tools = items.filter((item): item is ToolFlowItem => item.kind === 'tool');
  const folded = streaming ? tools.slice(0, Math.max(0, tools.length - liveTail)) : tools.length > 1 ? tools : [];
  const first = folded[0];
  const last = folded.at(-1);
  if (first === undefined || last === undefined) return [...items];
  const from = items.indexOf(first);
  const to = items.indexOf(last);
  const inside = items.slice(from, to + 1);
  return [
    ...items.slice(0, from),
    { kind: 'group', entries: inside.filter(isFolded), earlier: streaming },
    ...inside.filter((item) => !isFolded(item)),
    ...items.slice(to + 1),
  ];
}

/** A row's key in its reply: what it is of (a card's id, a call's id, a stretch's place in the parts). */
export function flowRowKey(row: FlowRow): string {
  switch (row.kind) {
    case 'agent':
      return row.part.id;
    case 'tool':
      return row.call.id;
    case 'thinking':
      return `thinking-${String(row.at)}`;
    case 'text':
      return row.key;
    case 'part':
      return `part-${String(row.at)}`;
    case 'group':
      return `tools-${row.entries.find((entry): entry is ToolFlowItem => entry.kind === 'tool')?.call.id ?? ''}`;
  }
}
