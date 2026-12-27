/**
 * A model call that hits its output limit (`max_tokens`; apphost, 2026-11-25: GLM 5.3 wrote 8,192 tokens of a
 * write_file call and the turn ended `interrupted`) does not end the turn:
 *
 *   - plain text: the partial answer goes back as the assistant's and the model is asked to continue where it stopped;
 *   - cut inside a call's arguments: that call is NOT run (its arguments are incomplete); the model is told, in the
 *     call's own tool result, that it was cut off and to split the change into smaller writes or edits. Calls of the
 *     same answer that arrived whole run as usual;
 *   - only after `MAX_OUTPUT_LIMIT_CONTINUES` hits in a row does the turn end, saying what to do about it.
 */
import type { ModelMessage } from '../ports.ts';
import type { StepToolCall, StepToolOutcome } from '../types.ts';

/** How many output-limit hits in a row the turn continues through; the next one ends it. */
export const MAX_OUTPUT_LIMIT_CONTINUES = 3;

const CUT_MARK = 'its arguments were cut off at the output limit';

/** What a cut call is saved and sent back with in place of its partial arguments (kept small: it stays in history). */
export const CUT_CALL_INPUT: Readonly<Record<'cut_off', string>> = { cut_off: CUT_MARK };

/** Whether a call is one the output limit cut (never run). */
export function isCutCall(call: StepToolCall): boolean {
  const input = call.input as { readonly cut_off?: unknown } | null;
  return typeof input === 'object' && input !== null && input.cut_off === CUT_MARK;
}

/**
 * The calls of an answer the output limit cut: the call being written when it hit (one still drafting, else the last
 * that arrived, whose arguments are the ones cut) carries `CUT_CALL_INPUT`; the others are as they arrived.
 */
export function cutRoundCalls(
  calls: readonly StepToolCall[],
  drafting: { readonly id: string; readonly name: string } | null,
): readonly StepToolCall[] {
  if (drafting !== null) return [...calls, { id: drafting.id, name: drafting.name, input: CUT_CALL_INPUT }];
  const last = calls.at(-1);
  if (last === undefined) return calls;
  return [...calls.slice(0, -1), { ...last, input: CUT_CALL_INPUT }];
}

const limitOf = (tokens: number | null): string => (tokens === null ? '' : ` (${String(tokens)} tokens)`);

/** The cut call's result: not run, and how to do the change instead. */
export function cutCallOutcome(tokens: number | null): StepToolOutcome {
  return {
    ok: false,
    reason: 'failed',
    message:
      `internal: this call was cut off at your output limit${limitOf(tokens)} while you wrote its arguments, so it ` +
      'was NOT run. Split the change into smaller calls: write a large file in parts (write the first part, then add ' +
      'the rest with edits), or use edit for one section at a time.',
  };
}

/** What the model is asked after a plain-text answer the limit cut. */
export const CONTINUE_PROMPT =
  'Your answer was cut off at your output limit. Continue exactly where it stopped, without repeating what you ' +
  'already wrote. If you were about to make a large change, make it in smaller steps.';

/** Sends the cut answer back as the assistant's (unless the history already ends with it) and asks it to continue. */
export function askToContinue(messages: ModelMessage[], text: string): void {
  if (messages.at(-1)?.role !== 'assistant')
    messages.push({ role: 'assistant', content: [{ type: 'text', text: text === '' ? '(cut off)' : text }] });
  messages.push({ role: 'user', content: [{ type: 'text', text: CONTINUE_PROMPT }] });
}

/** Why the turn ended after the model kept hitting its limit. */
export const outputLimitLine = (tokens: number | null): string =>
  `The model kept hitting its output limit${limitOf(tokens)}. Try a model with a larger output limit, or ask it to ` +
  'work in smaller steps.';
