/**
 * What one model call of a turn asks for: the tools offered at that step (the profile's, then any the session wrote
 * for itself, A2.9), and the model and effort the person picked (A2.17), on top of the contract's `ModelRequest`.
 */
import type { ModelEvent, ModelRequest, RuntimePorts } from '../ports.ts';
import type { AnyAgentTool } from '../tools/types.ts';
import type { AgentSession, StepToolCall, TurnActivity } from '../types.ts';
import { thoughtLoopWatch, type ThoughtLoop, type ThoughtLoopSettings } from './thought-loop.ts';

/** How hard a model should think (A2.17). `ModelRequest` (the contract's) has no field for it yet: see `EffortRequest`. */
/**
 * How hard a model thinks. `none` turns thinking off where the model can (a local Qwen; 2026-12-11); `low` is a
 * small thinking window, below `medium`. A vendor without an off switch takes `none` as its lowest level.
 */
export const MODEL_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ModelEffort = (typeof MODEL_EFFORTS)[number];

/**
 * What the loop sends a `ModelPort`: the contract's `ModelRequest` plus the person's chosen effort. A port that knows
 * about effort reads `effort`; one that does not ignores the extra field. When the contract grows the field itself
 * this type collapses into `ModelRequest`.
 */
export type EffortRequest = ModelRequest & { readonly effort?: ModelEffort | null };

/** The model and effort the person picked for a session; null fields leave the choice to the router. */
export interface ModelChoice {
  readonly modelId: string | null;
  readonly effort: ModelEffort | null;
}

export type ModelChoiceOf = (session: AgentSession) => ModelChoice;
export type SessionToolsOf = (sessionId: string) => readonly AnyAgentTool[];

/**
 * What a session is offered right now: the profile's tools, then any it registered for itself (never a shadow), less
 * any a tool keeps from this session (`offeredTo`).
 */
export function offeredTools(
  tools: readonly AnyAgentTool[],
  sessionTools: SessionToolsOf | undefined,
  session: Pick<AgentSession, 'id' | 'subagent'>,
): readonly AnyAgentTool[] {
  const own = sessionTools?.(session.id) ?? [];
  const all = own.length === 0 ? tools : [...tools, ...own.filter((tool) => !tools.some((t) => t.name === tool.name))];
  return offeredToSession(all, session);
}

/** `tools` less those a tool keeps from `session` (`AgentTool.offeredTo`); the same list when none does. */
export function offeredToSession(
  tools: readonly AnyAgentTool[],
  session: Pick<AgentSession, 'id' | 'subagent'>,
): readonly AnyAgentTool[] {
  return tools.some((tool) => tool.offeredTo !== undefined)
    ? tools.filter((tool) => tool.offeredTo?.(session) ?? true)
    : tools;
}

/** The model a turn uses: the person's pick through `modelChoice`, else `modelId` (the host's default), else null. */
export function chosenModel(
  session: AgentSession,
  modelChoice: ModelChoiceOf | undefined,
  modelId: string | null | undefined,
): ModelChoice {
  const choice = modelChoice?.(session) ?? null;
  return { modelId: choice?.modelId ?? modelId ?? null, effort: choice?.effort ?? null };
}

/** Per-turn retrieval from memory (A2.18): text recalled for the turn's input and the tool names it is offered. */
export type RetrieveFn = (
  session: AgentSession,
  input: string,
  toolNames: readonly string[],
  signal: AbortSignal,
) => Promise<string | null>;

/**
 * One model call's answer: the text, the calls it asked for, its reasoning (whole, with its first-to-last span) and
 * its `done` (null: the stream broke off).
 */
export interface RoundAnswer {
  readonly text: string;
  readonly calls: readonly StepToolCall[];
  /**
   * A call whose arguments were still being written when the stream ended and that never arrived whole (an adapter
   * that drops an unfinished call at the output limit): its id and name. Null when every drafted call arrived.
   */
  readonly drafting: { readonly id: string; readonly name: string } | null;
  readonly thinking: string;
  readonly thinkingMs: number | null;
  readonly finished: Extract<ModelEvent, { type: 'done' }> | null;
  /**
   * The call was cut because its reasoning (or its words) repeated the same passage (./thought-loop.ts): where, and
   * what. `thinking`/`text` then hold what came before the loop and one copy of it; `finished` is null. Null otherwise.
   */
  readonly looped: (ThoughtLoop & { readonly in: 'thinking' | 'text' }) | null;
}

/**
 * What a round tells its watcher as it streams: text, reasoning with when it arrived, and what it is doing while
 * neither says it (./activity.ts): waiting for the model's first word (`note`: a local model starting), the model
 * writing a tool call's arguments, and `null` once the model's own words or reasoning start.
 */
export type RoundEvent =
  | { readonly type: 'text.delta'; readonly text: string }
  | { readonly type: 'thinking.delta'; readonly text: string; readonly at: number }
  | { readonly type: 'activity'; readonly activity: TurnActivity | null };

/** Between two stretches of one call's reasoning that text came between (interleaved thinking blocks). */
export const REASONING_BREAK = '\n\n';

/**
 * Streams one model call; text and thinking are told to `emit` as they arrive (and kept: ./reasoning.ts). Reasoning
 * that resumes after text in the same call starts with `REASONING_BREAK`, in the emitted delta itself, so the live
 * part and the saved `Step.thinking` stay the same text. The call opens with a `model` activity (nothing has come
 * yet), cleared by the model's first words or reasoning; a call it is writing says so with its target as soon as one
 * can be read from its arguments (`draftTarget`), once per change.
 *
 * With `thoughtLoops`, the reasoning and the words are watched as they grow: the same passage `times` times in a row
 * ends the call there (its request's own signal aborted, the stream closed) and the answer says so (`looped`).
 */
export async function streamRound(
  ports: Pick<RuntimePorts, 'model' | 'clock'>,
  request: EffortRequest,
  emit: (event: RoundEvent) => void,
  thoughtLoops: ThoughtLoopSettings | null = null,
): Promise<RoundAnswer> {
  let text = '';
  let thinking = '';
  let textSinceThinking = false;
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  const calls: StepToolCall[] = [];
  let finished: Extract<ModelEvent, { type: 'done' }> | null = null;
  /** Each drafted call's target, once read. */
  const targets = new Map<string, string>();
  /** Calls being drafted (by id) that have not arrived whole yet, in the order they started. */
  const drafts = new Map<string, string>();
  /** What the watcher was last told the call is doing ('quiet': nothing to say: its words or reasoning show it). */
  let said = 'model';
  const tell = (activity: TurnActivity | null): void => {
    const key = activity === null ? 'quiet' : JSON.stringify({ ...activity, at: 0 });
    if (key === said) return;
    said = key;
    emit({ type: 'activity', activity });
  };
  // A cut ends this call only: its own signal, aborted with the turn's.
  const cut = new AbortController();
  const follow = (): void => {
    cut.abort();
  };
  if (request.signal.aborted) cut.abort();
  else request.signal.addEventListener('abort', follow, { once: true });
  const thinkingWatch = thoughtLoops === null ? null : thoughtLoopWatch(thoughtLoops);
  const textWatch = thoughtLoops === null ? null : thoughtLoopWatch(thoughtLoops);
  let looped: RoundAnswer['looped'] = null;
  emit({ type: 'activity', activity: { kind: 'model', at: ports.clock.now() } });
  try {
    for await (const event of ports.model.stream({ ...request, signal: cut.signal })) {
      if (event.type === 'text.delta') {
        if (event.text !== '') tell(null);
        text += event.text;
        if (thinking !== '') textSinceThinking = true;
        emit({ type: 'text.delta', text: event.text });
        const loop = textWatch?.look(text) ?? null;
        if (loop !== null) {
          looped = { ...loop, in: 'text' };
          text = text.slice(0, loop.keepTo);
          cut.abort();
          break;
        }
      } else if (event.type === 'thinking.delta') {
        // The model is loaded: back to waiting for its first word.
        if (event.waiting === 'model-ready') tell({ kind: 'model', at: ports.clock.now() });
        if (event.text === '' || event.waiting === 'model-ready') continue;
        const at = ports.clock.now();
        if (event.waiting === undefined) tell(null);
        else
          tell({
            kind: 'model',
            at,
            note: event.waiting,
            ...(event.detail === undefined ? {} : { detail: event.detail }),
          });
        firstAt ??= at;
        lastAt = at;
        const piece = textSinceThinking ? `${REASONING_BREAK}${event.text}` : event.text;
        textSinceThinking = false;
        thinking += piece;
        emit({ type: 'thinking.delta', text: piece, at });
        const loop = thinkingWatch?.look(thinking) ?? null;
        if (loop !== null) {
          looped = { ...loop, in: 'thinking' };
          thinking = thinking.slice(0, loop.keepTo);
          cut.abort();
          break;
        }
      } else if (event.type === 'tool_use.delta') {
        if (event.name === '') continue;
        drafts.set(event.id, event.name);
        // A call's target is read once (a long write's arguments are re-sent whole as they grow).
        const key = `${String(event.index)}:${event.id}`;
        const target = targets.get(key) ?? draftTarget(event.input.slice(0, DRAFT_SCAN_CHARS));
        if (target !== null) targets.set(key, target);
        tell({ kind: 'writing_tool', at: ports.clock.now(), tool: event.name, target });
      } else if (event.type === 'tool_use') {
        drafts.delete(event.id);
        calls.push({ id: event.id, name: event.name, input: event.input });
      } else finished = event;
    }
  } catch (error) {
    // Stopped by the person: a port whose request goes throws (the fetch aborts). What came so far is the answer,
    // without its `done`, so the stopped call's reasoning is kept on its step (2026-12-21: an
    // 8-minute call stopped by the person left no trace of what it was doing). Anything else is the turn's to handle.
    if (!request.signal.aborted) throw error;
  } finally {
    request.signal.removeEventListener('abort', follow);
  }
  // A loop's call is over (its signal aborted before the stream closed: a local server stops when its request goes).
  if (looped !== null) finished = null;
  // The call is over: what it wrote is in its step now (a tool call's card, its words).
  tell(null);
  const thinkingMs = firstAt === null || lastAt === null ? null : lastAt - firstAt;
  const open = [...drafts].at(-1);
  const drafting = open === undefined ? null : { id: open[0], name: open[1] };
  return { text, calls, drafting, thinking, thinkingMs, finished, looped };
}

/** How much of a call's arguments its target is looked for in (the target comes first in every tool's schema). */
const DRAFT_SCAN_CHARS = 4_096;

/** The argument names a call's target is read from while it is written, in order (the first complete one wins). */
const TARGET_KEYS = ['path', 'file_path', 'file', 'command', 'cmd', 'url', 'query', 'pattern', 'name'] as const;

/**
 * A tool call's target from its arguments as written so far (raw JSON, cut anywhere): the first of `TARGET_KEYS`
 * whose string value is complete (its closing quote has arrived), at most 120 characters. Null while none is.
 */
export function draftTarget(args: string): string | null {
  for (const key of TARGET_KEYS) {
    const match = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(args);
    if (match?.[1] === undefined) continue;
    let value: string;
    try {
      value = JSON.parse(`"${match[1]}"`) as string;
    } catch {
      continue;
    }
    const line = value.replace(/\s+/g, ' ').trim();
    if (line === '') continue;
    return line.length > 120 ? `${line.slice(0, 119)}…` : line;
  }
  return null;
}
