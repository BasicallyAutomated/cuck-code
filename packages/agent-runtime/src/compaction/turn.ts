/**
 * Compaction INSIDE a turn (2026-11-26: "build it now"). Masking (./mask.ts) keeps a long turn small by
 * stubbing old tool results (never the model's own calls: it copies them); this is the backstop for a turn so long that
 * even the stubs, the model's calls and words and the newest rounds outgrow the window (a multi-hour build in one turn): once one call
 * would carry more than `TURN_COMPACT_SHARE` of its model's window, the turn's older rounds are summarised into a
 * structured state (goal, plan and progress, files, decisions, problems, the next step) and the newest
 * `TURN_COMPACT_KEEP_ROUNDS` rounds are kept whole. Between turns, ./index.ts's turn-level compaction is unchanged.
 *
 * Only what is SENT changes: the turn's saved steps stay as they were, so a resumed turn rebuilds its messages from
 * them and compacts again when it needs to. The summary sits in the turn's opening message (roles still alternate:
 * the kept rounds start with an assistant message), and a later compaction folds the earlier summary into its own.
 */
import type { AgentSession } from '../types.ts';
import type { ModelContent, ModelMessage, ModelUsage, RuntimePorts } from '../ports.ts';
import { callTarget, MASK_STUB_PREFIX, messageTokens } from './mask.ts';

/** The share of the model's window one call may carry before the turn's older rounds are summarised. */
export const TURN_COMPACT_SHARE = 0.7;
/** The newest rounds (an assistant message and the results that answered it) always sent whole. */
export const TURN_COMPACT_KEEP_ROUNDS = 8;
/** The window assumed when the model's is not known (as masking assumes). */
const DEFAULT_WINDOW_TOKENS = 200_000;
/** Every in-turn summary starts with this (a later compaction finds and folds it). */
export const TURN_SUMMARY_PREFIX = '[The work of this turn so far, summarised to save context. ';
/** The summariser's input is bounded: each result and each message is clipped to this many characters. */
const RESULT_CLIP = 600;
const TEXT_CLIP = 2_000;
/** The largest summariser input in characters (about 60k tokens): the oldest of an even longer span is dropped. */
const SPAN_MAX_CHARS = 240_000;

/** The call size, in tokens, past which a turn compacts (`TURN_COMPACT_SHARE` of the window). */
export function turnCompactStart(contextWindowTokens: number | null): number {
  const window = contextWindowTokens !== null && contextWindowTokens > 0 ? contextWindowTokens : DEFAULT_WINDOW_TOKENS;
  return Math.floor(window * TURN_COMPACT_SHARE);
}

/**
 * Where the summarised span ends: the index of the first kept assistant message, so the span is
 * `messages[turnStart + 1 .. cut)` and the kept rounds start with an assistant message. Null when the turn has no
 * more than `keepRounds` rounds after its opening (nothing worth summarising).
 */
export function turnCompactCut(
  messages: readonly ModelMessage[],
  turnStart: number,
  keepRounds = TURN_COMPACT_KEEP_ROUNDS,
): number | null {
  const assistants: number[] = [];
  for (let at = turnStart + 1; at < messages.length; at += 1)
    if (messages[at]?.role === 'assistant') assistants.push(at);
  if (assistants.length <= keepRounds) return null;
  return assistants[assistants.length - keepRounds] ?? null;
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** One block as the summariser reads it: the model's words whole-ish, each call by its target, each result clipped. */
function renderBlock(role: ModelMessage['role'], block: ModelContent, names: ReadonlyMap<string, string>): string {
  switch (block.type) {
    case 'text':
      return block.text.startsWith(TURN_SUMMARY_PREFIX)
        ? ''
        : `${role === 'assistant' ? 'AGENT' : 'NOTE'}: ${clip(block.text, TEXT_CLIP)}`;
    case 'tool_use':
      return `CALL ${block.name} ${callTarget(block.input)}`.trimEnd();
    case 'tool_result': {
      const name = names.get(block.toolUseId) ?? 'tool';
      const body = block.content.startsWith(MASK_STUB_PREFIX) ? '(output cleared)' : clip(block.content, RESULT_CLIP);
      return `RESULT ${name}${block.isError ? ' (FAILED)' : ''}: ${body}`;
    }
    case 'image':
      return '[an image]';
  }
}

/** The span as plain text for the summariser, newest kept when it is longer than `SPAN_MAX_CHARS`. */
export function renderTurnSpan(span: readonly ModelMessage[]): string {
  const names = new Map<string, string>();
  for (const message of span)
    for (const block of message.content) if (block.type === 'tool_use') names.set(block.id, block.name);
  const lines: string[] = [];
  for (const message of span)
    for (const block of message.content) {
      const line = renderBlock(message.role, block, names);
      if (line !== '') lines.push(line);
    }
  const text = lines.join('\n');
  return text.length <= SPAN_MAX_CHARS ? text : `(earliest steps dropped)\n${text.slice(text.length - SPAN_MAX_CHARS)}`;
}

/** The earlier in-turn summary carried in the turn's opening message, or null. */
export function earlierTurnSummary(opening: ModelMessage | undefined): string | null {
  const block = opening?.content.find((part) => part.type === 'text' && part.text.startsWith(TURN_SUMMARY_PREFIX));
  return block?.type === 'text' ? block.text : null;
}

export const TURN_SUMMARY_SYSTEM = [
  "You compress an AI coding agent's work in progress on ONE task, so it can continue from your summary alone: the",
  'steps you are given are about to leave its context. Write in these sections, specific and factual (file paths,',
  'function names, commands, test counts, error messages), never inventing anything the steps do not show:',
  '1. Goal: what the person asked for, in a sentence or two.',
  '2. Plan and progress: the steps, each marked done, in progress or not started.',
  '3. Files: every file created or changed, and what it now holds or does.',
  '4. Decisions and conventions: choices made and why (structure, names, libraries, settings).',
  '5. Problems: what failed, how it was solved, and anything still failing or unverified.',
  '6. Next step: exactly what the agent was about to do.',
  'If an earlier summary is given, fold it in: the result replaces it. Plain text, no preamble.',
].join('\n');

/** The summary of `span` (on top of `earlier`), or null when the summariser did not answer. */
export async function summariseTurnSpan(
  ports: Pick<RuntimePorts, 'model'>,
  session: AgentSession,
  goal: string,
  earlier: string | null,
  span: readonly ModelMessage[],
  signal: AbortSignal,
): Promise<string | null> {
  const request = [
    `The person's request (the turn's opening):\n${clip(goal, 6_000)}`,
    ...(earlier === null ? [] : [`An earlier summary of this turn:\n${earlier}`]),
    `The steps to summarise, oldest first:\n${renderTurnSpan(span)}`,
  ].join('\n\n');
  try {
    let text = '';
    let ended = false;
    for await (const event of ports.model.stream({
      ledger: session.ledger,
      tier: { tier: 'fast', reason: 'compaction summary' },
      modelId: null,
      system: TURN_SUMMARY_SYSTEM,
      messages: [{ role: 'user', content: [{ type: 'text', text: request }] }],
      tools: [],
      signal,
    })) {
      if (event.type === 'text.delta') text += event.text;
      if (event.type === 'done') ended = event.stopReason === 'end_turn' || event.stopReason === 'max_tokens';
    }
    return ended && text.trim() !== '' ? text.trim() : null;
  } catch {
    return null;
  }
}

/**
 * The turn's messages with `[turnStart + 1, cut)` replaced by `summary`, which goes into the opening message (an
 * earlier in-turn summary there is replaced): the history before the turn, the opening, then the kept rounds.
 */
export function withTurnSummary(
  messages: readonly ModelMessage[],
  turnStart: number,
  cut: number,
  summary: string,
): ModelMessage[] {
  const opening = messages[turnStart];
  if (opening === undefined) return [...messages];
  const text = `${TURN_SUMMARY_PREFIX}Earlier steps were left out; this is where the work stands.]\n${summary}`;
  const content = [
    ...opening.content.filter((part) => !(part.type === 'text' && part.text.startsWith(TURN_SUMMARY_PREFIX))),
    { type: 'text' as const, text },
  ];
  return [...messages.slice(0, turnStart), { role: opening.role, content }, ...messages.slice(cut)];
}

/**
 * How many real tokens one estimated token is, measured on the last call: its whole prompt as the vendor counted it
 * (read fresh, from the cache and into it) over `messageTokens` of what it was sent. Four characters a token
 * undercounts code on some tokenizers: in test 5d (Qwen3.8 27B, 2026-11-27) a call estimated at 183.5k was ~248k real
 * tokens of a 262,144 window, so the turn compacted with ~14k left for the reply and the summariser could not fit
 * beside it. Never under 1 (a turn never compacts later than the estimate alone says), never over 3; null when the
 * call reported no usage or was too small to measure.
 */
export function tokenRatio(usage: ModelUsage | null | undefined, estimatedTokens: number): number | null {
  if (usage === null || usage === undefined || estimatedTokens < 1_000) return null;
  const real = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  if (real <= 0) return null;
  return Math.min(3, Math.max(1, real / estimatedTokens));
}

/**
 * Whether one call of this size should compact first (`fixedChars`: the system prompt and the tool list), its
 * estimate scaled by the last call's measured `ratio` (`tokenRatio`).
 */
export function turnNeedsCompaction(
  messages: readonly ModelMessage[],
  fixedChars: number,
  contextWindowTokens: number | null,
  ratio = 1,
): boolean {
  return messageTokens(messages, fixedChars) * ratio > turnCompactStart(contextWindowTokens);
}
