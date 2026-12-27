/**
 * The runtime's records as the contract's: a session as a `CodeSession`, a turn as its two messages (the person's
 * words and the agent's reply with its parts), and each runtime event as the `StreamEvent` the reply streams.
 * Pure: the store, the live registry and the routes call these.
 */
import {
  ReasoningFold,
  thinkingPartOfStep,
  type AgentSession,
  type Part,
  type RuntimeEvent,
  type Step,
  type ThinkingSink,
  type Turn,
  type TurnActivity,
} from '@cuckcode/agent-runtime';
import type {
  CodeSession,
  CodeToolHostKind,
  Message,
  MessagePart,
  ReplyActivity,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import type { PlacedCard } from './cards.ts';
import { withoutTurnContext } from './claude-summaries.ts';
import { endedByRestart, isSupervisorInput } from './system-notes.ts';
import { thinkingPiecesOf } from './thinking-squash.ts';
import { isToolRequestPart } from './tool-request.ts';

export const iso = (ms: number): string => new Date(ms).toISOString();

/** The title a session starts with until its first message names it. */
export const UNTITLED_SESSION = 'New session';

/** A session's title from its first message: the first line, at most 60 characters (as a chat's). */
export function sessionTitleFrom(content: string): string {
  const line = content.trim().split('\n')[0]?.replace(/\s+/g, ' ') ?? '';
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

export function codeSessionOf(
  session: AgentSession,
  messageCount: number,
  toolHost: CodeToolHostKind = 'server',
  answeringReplyId: string | null = null,
  /** Its focus (./focus.ts); absent: the project root. */
  focus: { readonly focusPath: string | null; readonly areaId: string | null } | null = null,
  /** Its running turn waits on the person (./service.ts › waitsOnPerson): said `waiting`. */
  waitingOnPerson = false,
): CodeSession {
  return {
    id: session.id,
    projectId: session.projectId,
    title: session.title,
    permissionMode: session.mode,
    toolHost,
    toolsets: ['files', 'commands', 'git', 'tests'],
    // A parked turn (a drain, an outage) reads as running. `closed` is said (the session picker leaves a closed
    // session out of its list, and a new tab never reopens one). A running turn with a card or an edit waiting on the
    // person is `waiting` (2026-11-26: it read `running`, so other sessions that needed the person showed the
    // working dot, never "needs you").
    status:
      session.status === 'waiting' || ((session.status === 'running' || session.status === 'parked') && waitingOnPerson)
        ? 'waiting'
        : session.status === 'running' || session.status === 'parked'
          ? 'running'
          : session.status === 'closed'
            ? 'closed'
            : 'idle',
    rules: { edits: false, commands: [], tools: [] },
    messageCount,
    createdAt: iso(session.createdAt),
    updatedAt: iso(session.updatedAt),
    focusPath: focus?.focusPath ?? null,
    areaId: focus?.areaId ?? null,
    ...(answeringReplyId === null ? {} : { answeringReplyId }),
  };
}

/** A card the turn showed: bare (where it was shown not known: drawn first), or with how many steps came before it. */
export type ReplyCard = Part | PlacedCard;

const isPlaced = (card: ReplyCard): card is PlacedCard => 'part' in card && 'afterStep' in card && !('type' in card);

/**
 * The reply's parts from its steps and the cards the turn showed, in the order they happened, the same order the
 * live reply showed them in (`streamEventsOf`): each model step's reasoning (one part per call: `ReasoningFold`), its
 * words (a `text` part, `textPartsOf`), its calls, then their results; each card where it was shown, after the steps
 * that came before it (a card whose place is not known, saved before places were, goes first).
 */
export function partsOf(steps: readonly Step[], cards: readonly ReplyCard[]): MessagePart[] {
  const parts: MessagePart[] = [];
  // A message the person sent mid-turn goes where it landed (./steers.ts); any other card where it was shown.
  const placed = cards.map((card) => {
    const placedCard = isPlaced(card) ? card : { part: card, afterStep: null };
    const part = placedCard.part as unknown as MessagePart;
    const afterStep = part.type === 'steer' && part.afterStep !== null ? part.afterStep : placedCard.afterStep;
    return { part, afterStep };
  });
  const at = (index: number): MessagePart[] =>
    placed.filter((card) => card.afterStep === index).map((card) => card.part);
  for (const card of placed) if (card.afterStep === null) parts.push(card.part);
  const texts = textPartsOf(steps);
  steps.forEach((step, index) => {
    parts.push(...at(index), ...stepParts(step, true, texts.get(index) ?? null));
  });
  parts.push(...placed.filter((card) => card.afterStep !== null && card.afterStep >= steps.length).map((c) => c.part));
  return parts;
}

type TextPart = Extract<MessagePart, { readonly type: 'text' }>;

/**
 * Each model step's words as its `text` part, by step index: a stretch of the reply's words between its other parts.
 * A stretch after words opens with the blank line `replyText` joins them by (none after an answer the output limit cut
 * mid-text, which the next step continues), so the reply's `content` is its text parts' texts, end to end.
 */
function textPartsOf(steps: readonly Step[]): ReadonlyMap<number, TextPart> {
  const out = new Map<number, TextPart>();
  let said = false;
  let joinOn = true;
  steps.forEach((step, index) => {
    if (step.kind !== 'model') return;
    if (step.text !== '') {
      out.set(index, { type: 'text', text: said && !joinOn ? `${TEXT_BREAK}${step.text}` : step.text });
      said = true;
    }
    if (step.text !== '' || step.toolCalls.length > 0)
      joinOn = step.stopReason === 'max_tokens' && step.toolCalls.length === 0;
  });
  return out;
}

/** Between two stretches of a reply's words: the blank line `replyText` joins model steps' texts by. */
export const TEXT_BREAK = '\n\n';

/**
 * One step's parts. A saved reply's (`whole`) model step: its reasoning, its words (`text`), its calls. Live, the
 * reasoning and the words are already placed as they streamed (the fold, the open text part): only the calls.
 */
function stepParts(step: Step, whole: boolean, text: TextPart | null = null): MessagePart[] {
  if (step.kind === 'tool')
    return [
      {
        type: 'tool_result',
        toolCallId: step.call.id,
        output: step.outcome.ok ? JSON.stringify(step.outcome.value ?? null) : step.outcome.message,
        isError: !step.outcome.ok,
      },
    ];
  const parts: MessagePart[] = [];
  const thinking = whole ? thinkingPartOfStep(step) : null;
  if (thinking !== null) parts.push(thinking);
  if (whole && text !== null) parts.push(text);
  for (const call of step.toolCalls)
    parts.push({ type: 'tool_call', id: call.id, name: call.name, input: JSON.stringify(call.input ?? null) });
  return parts;
}

/**
 * The reply's words: each model step's text, a blank line between them, except after an answer the output limit cut
 * mid-text, which the next step continues (packages/agent-runtime/src/loop/output-limit.ts), so it joins on.
 */
export function replyText(steps: readonly Step[]): string {
  let text = '';
  let joinOn = true;
  for (const step of steps) {
    if (step.kind !== 'model') continue;
    if (step.text !== '') text += text === '' || joinOn ? step.text : `\n\n${step.text}`;
    if (step.text !== '' || step.toolCalls.length > 0)
      joinOn = step.stopReason === 'max_tokens' && step.toolCalls.length === 0;
  }
  return text;
}

const STATUS: Readonly<Record<Turn['status'], Message['status']>> = {
  running: 'streaming',
  done: 'complete',
  stopped: 'stopped',
  failed: 'error',
  interrupted: 'error',
};

/**
 * A turn's two messages; `position` counts from 1 across the session (two per turn). The supervisor's turn opens
 * with its words, not the person's (`author` system: a note in the transcript); a reply a restart cut off reads
 * stopped, its reason the note under it (./system-notes.ts), never an error.
 */
export function messagesOf(
  turn: Turn,
  index: number,
  cards: readonly ReplyCard[] = [],
  replyId?: string,
): readonly [Message, Message] {
  const user: Message = {
    id: `${turn.id}:in`,
    conversationId: turn.sessionId,
    role: 'user',
    content: withoutTurnContext(turn.input),
    status: 'complete',
    position: index * 2 + 1,
    createdAt: iso(turn.startedAt),
    ...(isSupervisorInput(turn.input) ? { author: { kind: 'system' as const, id: 'supervisor' } } : {}),
  };
  const lastModel = [...turn.steps].reverse().find((step) => step.kind === 'model');
  const reply: Message = {
    id: turn.id,
    conversationId: turn.sessionId,
    role: 'assistant',
    content: replyText(turn.steps),
    status: endedByRestart(turn) ? 'stopped' : STATUS[turn.status],
    position: index * 2 + 2,
    createdAt: iso(turn.startedAt),
    parts: partsOf(turn.steps, cards),
    // The loop breaker's notes (agent-runtime's loop/loop-breaker.ts): the app's words, under the reply.
    ...(turn.notes === undefined || turn.notes.length === 0 ? {} : { notes: turn.notes.map((note) => note.text) }),
    ...(replyId === undefined ? {} : { replyId }),
    ...(lastModel?.kind === 'model' && lastModel.modelId !== null ? { model: lastModel.modelId } : {}),
    ...(turn.error === null
      ? {}
      : {
          error: {
            // The person's picked model could not run, and nothing ran in its place: the reply says so and offers Retry.
            code:
              turn.failureCode === 'model_unavailable'
                ? 'model_unavailable'
                : turn.status === 'interrupted'
                  ? 'stream_interrupted'
                  : 'server',
            message: turn.error,
            retryable: turn.status === 'interrupted',
            requestId: turn.id,
          },
        }),
  };
  return [user, reply];
}

/**
 * What `streamEventsOf` keeps between a reply's events: the text deltas' `seq`, the reply's parts so far (an index
 * past them appends), where the reply sits, its reasoning fold (made on first use), and the stretch of words it is
 * writing now (`text`).
 */
export interface ReplyStreamState {
  seq: number;
  readonly parts: MessagePart[];
  /** Its place in the session; a replayed turn's is corrected from its `turn.started`. */
  position: number;
  readonly messageId: string;
  reasoning?: ReasoningFold;
  /** The `text` part the words go into now; absent or null: none is open (the next words start one). */
  text?: OpenText | null;
  /** Words came already (a later stretch opens with `TEXT_BREAK`). */
  said?: boolean;
  /** The last model step's words continue in the next one's (cut at the output limit): no break between them. */
  joinOn?: boolean;
  /** The words since the last model step (that step's text, as it streamed). */
  callText?: string;
}

/** The stretch of words a reply is writing: its part's index, the break it opened with, its text so far. */
interface OpenText {
  readonly index: number;
  readonly opening: string;
  text: string;
  /** It opened with this model call's first words, so the call's saved text is all of its words. */
  readonly wholeCall: boolean;
}

/**
 * One runtime event as the reply's stream events, the reply's parts in the order they happen (2026-11-29, the owner:
 *). A model call's reasoning grows ONE thinking
 * part (sent again at its index as it grows, a line or so at a time; `ReasoningFold`), so `parts` always holds the
 * whole reasoning and the terminal message carries it. Its words are a `text` part where they begin (sent empty, its
 * words arriving as deltas, every delta the newest text part's), sent again whole when anything else comes after it
 * (its model step, a card, the next call's reasoning): reasoning, words, calls and cards, interleaved as they came,
 * the same order the saved reply has (`partsOf`).
 */
export function streamEventsOf(event: RuntimeEvent, state: ReplyStreamState): StreamEvent[] {
  const messageId = state.messageId;
  const out: StreamEvent[] = [];
  const fold = (state.reasoning ??= new ReasoningFold());
  /** The open stretch of words is over: sent again whole (`text`: its saved form, when its model step says it). */
  const closeText = (text?: string): void => {
    const open = state.text ?? null;
    if (open === null) return;
    state.text = null;
    const part: MessagePart = { type: 'text', text: text ?? open.text };
    state.parts[open.index] = part;
    out.push({ type: 'message.part', messageId, index: open.index, part });
  };
  const sink: ThinkingSink = {
    add(part) {
      // The next call's reasoning comes after the words before it.
      closeText();
      state.parts.push(part);
      const index = state.parts.length - 1;
      out.push({ type: 'message.part', messageId, index, part });
      return index;
    },
    set(index, part, announce) {
      state.parts[index] = part;
      if (announce) out.push({ type: 'message.part', messageId, index, part });
    },
  };
  const append = (part: MessagePart): void => {
    closeText();
    state.parts.push(part);
    out.push({ type: 'message.part', messageId, index: state.parts.length - 1, part });
  };
  switch (event.type) {
    case 'turn.started':
      return out;
    case 'text.delta': {
      fold.close(sink);
      if (event.text === '') return out;
      let open = state.text ?? null;
      if (open === null) {
        const opening = state.said === true && state.joinOn === false ? TEXT_BREAK : '';
        open = { index: state.parts.length, opening, text: opening, wholeCall: (state.callText ?? '') === '' };
        state.text = open;
        const part: MessagePart = { type: 'text', text: '' };
        state.parts.push(part);
        out.push({ type: 'message.part', messageId, index: open.index, part });
      }
      const delta = open.text === open.opening ? `${open.opening}${event.text}` : event.text;
      open.text += event.text;
      state.parts[open.index] = { type: 'text', text: open.text };
      state.said = true;
      state.callText = `${state.callText ?? ''}${event.text}`;
      state.seq += 1;
      out.push({ type: 'message.delta', messageId, seq: state.seq, delta });
      return out;
    }
    case 'thinking.delta':
      // A finished turn's saved stretch of deltas is cut back into them (./thinking-squash.ts): the same parts, one for one.
      for (const piece of thinkingPiecesOf(event)) fold.delta(sink, piece.text, piece.at);
      return out;
    case 'part': {
      fold.flush(sink);
      // A client-hosted call (./client-host.ts): the client runs it; it is not a part of the reply.
      const request: unknown = event.part;
      if (isToolRequestPart(request)) {
        out.push({ type: 'tool.request', messageId, call: request.call });
        return out;
      }
      const part = event.part as unknown as MessagePart;
      // A card sent again with its id (an edit decided) updates in place, at the index it was first sent at.
      const at = 'id' in part ? state.parts.findIndex((known) => 'id' in known && known.id === part.id) : -1;
      if (at >= 0) {
        state.parts[at] = part;
        out.push({ type: 'message.part', messageId, index: at, part });
      } else append(part);
      return out;
    }
    case 'step': {
      const step = event.step;
      if (step.kind === 'model') {
        fold.step(sink, step);
        // The call's words as it saved them, in the part they streamed into (or a part of their own, unstreamed).
        const open = state.text ?? null;
        if (open !== null) closeText(open.wholeCall && step.text !== '' ? `${open.opening}${step.text}` : undefined);
        else if (step.text !== '' && (state.callText ?? '') === '') {
          const opening = state.said === true && state.joinOn === false ? TEXT_BREAK : '';
          append({ type: 'text', text: `${opening}${step.text}` });
          state.said = true;
        }
        if (step.text !== '' || step.toolCalls.length > 0)
          state.joinOn = step.stopReason === 'max_tokens' && step.toolCalls.length === 0;
        state.callText = '';
      }
      for (const part of stepParts(step, false)) append(part);
      return out;
    }
    case 'activity':
      // What the turn is doing between parts: reasoning it has not sent yet goes first, so the page's order holds.
      fold.flush(sink);
      out.push({ type: 'message.activity', messageId, activity: replyActivityOf(event.activity) });
      return out;
    case 'turn.ended': {
      // A finished reply's reasoning is over (a relayed engine's last step is never streamed); any other is cut off.
      if (event.turn.status === 'done') fold.close(sink);
      fold.flush(sink);
      const [, reply] = messagesOf(event.turn, Math.floor((state.position - 2) / 2));
      const message: Message = { ...reply, id: messageId, parts: state.parts };
      if (event.turn.status === 'done') out.push({ type: 'message.completed', message });
      // Stopped by the person, or by a restart (its reason in `error`: the note under the reply).
      else if (message.status === 'stopped') out.push({ type: 'message.stopped', message });
      // `running`: paused by a drain, the next engine continues it.
      else if (event.turn.status !== 'running')
        out.push({ type: 'message.error', messageId, error: message.error ?? fallbackError(event.turn) });
      return out;
    }
  }
}

/** The runtime's activity as the contract's (its clock's ms as a timestamp). */
export function replyActivityOf(activity: TurnActivity | null): ReplyActivity | null {
  if (activity === null) return null;
  const since = iso(activity.at);
  switch (activity.kind) {
    case 'model':
      return activity.note === undefined
        ? { kind: 'model', since }
        : {
            kind: 'model',
            since,
            note: activity.note,
            ...(activity.detail === undefined ? {} : { detail: activity.detail }),
          };
    case 'writing_tool':
      return { kind: 'writing_tool', since, tool: activity.tool, target: activity.target };
    case 'reviewing':
      return { kind: 'reviewing', since, target: activity.target };
    case 'compacting':
      return { kind: 'compacting', since };
    case 'running_tool':
      return {
        kind: 'running_tool',
        since,
        callId: activity.callId,
        tool: activity.tool,
        target: activity.target,
        timeoutMs: activity.timeoutMs,
      };
  }
}

const fallbackError = (turn: Turn) => ({
  code: 'server' as const,
  message: turn.error ?? 'the turn failed',
  retryable: false,
  requestId: turn.id,
});
