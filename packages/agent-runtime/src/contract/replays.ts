/**
 * Session forks and replays (A5.13, DESIGN.md § Harness ideas 17: "fork any session from any step, or replay a failed
 * run with another model or prompt, using the recorded tool results"). A replay answers tool calls from what the
 * original run recorded instead of running them, so a different model can be tried against the same world; a call
 * the recording has no answer for is reported, never run for real. Contract only: replays are lane cc46's.
 */
import type { StepToolCall, StepToolOutcome } from '../types.ts';

export interface RecordedToolResult {
  readonly sessionId: string;
  readonly turnId: string;
  /** The step's index in its turn. */
  readonly stepIndex: number;
  readonly call: StepToolCall;
  readonly outcome: StepToolOutcome;
  readonly durationMs: number;
}

/**
 * How a replayed call finds its recording: `exact` the same tool and input in order; `same-tool` the same tool at the
 * same position; a miss is `unmatched` and the replay stops or answers `gap` (its setting).
 */
export type RecordedMatch = 'exact' | 'same-tool' | 'unmatched';

export interface ReplayRequest {
  readonly sourceSessionId: string;
  /** Replay up to and including this step (a fork point); null: the whole run. */
  readonly untilTurnId: string | null;
  readonly untilStepIndex: number | null;
  /** What changes in the replay: a different model, or a different prompt for the first turn. */
  readonly modelId: string | null;
  readonly prompt: string | null;
  readonly onUnmatched: 'stop' | 'gap';
}

/** The recorded tool results of a session (the journal, A2.4), read for a fork or a replay. */
export interface RecordedToolResultPort {
  list(
    sessionId: string,
    options: { readonly turnId?: string; readonly limit: number },
  ): Promise<readonly RecordedToolResult[]>;
  /** The recording that answers `call` as the `position`-th tool call of the replay, and how it matched. */
  match(
    sessionId: string,
    call: StepToolCall,
    position: number,
  ): Promise<{ readonly match: RecordedMatch; readonly recorded: RecordedToolResult | null }>;
}

/**
 * A value as JSON text with every object's keys sorted, so two inputs that differ only in key order are the same
 * (a jsonb column does not keep key order). `undefined` members are left out, as JSON.stringify does.
 */
export function canonicalJson(value: unknown): string {
  const canon = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(canon);
    if (typeof item !== 'object' || item === null) return item;
    const entries = Object.entries(item as Readonly<Record<string, unknown>>).toSorted(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return Object.fromEntries(entries.map(([key, member]) => [key, canon(member)]));
  };
  return JSON.stringify(canon(value));
}

/** The pure matching rule `match` follows over a session's recordings (in order). */
export function matchRecorded(
  recordings: readonly RecordedToolResult[],
  call: StepToolCall,
  position: number,
): { readonly match: RecordedMatch; readonly recorded: RecordedToolResult | null } {
  const at = recordings[position];
  if (at?.call.name === call.name) {
    const exact = canonicalJson(at.call.input) === canonicalJson(call.input);
    return { match: exact ? 'exact' : 'same-tool', recorded: at };
  }
  return { match: 'unmatched', recorded: null };
}
