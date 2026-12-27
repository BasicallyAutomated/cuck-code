/**
 * What a compaction keeps, by SIZE (2026-11-30). The
 * newest turns used to be kept whole, four of them, whatever they held: one agent turn can hold hundreds of tool calls
 * and their outputs, so the four kept turns were ~535k tokens and the summary stood in for almost nothing. Now:
 *
 *  - **The newest material up to `keepRecentTokens` is kept verbatim**, counted round by round from the newest (a round:
 *    the model's message and the results that answered it, never split), so the cut can fall INSIDE a turn, even the
 *    newest one. Everything older is summarised. A turn cut in two keeps its later rounds after the summary, opened by
 *    the person's request restated (`continuedOpening`), so roles still alternate and the model knows what it was for.
 *  - **In what is kept, long results beyond the newest `keepWholeResults` are sent as stand-ins**: the masking stub
 *    (./mask.ts › maskStub, as a masked result inside a turn, plus whether it worked) saying what ran, whether it failed, how
 *    big its answer was and how to have it again (a read is called again; anything else re-run only if it is safe).
 *    Which results are stand-ins is decided at the compaction and journalled with it (`shrunk`), so every later turn
 *    sends the kept span the same bytes (a vendor's prompt cache keeps hitting) until the next compaction.
 *  - **The counts are what is sent**: `historyTokens` measures the history messages a turn sends (the summary's two
 *    messages and the kept span, stand-ins and all), before and after, so the divider's "before → after" is honest.
 *
 * The summary still goes into the MESSAGES and the system prompt is never touched (./index.ts's header). Pure.
 */
import { appendPersonContent } from '../loop/steer.ts';
import { historyMessages, stepMessages } from '../loop/history.ts';
import type { ModelContent, ModelMessage } from '../ports.ts';
import type { Turn } from '../types.ts';
import { DEFAULT_MASK, isErrorResult, maskStub, messageTokens } from './mask.ts';

export interface CompactionPolicy {
  /** Above this many estimated tokens of history (as it is sent), older material is summarised. */
  readonly budgetTokens: number;
  /** About how much of the newest material is kept verbatim after a compaction (the rest is summarised). */
  readonly keepRecentTokens: number;
  /** The newest results in what is kept that are always sent whole; older long ones become stand-ins. */
  readonly keepWholeResults: number;
}

/**
 * 30k kept: a few rounds of real work and the newest results whole, a fraction of any window (the in-turn backstop,
 * ./turn.ts, starts at 70% of one). The newest results kept whole are masking's (`DEFAULT_MASK.keepRecent`).
 */
export const DEFAULT_COMPACTION: CompactionPolicy = {
  budgetTokens: 120_000,
  keepRecentTokens: 30_000,
  keepWholeResults: DEFAULT_MASK.keepRecent,
};

/** A result shorter than this stays whole (its stand-in would save nothing): masking's threshold. */
const SHRINK_MIN_CHARS = DEFAULT_MASK.minChars;
/** A request restated before a cut turn's later rounds is clipped to this many characters (about 2k tokens). */
const OPENING_CLIP = 8_000;

/**
 * Where a summary ends: every turn before `turnId`, and `turnId`'s steps before `step` (absent: the whole turn). A
 * `step` is always a model step's index, so a call and its result are never on two sides of it.
 */
export interface CompactionMark {
  readonly turnId: string;
  readonly step?: number;
}

/** What a turn sends after the summary: the turns, the first possibly from a later step, and the stand-ins. */
export interface KeptHistory {
  readonly turns: readonly Turn[];
  /** The first turn is sent from this step (0: whole, opened by its request; more: `continuedOpening` restates it). */
  readonly fromStep: number;
  /** Call ids whose results are sent as stand-ins. */
  readonly shrunk: ReadonlySet<string>;
}

export interface CompactionPlan {
  /** What to summarise now, oldest first (the first and last may be part of a turn), or empty when it fits. */
  readonly summarise: readonly Turn[];
  /** Where the new summary will end; null when there is nothing to summarise. */
  readonly through: CompactionMark | null;
  /** What is sent after the summary. */
  readonly keep: KeptHistory;
}

/** A turn's steps from `from` to `to`, its steers moved with them (a steer before `from` stays with the earlier part). */
function sliceTurn(turn: Turn, from: number, to: number = turn.steps.length): Turn {
  if (from === 0 && to >= turn.steps.length) return turn;
  const steps = turn.steps.slice(from, to);
  const steers = (turn.steers ?? [])
    .filter((steer) => steer.afterStep >= from && (to >= turn.steps.length || steer.afterStep < to))
    .map((steer) => ({ ...steer, afterStep: steer.afterStep - from }));
  const { steers: _steers, ...rest } = turn;
  return { ...rest, steps, ...(steers.length === 0 ? {} : { steers }) };
}

/** What opens a turn's later rounds when its earlier ones were summarised: the request, restated (clipped). */
export function continuedOpening(input: string): string {
  const request = input.length <= OPENING_CLIP ? input : `${input.slice(0, OPENING_CLIP - 1)}…`;
  return `[Continuing the work on this request; its earlier steps are in the summary above.]\n${request}`;
}

/** The kept span as messages: the first turn's later rounds after its restated request, then the turns whole. */
export function keptMessages(keep: KeptHistory): ModelMessage[] {
  const [first, ...rest] = keep.turns;
  if (first === undefined) return [];
  const messages: ModelMessage[] = [];
  if (keep.fromStep > 0) {
    messages.push({ role: 'user', content: [{ type: 'text', text: continuedOpening(first.input) }] });
    const later = sliceTurn(first, keep.fromStep);
    const steps = stepMessages(later.steps, later.steers === undefined ? {} : { steers: later.steers });
    if (steps[0]?.role === 'user') appendPersonContent(messages, steps.shift()?.content ?? []);
    messages.push(...steps);
    messages.push(...historyMessages(rest));
  } else messages.push(...historyMessages(keep.turns));
  return keep.shrunk.size === 0 ? messages : withStandIns(messages, keep.shrunk);
}

/** `messages` with the results of `shrunk` calls replaced by their stand-ins (an image that came with one, dropped). */
function withStandIns(messages: readonly ModelMessage[], shrunk: ReadonlySet<string>): ModelMessage[] {
  const calls = new Map<string, { readonly name: string; readonly input: unknown }>();
  for (const message of messages)
    for (const block of message.content) if (block.type === 'tool_use') calls.set(block.id, block);
  return messages.map((message) => {
    if (message.role !== 'user') return message;
    const content: ModelContent[] = [];
    let touched = false;
    for (let at = 0; at < message.content.length; at += 1) {
      const block = message.content[at];
      if (block === undefined) continue;
      if (block.type !== 'tool_result' || !shrunk.has(block.toolUseId)) {
        content.push(block);
        continue;
      }
      // The pictures that came with this result (they follow it in the same message).
      let images = 0;
      let chars = block.content.length;
      let next = message.content[at + 1];
      while (next?.type === 'image') {
        chars += next.data.length;
        images += 1;
        next = message.content[at + 1 + images];
      }
      const call = calls.get(block.toolUseId) ?? { name: 'a tool', input: null };
      const outcome = isErrorResult(block) ? 'failed' : 'ok';
      content.push({ ...block, content: maskStub(call.name, call.input, chars, images, false, outcome) });
      at += images;
      touched = true;
    }
    return touched ? { role: message.role, content } : message;
  });
}

/** The history a turn sends, in estimated tokens: the summary's two messages (when there is one) and the kept span. */
export function historyTokens(summaryChars: number | null, keep: KeptHistory): number {
  // The summary's messages are its text, the label before it and the acknowledgement (./index.ts › summaryMessages).
  const summary = summaryChars === null ? 0 : Math.ceil((summaryChars + SUMMARY_FRAME_CHARS) / 4);
  return summary + messageTokens(keptMessages(keep));
}

/** The characters `summaryMessages` adds around a summary's own text. */
const SUMMARY_FRAME_CHARS =
  '[Earlier in this session, summarised]\n'.length + 'Understood. Continuing from that summary.'.length;

/** One round (a model step and the results that answered it); a turn's first round also carries its request. */
interface Round {
  readonly turn: number;
  /** The step it starts at (a turn's first round: the step the turn is sent from). */
  readonly step: number;
  /** Its estimated tokens besides its results (the request, the model's words and calls, steers). */
  fixed: number;
  /** Its results: call id and estimated tokens. */
  readonly results: { readonly id: string; readonly tokens: number }[];
}

const tokens = (chars: number): number => Math.ceil(chars / 4);

/** What a result is sent as besides its value (`{"ok":false,…}` around a failure's message). */
const RESULT_FRAME_CHARS = 60;

/** The rounds of `turns` (the first from `fromStep`), oldest first, with what each costs. */
function roundsOf(turns: readonly Turn[], fromStep: number): Round[] {
  const rounds: Round[] = [];
  turns.forEach((turn, turnAt) => {
    const from = turnAt === 0 ? fromStep : 0;
    const opening = from === 0 ? turn.input : continuedOpening(turn.input);
    let current: Round = { turn: turnAt, step: from, fixed: tokens(opening.length), results: [] };
    const own: Round[] = [];
    let started = false;
    for (let at = from; at < turn.steps.length; at += 1) {
      const step = turn.steps[at];
      if (step === undefined) continue;
      if (step.kind === 'model') {
        if (started) {
          own.push(current);
          current = { turn: turnAt, step: at, fixed: 0, results: [] };
        }
        started = true;
        current.fixed += tokens(step.text.length);
        for (const call of step.toolCalls)
          current.fixed += tokens(call.name.length + JSON.stringify(call.input ?? {}).length);
        continue;
      }
      const value = step.outcome.ok ? JSON.stringify(step.outcome.value ?? null) : step.outcome.message;
      current.results.push({ id: step.call.id, tokens: tokens(value.length + RESULT_FRAME_CHARS) });
    }
    own.push(current);
    // A message the person sent while it worked goes with the round it was read before (or the turn's first one).
    for (const steer of turn.steers ?? []) {
      if (steer.afterStep < from) continue;
      const owner = own.findLast((round) => round.step <= steer.afterStep) ?? own[0];
      if (owner !== undefined) owner.fixed += tokens(steer.text.length);
    }
    rounds.push(...own);
  });
  return rounds;
}

/**
 * Where to cut `turns` (the first from `fromStep`): the newest rounds whose cost, verbatim, fits `keepRecentTokens`
 * (at least the newest round, whatever it costs). The budget is measured on the results WHOLE, so what is kept is the
 * newest material and nothing older is kept just because its stand-in is small (everything older is summarised);
 * the stand-ins then make the kept span smaller still. Answers the first kept round (its turn and step) and the
 * results to send as stand-ins: the long ones beyond the newest `keepWholeResults`.
 */
function cutBySize(
  turns: readonly Turn[],
  fromStep: number,
  policy: CompactionPolicy,
): { readonly turn: number; readonly step: number; readonly shrunk: ReadonlySet<string> } {
  const rounds = roundsOf(turns, fromStep);
  const shrunk = new Set<string>();
  let kept = 0;
  let seen = 0;
  let cut = { turn: turns.length, step: 0 };
  for (let at = rounds.length - 1; at >= 0; at -= 1) {
    const round = rounds[at];
    if (round === undefined) continue;
    const cost = round.results.reduce((sum, result) => sum + result.tokens, round.fixed);
    if (at < rounds.length - 1 && kept + cost > policy.keepRecentTokens) break;
    kept += cost;
    for (let index = round.results.length - 1; index >= 0; index -= 1) {
      const result = round.results[index];
      if (result === undefined) continue;
      if (seen >= policy.keepWholeResults && result.tokens * 4 >= SHRINK_MIN_CHARS) shrunk.add(result.id);
      seen += 1;
    }
    cut = { turn: round.turn, step: round.step };
  }
  return { ...cut, shrunk };
}

/** What follows the summary in force (`mark`, its stand-ins `shrunk`) when no new one is written. */
export function openHistory(
  turns: readonly Turn[],
  mark: CompactionMark | null,
  shrunk: ReadonlySet<string> = new Set(),
): KeptHistory {
  const at = mark === null ? -1 : turns.findIndex((turn) => turn.id === mark.turnId);
  const step = mark?.step;
  const partial = at >= 0 && step !== undefined && step < (turns[at]?.steps.length ?? 0);
  return { turns: turns.slice(partial ? at : at + 1), fromStep: partial ? step : 0, shrunk };
}

/**
 * What to summarise and what to keep. `mark` is where the summary in force ends (null: none) and `shrunk` its
 * stand-ins: while the history (that summary and everything after it, as sent) fits `budgetTokens`, nothing is
 * summarised and those stand-ins stay. Otherwise the newest material up to `keepRecentTokens` is kept (`cutBySize`)
 * and everything after the mark and before it is summarised. Nothing is ever summarised twice.
 */
export function planCompaction(
  turns: readonly Turn[],
  policy: CompactionPolicy,
  mark: CompactionMark | null,
  shrunk: ReadonlySet<string> = new Set(),
  summaryChars: number | null = null,
): CompactionPlan {
  const current = openHistory(turns, mark, shrunk);
  const { turns: open, fromStep } = current;
  const none: CompactionPlan = { summarise: [], through: null, keep: current };
  if (open.length === 0 || historyTokens(summaryChars, current) <= policy.budgetTokens) return none;
  const cut = cutBySize(open, fromStep, policy);
  if (cut.turn === 0 && cut.step <= fromStep) return none;
  const summarise: Turn[] = [];
  for (let index = 0; index <= Math.min(cut.turn, open.length - 1); index += 1) {
    const turn = open[index];
    if (turn === undefined) continue;
    const from = index === 0 ? fromStep : 0;
    const to = index === cut.turn ? cut.step : turn.steps.length;
    if (index === cut.turn && to === 0) break;
    const part = sliceTurn(turn, from, to);
    // A turn whose request an earlier summary already holds is continued, not asked again (`summaryRequestText`).
    summarise.push(from > 0 ? { ...part, input: '' } : part);
  }
  const last = open[cut.turn];
  const through: CompactionMark =
    last !== undefined && cut.step > 0 ? { turnId: last.id, step: cut.step } : { turnId: open[cut.turn - 1]?.id ?? '' };
  const keep: KeptHistory = { turns: open.slice(cut.turn), fromStep: cut.step, shrunk: cut.shrunk };
  return { summarise, through, keep };
}
