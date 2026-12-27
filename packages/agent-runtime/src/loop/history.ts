/** Turning saved turns back into the model's messages, and a call's outcome into its `tool_result`. */
import type { ModelContent, ModelMessage, ModelToolSpec } from '../ports.ts';
import type { AnyAgentTool } from '../tools/types.ts';
import type { Step, StepToolCall, StepToolOutcome, Turn, TurnSteer } from '../types.ts';
import { appendPersonContent, steerContent } from './steer.ts';

/**
 * One turn's steps as messages after its input: assistant text + calls, then the results, round by round. A call of
 * the last round with no result is answered "never ran" (`NOT_RUN_OUTCOME`), unless `lastRoundOpen`: a RESUMED turn
 * answers those calls itself (runs them, or reports one a restart cut off: `CUT_OFF_OUTCOME`), and a "never ran"
 * before that told the model a write that did happen had not, and to do it again (2026-11-26, engine.test.ts).
 * `steers`: the person's messages that landed in the turn (./steer.ts), each after its round's results, as it was sent.
 */
export function stepMessages(
  steps: readonly Step[],
  options: { readonly lastRoundOpen?: boolean; readonly steers?: readonly TurnSteer[] } = {},
): ModelMessage[] {
  const messages: ModelMessage[] = [];
  let results: ModelContent[] = [];
  // Calls of the last model step that have no result yet: a turn stopped (or a restart cut it) before they ran.
  let open: StepToolCall[] = [];
  const closeOpen = (): void => {
    for (const call of open) results.push(...toolResult(call, NOT_RUN_OUTCOME));
    open = [];
  };
  const steers = options.steers ?? [];
  steps.forEach((step, index) => {
    if (step.kind === 'model') {
      closeOpen();
      // A message the person sent while it worked: after the round's results (a tool result leads its message).
      results.push(...steerContent(steers.filter((steer) => steer.afterStep === index)));
      if (results.length > 0) messages.push({ role: 'user', content: results });
      results = [];
      const content: ModelContent[] = [];
      if (step.text !== '') content.push({ type: 'text', text: step.text });
      for (const call of step.toolCalls)
        content.push({ type: 'tool_use', id: call.id, name: call.name, input: call.input });
      if (content.length > 0) messages.push({ role: 'assistant', content });
      open = [...step.toolCalls];
    } else {
      open = open.filter((call) => call.id !== step.call.id);
      results.push(...toolResult(step.call, step.outcome));
    }
  });
  if (options.lastRoundOpen !== true) closeOpen();
  // One that landed after every step (the next call never answered): still the person's words, in order.
  results.push(...steerContent(steers.filter((steer) => steer.afterStep >= steps.length)));
  if (results.length > 0) messages.push({ role: 'user', content: results });
  return messages;
}

/**
 * What a call answers when its turn ended before it ran (stopped, or a restart): the model is told it never happened,
 * so it does not report work that was never done (2026-11-26: "✅ css/tokens.css" after a write that never ran).
 */
export const NOT_RUN_OUTCOME: StepToolOutcome = {
  ok: false,
  reason: 'failed',
  message:
    'this call never ran: the reply ended (stopped, or Cuck Code restarted) before it did. Nothing it would have ' +
    'done happened; do it again if it is still needed.',
};

export function historyMessages(turns: readonly Turn[]): ModelMessage[] {
  const messages: ModelMessage[] = [];
  for (const turn of turns) {
    messages.push({ role: 'user', content: [{ type: 'text', text: turn.input }] });
    const steps = stepMessages(turn.steps, turn.steers === undefined ? {} : { steers: turn.steers });
    // A message that landed before the first call joins the turn's opening one, as it did in the turn itself.
    const first = steps[0];
    if (first?.role === 'user') {
      appendPersonContent(messages, first.content);
      steps.shift();
    }
    messages.push(...steps);
  }
  return messages;
}

/**
 * A tool's answer as the model sees it: the `tool_result` block, and, when the value carries an `image`
 * (`{ mediaType, data }`, what `read_image` returns), the picture itself as an image block right after it, with the
 * base64 left out of the result text.
 */
export function toolResult(call: StepToolCall, outcome: StepToolOutcome): ModelContent[] {
  if (!outcome.ok) {
    const content = JSON.stringify({
      ok: false,
      error: outcome.reason,
      reason: outcome.reason,
      message: outcome.message,
    });
    return [{ type: 'tool_result', toolUseId: call.id, content, isError: true }];
  }
  const image = imageOf(outcome.value);
  if (image === null)
    return [
      { type: 'tool_result', toolUseId: call.id, content: JSON.stringify(outcome.value ?? null), isError: false },
    ];
  const { image: _image, ...rest } = outcome.value as Record<string, unknown>;
  return [
    { type: 'tool_result', toolUseId: call.id, content: JSON.stringify(rest), isError: false },
    { type: 'image', mediaType: image.mediaType, data: image.data },
  ];
}

function imageOf(value: unknown): { readonly mediaType: string; readonly data: string } | null {
  if (typeof value !== 'object' || value === null) return null;
  const image = (value as { readonly image?: unknown }).image;
  if (typeof image !== 'object' || image === null) return null;
  const { mediaType, data } = image as { readonly mediaType?: unknown; readonly data?: unknown };
  return typeof mediaType === 'string' && typeof data === 'string' ? { mediaType, data } : null;
}

/** A tool's value that says the turn must wait for a person (`ask_user`). */
export function isParked(value: unknown): boolean {
  return typeof value === 'object' && value !== null && (value as { readonly parked?: unknown }).parked === true;
}

/** True when the last round of `steps` (the tool steps after the last model step) parked the turn. */
export function parkedLastRound(steps: readonly Step[]): boolean {
  const lastModel = steps.findLastIndex((step) => step.kind === 'model');
  return steps
    .slice(lastModel + 1)
    .some((step) => step.kind === 'tool' && step.outcome.ok && isParked(step.outcome.value));
}

export function specOf(tool: AnyAgentTool, wording: (description: string) => string): ModelToolSpec {
  return { name: tool.name, description: wording(tool.description), inputSchema: tool.inputJsonSchema };
}

/** What a call cut off by an engine restart answers: it is never run again, and the model is told to check. */
export const CUT_OFF_OUTCOME: StepToolOutcome = {
  ok: false,
  reason: 'failed',
  message:
    'internal: host restarted while this call ran; it was NOT run again. Check its effect (read the file, the ' +
    'status) before you retry it.',
};

/** Adds tool results after the last message, merging into it when it already holds results (one user message). */
export function appendResults(messages: ModelMessage[], results: readonly ModelContent[]): void {
  const last = messages.at(-1);
  if (
    last?.role === 'user' &&
    last.content.every((content) => content.type === 'tool_result' || content.type === 'image')
  ) {
    messages[messages.length - 1] = { role: 'user', content: [...last.content, ...results] };
  } else messages.push({ role: 'user', content: results });
}
