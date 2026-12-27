/**
 * Running the head-to-head benchmark: every task, through every harness, with every model, several times (single
 * results vary). Each attempt gets a fresh sandbox folder holding the task's starting tree; the harness works there
 * with the model and budget of the attempt; then every starting file the task does not let it change is put back,
 * the judge's files are written over the tree LAST (so no harness can pass by editing the tests), and the judge runs
 * through the background-test executor. The sandbox is removed after every attempt.
 *
 * The two harnesses take turns inside each repetition (the app, then OpenCode, then the app…), so a slow hour
 * or a flaky vendor lands on both rather than on one.
 */
import { randomUUID } from 'node:crypto';
import { writeTree, type EvalSandboxPort } from '../runner.ts';
import type { BenchBudget, HarnessKind, HarnessOutcome, HarnessPort } from './harness.ts';
import { promptOf, type BenchTask } from './tasks.ts';

export interface BenchAttempt {
  readonly taskId: string;
  readonly source: BenchTask['source'];
  readonly kind: string;
  readonly harness: HarnessKind;
  readonly modelId: string;
  readonly repetition: number;
  readonly passed: boolean;
  readonly end: HarnessOutcome['end'];
  /** One line: the judge's counts, or why there was nothing to judge. */
  readonly detail: string;
  readonly costUsd: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly wallMs: number;
  readonly interventions: number;
}

export interface BenchPlan {
  readonly tasks: readonly BenchTask[];
  readonly models: readonly string[];
  readonly harnesses: readonly HarnessPort[];
  readonly repetitions: number;
  readonly budget: BenchBudget;
  readonly sandboxes: EvalSandboxPort;
  readonly signal: AbortSignal;
  /** Called after each attempt (a CLI's progress line). */
  readonly progress?: (attempt: BenchAttempt) => void;
  /** Test seam: the order the tree is written in (a verifier's mutant writes the judge first). */
  readonly order?: 'judge-last' | 'judge-first';
  readonly now?: () => number;
}

/** The judge's command gets this long. */
const JUDGE_MS = 120_000;

/** The starting files the harness was not allowed to change, as they were. */
function restored(task: BenchTask): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(task.files).filter(([file]) => !task.writable.includes(file)));
}

export async function runAttempt(
  plan: BenchPlan,
  task: BenchTask,
  harness: HarnessPort,
  modelId: string,
  repetition: number,
): Promise<BenchAttempt> {
  const now = plan.now ?? Date.now;
  const sandbox = await plan.sandboxes.open(`${harness.kind}-${task.id}`);
  const base = { taskId: task.id, source: task.source, kind: task.kind, harness: harness.kind, modelId, repetition };
  const started = now();
  try {
    await writeTree(sandbox.dir, task.files);
    if (plan.order === 'judge-first') await writeTree(sandbox.dir, task.judge);
    const outcome = await harness.run({
      dir: sandbox.dir,
      prompt: promptOf(task),
      modelId,
      budget: plan.budget,
      runId: randomUUID(),
      signal: plan.signal,
    });
    const wallMs = now() - started;
    const measured = {
      end: outcome.end,
      costUsd: outcome.costUsd,
      inputTokens: outcome.inputTokens,
      outputTokens: outcome.outputTokens,
      wallMs,
      interventions: outcome.interventions,
    };
    if (outcome.end !== 'done') return { ...base, ...measured, passed: false, detail: outcome.detail };
    await writeTree(sandbox.dir, restored(task));
    if (plan.order !== 'judge-first') await writeTree(sandbox.dir, task.judge);
    const signal = AbortSignal.any([plan.signal, AbortSignal.timeout(JUDGE_MS)]);
    const output = await sandbox.executor.run({ cwd: sandbox.dir, command: task.command, files: null, signal });
    const { passed, failed, total } = output.summary;
    const counts = `${String(passed)} of ${String(total)} checks passed`;
    const ok = output.status === 'passed' && failed === 0 && total > 0;
    return {
      ...base,
      ...measured,
      passed: ok,
      detail:
        output.status === 'passed' || output.status === 'failed' ? counts : `the judge did not run (${output.status})`,
    };
  } catch (error) {
    return {
      ...base,
      passed: false,
      end: 'error',
      detail: error instanceof Error ? error.message.slice(0, 300) : 'the attempt failed',
      costUsd: null,
      inputTokens: 0,
      outputTokens: 0,
      wallMs: now() - started,
      interventions: 0,
    };
  } finally {
    await sandbox.close();
  }
}

/** Every attempt of the plan, in order. */
export async function runBenchmark(plan: BenchPlan): Promise<readonly BenchAttempt[]> {
  const out: BenchAttempt[] = [];
  for (const task of plan.tasks) {
    for (const modelId of plan.models) {
      for (let repetition = 1; repetition <= plan.repetitions; repetition += 1) {
        for (const harness of plan.harnesses) {
          if (plan.signal.aborted) return out;
          const attempt = await runAttempt(plan, task, harness, modelId, repetition);
          out.push(attempt);
          plan.progress?.(attempt);
        }
      }
    }
  }
  return out;
}
