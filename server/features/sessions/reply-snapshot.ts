/**
 * A page re-attaching to a reply (`SendCodeMessageRequest.snapshot`) gets the reply as it stands, not its history.
 *
 * 2026-11-29, the owner. It was: a page that opened a chat whose reply was running followed the reply from its
 * first event, so the reply it had just drawn from the page emptied (`message.created` with no parts) and grew back
 * one event at a time. Measured on the owner's engine the same day, a running reply had sent 5,543 stream events,
 * 61.7 MB of them (a thinking part is sent again whole as it grows), and another 12,624 events, 214.6 MB; the reply as
 * it stood was 0.4 and 0.7 MB.
 *
 * So the events a run recorded before the page came are folded here, through the same `streamEventsOf` a live reply
 * goes through, into one head: the reply's words (`content`) and parts so far, then what still has to be said after
 * it, in order: the stretch of words still open, sent again whole (its words then stream on into its own document,
 * src/api/worker/reply-text-docs.ts), what the turn is doing now, a client-hosted call still asked for, and the end
 * when the reply already ended. The live events follow from the next offset, so nothing is lost or said twice.
 */
import type { RuntimeEvent } from '@cuckcode/agent-runtime';
import type { MessagePart, StreamEvent } from '../../../src/api/contract/index.ts';
import { streamEventsOf, type ReplyStreamState } from './view.ts';

export interface FoldedReply {
  /** The turn's id, from its `turn.started` (where the reply sits among the saved turns). */
  readonly turnId: string;
  /** The reply's words so far: its deltas end to end (what `message.created` carries as `content`). */
  readonly content: string;
  /** Its parts so far (a copy: `state.parts` grows on with the live events). */
  readonly parts: readonly MessagePart[];
  /** What goes out right after the head, in order. */
  readonly after: readonly StreamEvent[];
}

/**
 * Folds a run's recorded events into the reply as it stands, advancing `state` as their stream would have; null when
 * none of them is the turn's start (the reply's place is not known yet: the caller follows the events one by one).
 */
export function foldRecorded(events: readonly RuntimeEvent[], state: ReplyStreamState): FoldedReply | null {
  const started = events.find((event) => event.type === 'turn.started');
  if (started?.type !== 'turn.started') return null;
  let content = '';
  let activity: StreamEvent | null = null;
  const rest: StreamEvent[] = [];
  for (const event of events) {
    for (const out of streamEventsOf(event, state)) {
      if (out.type === 'message.delta') content += out.delta;
      else if (out.type === 'message.activity') activity = out;
      // A part is in `state.parts` already (each event set it at its index).
      else if (out.type !== 'message.part') rest.push(out);
    }
  }
  const ended = rest.some(
    (out) => out.type === 'message.completed' || out.type === 'message.stopped' || out.type === 'message.error',
  );
  const after: StreamEvent[] = [];
  const open = state.text ?? null;
  if (open !== null) {
    const part = state.parts[open.index];
    if (part !== undefined) after.push({ type: 'message.part', messageId: state.messageId, index: open.index, part });
  }
  if (activity !== null && !ended) after.push(activity);
  after.push(...rest);
  return { turnId: started.turnId, content, parts: [...state.parts], after };
}
