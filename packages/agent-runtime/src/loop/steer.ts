/**
 * Steering (2026-11-29): the
 * person's messages sent while a turn runs reach the model at the next step boundary, after the round's tool results
 * and before the next model call, each exactly once and in the order they were sent. The host holds them (its queue)
 * and hands them over when the loop asks (`SteerFn`); what it hands over is taken, so a later ask never hands it again.
 *
 * A message that arrives after the last step (the model already answering for the last time) misses this turn: the host
 * starts the next turn with it instead, so nothing is lost.
 * A landed message is also kept on the turn (`Turn.steers`), so the next turns' history carries it where it landed.
 */
import type { ModelContent, ModelMessage } from '../ports.ts';
import type { AgentSession, TurnSteer } from '../types.ts';

/** One of the person's messages waiting for the running turn. */
export interface SteerMessage {
  readonly id: string;
  readonly text: string;
}

/**
 * Asked before each model call: the person's messages that arrived since the last ask, taken (empty: none). `atStep`:
 * how many steps the turn has so far (where they land). A host that fails hands over nothing this time.
 */
export type SteerFn = (session: AgentSession, atStep: number, signal: AbortSignal) => Promise<readonly SteerMessage[]>;

/** What the model is told the person said while it worked (machine text: the model reads it, the person never does). */
export const steerText = (text: string): string =>
  `<person_message sent_while_you_worked="true">\n${text}\n</person_message>\n` +
  'The person sent this while you were working. Take it into account from here on; it does not cancel the task.';

/** The model's content for the person's mid-turn messages, in order. */
export const steerContent = (steers: readonly Pick<TurnSteer, 'text'>[]): ModelContent[] =>
  steers.map((steer) => ({ type: 'text', text: steerText(steer.text) }));

/** Adds `content` to the last message when it is the person's (results, the opening), else as a message of its own. */
export function appendPersonContent(messages: ModelMessage[], content: readonly ModelContent[]): void {
  if (content.length === 0) return;
  const last = messages.at(-1);
  if (last?.role === 'user') messages[messages.length - 1] = { role: 'user', content: [...last.content, ...content] };
  else messages.push({ role: 'user', content: [...content] });
}

/**
 * The person's messages to hand the model now: asked of the host, added to `messages` (the call about to be made), and
 * answered as the turn's record of them (empty: none). A failing host hands over nothing; the turn carries on.
 */
export async function takeSteers(
  steer: SteerFn | undefined,
  session: AgentSession,
  atStep: number,
  signal: AbortSignal,
  messages: ModelMessage[],
): Promise<readonly TurnSteer[]> {
  if (steer === undefined) return [];
  let taken: readonly SteerMessage[];
  try {
    taken = await steer(session, atStep, signal);
  } catch {
    return [];
  }
  const landed = taken
    .filter((message) => message.text.trim() !== '')
    .map((message) => ({ id: message.id, text: message.text, afterStep: atStep }));
  appendPersonContent(messages, steerContent(landed));
  return landed;
}
