/**
 * Replay a recorded run with another model or prompt (A5.13). The model decides what to call; every call is answered
 * from the recording, in order, and NOTHING is executed: a write tool (edit, execute, vcs, network, memory) is as
 * recorded, never run again. A call the recording has no answer for is reported (`gap` outcome) or stops the replay
 * (`stop`), its setting; it is never run for real.
 *
 * `live` is what a live turn would run its tools with. It is handed in so that "never called" is something a proof can
 * check (a spy there counts calls); a replay that wires it in is the bug the proof's mutant plants.
 */
import {
  matchRecorded,
  type RecordedMatch,
  type RecordedToolResult,
  type StepToolCall,
  type StepToolOutcome,
  type ToolEffect,
} from '@cuckcode/agent-runtime';

/** What the replay model answers each step with. */
export interface ReplayModel {
  readonly id: string;
  /** The next step: text and the calls it wants answered; `done` ends the run. */
  step(input: ReplayModelInput): Promise<{ readonly text: string; readonly toolCalls: readonly StepToolCall[] }>;
}

export interface ReplayModelInput {
  readonly prompt: string;
  readonly stepIndex: number;
  readonly history: readonly ReplayedCall[];
}

export interface ReplayedCall {
  readonly call: StepToolCall;
  readonly match: RecordedMatch;
  readonly outcome: StepToolOutcome;
  /** `recorded`: the original's answer; `gap`: nothing recorded, reported to the model as a gap. */
  readonly source: 'recorded' | 'gap';
  readonly effect: ToolEffect | null;
}

export interface ReplayOptions {
  readonly recordings: readonly RecordedToolResult[];
  readonly model: ReplayModel;
  readonly prompt: string;
  readonly onUnmatched: 'stop' | 'gap';
  /** The tool's effect by name (null: a read, or unknown): reported per call, never used to decide a re-run. */
  readonly effectOf: (tool: string) => ToolEffect | null;
  /** What a live turn would execute with. A replay NEVER calls it. */
  readonly live: (call: StepToolCall) => Promise<StepToolOutcome>;
  /** At most this many steps (a runaway model must end). */
  readonly maxSteps?: number;
}

export interface ReplayResult {
  readonly modelId: string;
  readonly calls: readonly ReplayedCall[];
  readonly matched: { readonly exact: number; readonly sameTool: number; readonly unmatched: number };
  /** Calls the original made with a write effect that were answered from the recording. */
  readonly writesAnswered: number;
  readonly stoppedAt: { readonly stepIndex: number; readonly call: StepToolCall } | null;
  readonly steps: number;
}

const GAP = (call: StepToolCall): StepToolOutcome => ({
  ok: false,
  reason: 'gap',
  message: `The recording has no answer for ${call.name}; it was not run.`,
});

export async function runReplay(options: ReplayOptions): Promise<ReplayResult> {
  const { recordings, model } = options;
  const calls: ReplayedCall[] = [];
  const counts = { exact: 0, sameTool: 0, unmatched: 0 };
  let writesAnswered = 0;
  let stoppedAt: ReplayResult['stoppedAt'] = null;
  let stepIndex = 0;
  const maxSteps = options.maxSteps ?? 200;
  while (stepIndex < maxSteps && stoppedAt === null) {
    const next = await model.step({ prompt: options.prompt, stepIndex, history: calls });
    if (next.toolCalls.length === 0) break;
    for (const call of next.toolCalls) {
      const { match, recorded } = matchRecorded(recordings, call, calls.length);
      const effect = options.effectOf(call.name);
      if (match === 'unmatched' || recorded === null) {
        counts.unmatched += 1;
        if (options.onUnmatched === 'stop') {
          stoppedAt = { stepIndex, call };
          break;
        }
        calls.push({ call, match, outcome: GAP(call), source: 'gap', effect });
        continue;
      }
      counts[match === 'exact' ? 'exact' : 'sameTool'] += 1;
      if (effect !== null) writesAnswered += 1;
      calls.push({ call, match, outcome: recorded.outcome, source: 'recorded', effect });
    }
    stepIndex += 1;
  }
  return { modelId: model.id, calls, matched: counts, writesAnswered, stoppedAt, steps: stepIndex };
}
