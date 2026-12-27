/**
 * A harness the benchmark runs a task through: the app's own agent (./own.ts), OpenCode (./opencode.ts), Claude Code
 * through the app's own engine adapter (./harness-claude.ts), and a minimal bash loop on the same model as the
 * scaffold control (./harness-bash.ts; mini-SWE-agent scores over 70% on SWE-bench Verified with about 100 lines, so
 * a harness has to beat THAT, not nothing). Every harness gets the SAME folder, prompt, model and budget, so the
 * difference in what comes back is the harness's.
 */
import type { QualityArm } from '@cuckcode/agent-runtime/quality';
import type { Catalogue } from '@cuckcode/model-routing';
import { costOf } from '@cuckcode/model-routing';

export type HarnessKind = 'app' | 'opencode' | 'claude-code' | 'bash-baseline';
export const HARNESS_KINDS: readonly HarnessKind[] = ['app', 'opencode', 'claude-code', 'bash-baseline'];
/** The release gate's two sides (./report.ts › benchmarkGate). */
export const HEAD_TO_HEAD: readonly HarnessKind[] = ['app', 'opencode'];

export interface BenchBudget {
  /** Wall time for one attempt (the judge's run is not counted). */
  readonly wallMs: number;
  /** Dollars for one attempt; null: no dollar cap (an unpriced model can only be held to wall time). */
  readonly usd: number | null;
}

export interface HarnessRun {
  readonly dir: string;
  readonly prompt: string;
  /** The catalogue id (`fireworks/glm-5p3`). */
  readonly modelId: string;
  readonly budget: BenchBudget;
  /** The ledger run id the attempt files its calls under. */
  readonly runId: string;
  readonly signal: AbortSignal;
  /** Round two's quality arm (./arms.ts); absent or null: the harness's own settings (the app: no quality bundle). */
  readonly arm?: QualityArm | null;
  /**
   * The argv prefix every command of the attempt runs behind (./sandbox.ts: `bwrap … --`); absent or null: none (a
   * proof's fixture). A harness that cannot put its commands behind it says so (`HarnessPort.confines`).
   */
  readonly sandbox?: readonly string[] | null;
  /** Variables the attempt's commands get on top of the scrubbed environment (a bench venv's PATH). */
  readonly env?: Readonly<Record<string, string>>;
}

export interface HarnessOutcome {
  /**
   * `done`: the harness said it finished; `limit`: it stopped at its own step or turn limit (judged like `done`: the
   * tree is what the agent left); `over-budget` / `timeout`: the run's dollars or wall time ran out (a failure, not
   * judged); `error`: it could not run at all (not installed, refused, a vendor's refusal, crashed). An `error` is the
   * infrastructure's, never the agent's: it is not counted in a pass rate, and a resumed run runs it again.
   */
  readonly end: 'done' | 'limit' | 'over-budget' | 'timeout' | 'error';
  /** One line. */
  readonly detail: string;
  /** Null: at least one call had no price (never counted as $0). */
  readonly costUsd: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** How many times a person would have had to answer (a permission prompt). */
  readonly interventions: number;
  /** The harness's last words (a continuation probe's answer), where it reports them. */
  readonly finalText?: string;
  /** Model calls or tool steps the attempt took, where the harness counts them. */
  readonly steps?: number;
  /** What the attempt ran and asked for (commands, tool inputs), for the outside-path scan (./sandbox.ts). */
  readonly transcript?: string;
}

/** Whether an end is judged: the tree is what the agent left (the others never reach the judge). */
export const isJudgedEnd = (end: HarnessOutcome['end']): boolean => end === 'done' || end === 'limit';

export interface HarnessPort {
  readonly kind: HarnessKind;
  /**
   * Whether every command it runs goes behind `HarnessRun.sandbox` (default false). A run with a sandbox refuses a
   * harness that does not: its agent could read the owner's checkouts and the measured skill would be the leak's.
   */
  readonly confines?: boolean;
  /**
   * Whether it carries `arm` into the attempt (default: the baseline only). runTrials refuses any other arm, so no
   * harness ever runs the baseline under another arm's name.
   */
  readonly carriesArm?: (arm: QualityArm) => boolean;
  run(run: HarnessRun): Promise<HarnessOutcome>;
}

/** Tallies one attempt's usage and dollars; `over` once the dollar budget is spent. */
export class Meter {
  inputTokens = 0;
  outputTokens = 0;
  #usd = 0;
  #unpriced = false;
  readonly #cap: number | null;

  constructor(cap: number | null) {
    this.#cap = cap;
  }

  /** Adds a call by its usage, priced from the catalogue (a model it does not price is a gap). */
  addUsage(
    catalogue: Catalogue,
    modelId: string,
    usage: { readonly inputTokens: number; readonly outputTokens: number },
  ): void {
    this.inputTokens += usage.inputTokens;
    this.outputTokens += usage.outputTokens;
    const entry = catalogue.get(modelId);
    const cost = entry === undefined ? null : costOf(entry, usage);
    this.addCost(cost);
  }

  /** Adds a cost the harness itself reported (null: it reported none). */
  addCost(cost: number | null): void {
    if (cost === null) this.#unpriced = true;
    else this.#usd += cost;
  }

  get costUsd(): number | null {
    return this.#unpriced ? null : this.#usd;
  }

  get over(): boolean {
    return this.#cap !== null && this.#usd > this.#cap;
  }
}

/** The wall-time signal and the reason a run stopped early. */
export function attemptSignal(run: HarnessRun): {
  readonly signal: AbortSignal;
  readonly stop: (reason: 'over-budget') => void;
  readonly reason: () => 'over-budget' | 'timeout' | 'cancelled' | null;
} {
  const own = new AbortController();
  const timeout = AbortSignal.timeout(run.budget.wallMs);
  let reason: 'over-budget' | null = null;
  return {
    signal: AbortSignal.any([run.signal, timeout, own.signal]),
    stop(why) {
      reason = why;
      own.abort();
    },
    reason: () => reason ?? (timeout.aborted ? 'timeout' : run.signal.aborted ? 'cancelled' : null),
  };
}
