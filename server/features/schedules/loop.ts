/**
 * `/loop` (A5.5): repeat a prompt in a session until a condition is met or a count is reached. The host owns the
 * maximums: a loop never runs more than `HARD_MAX_ITERATIONS` whatever the person (or the model) asks, and a loop
 * with no condition and no count gets the host's default. Pure: the runner takes the session's turn and the
 * condition as functions.
 */
export const HARD_MAX_ITERATIONS = 25;
export const DEFAULT_MAX_ITERATIONS = 10;

export interface LoopSpec {
  readonly prompt: string;
  /** Stop after this many runs (clamped to the host's maximum). */
  readonly maxIterations: number | null;
  /** Free text the condition check is given ("the tests pass"); null = run to the count. */
  readonly until: string | null;
}

export type LoopStop = 'condition' | 'max' | 'cancelled' | 'failed';

export interface LoopResult {
  readonly iterations: number;
  readonly stoppedBy: LoopStop;
  readonly detail: string | null;
}

/** Reads `/loop [N times] [until <condition>:] <prompt>`; null when there is no prompt. */
export function parseLoop(text: string): LoopSpec | null {
  let rest = text.replace(/^\/loop\b/, '').trim();
  let max: number | null = null;
  const count = /^(\d{1,4})\s*(?:times|x)\b[\s,:]*/i.exec(rest);
  if (count !== null) {
    max = Number(count[1]);
    rest = rest.slice(count[0].length);
  }
  let until: string | null = null;
  const cond = /^until\s+(.+?)\s*:\s+/i.exec(rest);
  if (cond !== null) {
    until = cond[1] ?? null;
    rest = rest.slice(cond[0].length);
  }
  const prompt = rest.trim();
  return prompt === '' || (max !== null && max < 1) ? null : { prompt, maxIterations: max, until };
}

/** The count the host allows for `spec`. */
export function effectiveMax(spec: LoopSpec, hostMax: number = HARD_MAX_ITERATIONS): number {
  const wanted = spec.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  return Math.max(1, Math.min(wanted, hostMax));
}

export interface LoopDeps {
  /** One run of the prompt in the session; the number counts from 1. */
  readonly runOnce: (prompt: string, iteration: number, signal: AbortSignal) => Promise<void>;
  /** Whether `until` now holds (asked after every run; never when `until` is null). */
  readonly conditionMet: (until: string, iteration: number, signal: AbortSignal) => Promise<boolean>;
  readonly signal: AbortSignal;
  /** Test seam: the verifier swaps in a broken maximum. Never set by the app. */
  readonly maxOf?: typeof effectiveMax;
}

export async function runLoop(spec: LoopSpec, deps: LoopDeps): Promise<LoopResult> {
  const max = (deps.maxOf ?? effectiveMax)(spec);
  for (let iteration = 1; ; iteration += 1) {
    if (deps.signal.aborted) return { iterations: iteration - 1, stoppedBy: 'cancelled', detail: null };
    try {
      await deps.runOnce(spec.prompt, iteration, deps.signal);
      if (spec.until !== null && (await deps.conditionMet(spec.until, iteration, deps.signal))) {
        return { iterations: iteration, stoppedBy: 'condition', detail: spec.until };
      }
    } catch (error) {
      return { iterations: iteration, stoppedBy: 'failed', detail: error instanceof Error ? error.message : 'failed' };
    }
    if (iteration >= max) return { iterations: iteration, stoppedBy: 'max', detail: `${String(max)} runs` };
  }
}
