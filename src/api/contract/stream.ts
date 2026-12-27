import type { ApiErrorBody } from './errors.ts';
import type { Id, IsoTimestamp } from './common.ts';
import type { CodeToolCall } from './code.ts';
import type { Message, MessagePart } from './messages.ts';

/**
 * Server-sent events for POST …/messages, …/messages/:id/regenerate and …/messages/:id/edit
 * (`text/event-stream`, one JSON object per `data:` line). Order: [accepted] → created → (delta | part)* →
 * completed | stopped | error. `message.accepted` (the persisted user message: the new one for send, the edited
 * copy for edit) does not occur for regenerate.
 *
 * `message.part` carries the reply's structured parts (thinking, tool calls and results, citations, cards) as they
 * happen: `parts[index] = part` (an index equal to the current length appends). It is coarse — a line of reasoning, a
 * whole tool call — never per token; the text itself arrives as deltas. A thinking part is still in progress until it
 * carries `durationMs`; it GROWS: each model call's reasoning is one part, sent again at the same index with its whole
 * text so far (a reply that calls tools has one per call). The terminal message carries the final `parts`, and the
 * saved reply (GET …/messages) the same parts in the same order.
 *
 * A coding session's reply (and a chat reply its engine answers) also places its WORDS among its parts, in the order
 * they came: each stretch of words between other parts is a `text` part, sent empty where the stretch begins; every
 * delta after it is that stretch's (the newest text part's), and the part is sent again with its whole text once
 * something else follows it. A stretch after earlier words starts with the blank line `content` joins them by (in its
 * first delta and its text), so `content` is the text parts' texts end to end. A reply whose parts hold no text part
 * (an older one, another stream) has its words after its parts.
 */
export type StreamEvent =
  | { readonly type: 'message.accepted'; readonly message: Message }
  | { readonly type: 'message.created'; readonly message: Message }
  | { readonly type: 'message.delta'; readonly messageId: Id; readonly seq: number; readonly delta: string }
  | { readonly type: 'message.part'; readonly messageId: Id; readonly index: number; readonly part: MessagePart }
  | { readonly type: 'message.completed'; readonly message: Message }
  | { readonly type: 'message.stopped'; readonly message: Message }
  | { readonly type: 'message.error'; readonly messageId: Id | null; readonly error: ApiErrorBody }
  /**
   * Client-hosted coding sessions only (`sendCodeMessage` with `toolHost: 'client'`): run this tool where the code
   * lives and post the result with `submitCodeToolResult`; the reply continues once it arrives. Only after
   * `message.created`, for that message.
   */
  | { readonly type: 'tool.request'; readonly messageId: Id; readonly call: CodeToolCall }
  /**
   * Coding sessions only, and only to a client that asked (`SendCodeMessageRequest.liveActivity`: an older page's
   * stream parser refuses an event type it does not know): what the turn is doing while no part says it, `null` once a
   * part says it again. Not counted by `resumeAfter` when it was not asked for.
   */
  | { readonly type: 'message.activity'; readonly messageId: Id; readonly activity: ReplyActivity | null };

/**
 * What a running reply is doing between its parts (2026-11-25, the owner): waiting for the model's first word of a call (`note`: a model server of the person's own is starting its
 * model, or finishing another answer first), the model writing a tool call's arguments (`target` once it can be read:
 * the file, the command), or the reviewer deciding an action (`target`: what it decides on). `since`: when it began,
 * by the engine's clock (a page times it from when it arrived, which no clock skew moves).
 */
/** `reviewing`'s target while a finished answer's change is checked (the runtime's `TURN_END_REVIEW_TARGET`). */
export const TURN_END_REVIEW_TARGET = 'turn-end';

export type ReplyActivity =
  | {
      readonly kind: 'model';
      readonly since: IsoTimestamp;
      readonly note?: 'model-starting' | 'model-busy';
      /** Where the model is being loaded, when its server says (the GPU fleet: "qwen4-35b-a3b on node7 (RTX 5090)"). */
      readonly detail?: string;
    }
  | {
      readonly kind: 'writing_tool';
      readonly since: IsoTimestamp;
      readonly tool: string;
      readonly target: string | null;
    }
  | { readonly kind: 'reviewing'; readonly since: IsoTimestamp; readonly target: string }
  /** The reply's older steps are being summarised to save context, before its next model call. */
  | { readonly kind: 'compacting'; readonly since: IsoTimestamp }
  /**
   * A tool call has started (`target`: a short summary of its argument; `timeoutMs`: how long it may run, null when it
   * names none). The page says "Running <tool>: <target> · <elapsed>" from `since`.
   */
  | {
      readonly kind: 'running_tool';
      readonly since: IsoTimestamp;
      readonly callId: string;
      readonly tool: string;
      readonly target: string;
      readonly timeoutMs: number | null;
    };

export type StreamEventType = StreamEvent['type'];

/** Events delivered to the main thread (deltas go worker→worker and arrive as render patches instead). */
export type StreamLifecycleEvent = Exclude<StreamEvent, { readonly type: 'message.delta' }>;

export type StreamOutcome =
  | { readonly kind: 'completed'; readonly message: Message }
  | { readonly kind: 'stopped'; readonly message: Message }
  | { readonly kind: 'error'; readonly error: ApiErrorBody; readonly partial: Message | null };
