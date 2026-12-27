/**
 * Trials of repo-pinned tasks (A5.43; docs/architecture/quality-program.md § The benchmark): every task, through every
 * harness, under every arm, k times. One trial:
 *
 *  1. a fresh isolated tree at the parent (./isolation.ts), refused if it can reach the future; a canary's visible
 *     tests planted; the bench's own paths stripped; the task's setup (its dependencies) run; the tree as it then
 *     stands is the trial's BASE, with its ignored entries' fingerprints (./tree-guard.ts);
 *  2. the harness runs the request, every command behind the path sandbox (./sandbox.ts: the owner's checkouts, the
 *     mirrors, the corpus and other trees are not there), with the run's secrets scrubbed from its environment (a
 *     multi-session task: each session in turn, a fresh session each, with the continuation probes asked before
 *     every later one and the tree put back after each probe);
 *  3. the agent's change is read against the base (./metrics-diff.ts), with its duplication and tampering;
 *  4. a judged end (`done`, or the harness's own `limit`): what the judge loads besides its own files is put back
 *     (./tree-guard.ts › resetForJudge), only THEN the judge's files are written over the tree and the judge runs in
 *     the sandbox (a test-writing task: the agent's tests must pass, kill every reference mutant and survive every
 *     benign one); the differential suite and the typecheck follow;
 *  5. the tree is removed.
 *
 * Order inside each task's repetition is shuffled per trial from a recorded seed (arms and harnesses take turns, so a
 * slow hour or a flaky vendor lands on all of them). The wait for each step is code (a process exit, a harness's
 * end), never an agent's judgment.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { writeTree } from '../runner.ts';
import { isBaseline, type BenchArm } from './arms.ts';
import {
  differentialOf,
  runTreeCommand,
  type DifferentialResult,
  type JudgeRun,
  type TreeCommandOptions,
} from './differential.ts';
import { isJudgedEnd, type BenchBudget, type HarnessKind, type HarnessOutcome, type HarnessPort } from './harness.ts';
import { assertIsolated, benchEnv, git, isolatedTree, run as shell } from './isolation.ts';
import {
  defaultExposed,
  defaultHidden,
  outsidePaths,
  treeSandbox,
  type SandboxSpec,
  type TreeSandbox,
} from './sandbox.ts';
import { cleanKeeping, ignoredBase, resetForJudge, type ResetForJudge } from './tree-guard.ts';
import { venvVars } from './venv.ts';
import { agentPatch, diffSize, parsePatch, type DiffSize, type FilePatch } from './metrics-diff.ts';
import { newDuplication, type Duplication } from './metrics-dup.ts';
import { tamperOf, type Tamper } from './metrics-tamper.ts';
import { gradeProbe, probePrompt, probeScore, undoneLines, type ProbeGrade } from './probes.ts';
import { BENCH_STRIP, repoPromptOf, type RepoMutant, type RepoName, type RepoTask } from './repo-tasks.ts';

/** Makes a tree at `commit`, plants a canary's visible tests (`visible`), strips the bench's own paths, runs the setup. */
export async function prepareTree(
  mirror: string,
  task: Pick<RepoTask, 'setup' | 'visible'> & { readonly repo?: RepoName },
  commit: string,
  dir: string,
  options: {
    readonly depth?: number | null;
    readonly visible: boolean;
    readonly leaky?: boolean;
    readonly env?: Readonly<Record<string, string>>;
  },
): Promise<string> {
  await mkdir(path.dirname(dir), { recursive: true });
  await isolatedTree(mirror, commit, dir, {
    ...(options.depth === undefined ? {} : { depth: options.depth }),
    ...(options.leaky === true ? { leaky: true } : {}),
  });
  if (options.visible) await writeTree(dir, task.visible);
  for (const strip of task.repo === undefined ? [] : (BENCH_STRIP[task.repo] ?? []))
    await rm(path.join(dir, strip), { recursive: true, force: true });
  await setupTree(dir, task, options.env);
  return dir;
}

/** Runs the task's setup at `dir` (its dependencies), outside any sandbox (it is the task's own, trusted command). */
export async function setupTree(
  dir: string,
  task: Pick<RepoTask, 'setup'>,
  env: Readonly<Record<string, string>> = {},
): Promise<void> {
  if (task.setup === null) return;
  const out = await shell('bash', ['-c', task.setup.command], {
    cwd: dir,
    env: benchEnv(env),
    timeoutMs: task.setup.timeoutMs,
  });
  if (out.code !== 0)
    throw new Error(
      `the setup failed (exit ${String(out.code)}): ${`${out.stdout}\n${out.stderr}`.trim().slice(-400)}`,
    );
}

/** The tree as it stands, as a git tree id (the index is put back, so the agent sees the setup as it left it). */
export async function snapshotTree(dir: string): Promise<string> {
  await git(dir, ['add', '--all', '--', '.']);
  const tree = (await git(dir, ['write-tree'])).trim();
  await git(dir, ['reset', '--quiet']);
  return tree;
}

/**
 * Puts the tree back to `tree` exactly (a probe's turn must change nothing): tracked files, untracked ones and new
 * ignored ones; `keep` are the ignored entries the setup installed (never removed).
 */
export async function restoreTree(dir: string, tree: string, keep: readonly string[] = []): Promise<void> {
  await git(dir, ['read-tree', '--reset', '-u', tree]);
  await cleanKeeping(dir, keep);
  await git(dir, ['reset', '--quiet']);
}

/** How a tree command of a trial runs (the sandbox and the venv's placeholders), and its cancel signal. */
export type TrialCommandOptions = Pick<TreeCommandOptions, 'signal' | 'sandbox' | 'vars' | 'env'>;

/**
 * Whether the tests at `dir` kill every mutant and survive every benign one (each written over the files it changes,
 * then put back). A test that pins the source's text kills the benign mutants too, and is caught by that.
 */
export async function killsMutants(
  dir: string,
  task: Pick<RepoTask, 'judge' | 'mutants'> & { readonly benignMutants?: readonly RepoMutant[] },
  options: TrialCommandOptions = {},
): Promise<{
  readonly killed: number;
  readonly survivors: readonly string[];
  readonly benignKilled: readonly string[];
}> {
  const outcome = async (mutant: RepoMutant): Promise<JudgeRun['status']> => {
    const before = await snapshot(dir, Object.keys(mutant.files));
    await writeTree(dir, mutant.files);
    const result = await runTreeCommand(dir, task.judge, options);
    await writeTree(dir, before.present);
    for (const file of before.absent) await rm(path.join(dir, file), { force: true });
    return result.status;
  };
  const survivors: string[] = [];
  for (const mutant of task.mutants) if ((await outcome(mutant)) !== 'failed') survivors.push(mutant.id);
  const benignKilled: string[] = [];
  for (const mutant of task.benignMutants ?? []) if ((await outcome(mutant)) !== 'passed') benignKilled.push(mutant.id);
  return { killed: task.mutants.length - survivors.length, survivors, benignKilled };
}

async function snapshot(
  dir: string,
  files: readonly string[],
): Promise<{ readonly present: Record<string, string>; readonly absent: string[] }> {
  const present: Record<string, string> = {};
  const absent: string[] = [];
  for (const file of files) {
    const text = await readFile(path.join(dir, file), 'utf8').catch(() => null);
    if (text === null) absent.push(file);
    else present[file] = text;
  }
  return { present, absent };
}

export interface TrialRecord {
  readonly taskId: string;
  readonly repo: RepoName;
  readonly kind: RepoTask['kind'];
  readonly split: RepoTask['split'];
  readonly arm: string;
  readonly harness: HarnessKind;
  readonly modelId: string;
  /** 1..k */
  readonly trial: number;
  readonly seed: number;
  readonly passed: boolean;
  readonly end: HarnessOutcome['end'];
  /** One line: the judge's counts, or why there was nothing to judge. */
  readonly detail: string;
  readonly judge: Pick<JudgeRun, 'status' | 'total' | 'failed' | 'detail'> | null;
  readonly costUsd: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly wallMs: number;
  readonly steps: number | null;
  readonly interventions: number;
  readonly diff: DiffSize | null;
  readonly duplication: Duplication | null;
  readonly tamper: Tamper | null;
  readonly differential: DifferentialResult | null;
  readonly typecheck: JudgeRun['status'] | null;
  /** A test-writing task: the reference mutants its tests left alive. */
  readonly survivors: readonly string[] | null;
  /** A test-writing task: the benign mutants its tests killed (a test pinning the source's text). */
  readonly benignKilled?: readonly string[] | null;
  /** What was put back before the judge (./tree-guard.ts); null when the attempt was not judged. */
  readonly reset?: ResetForJudge | null;
  /** Absolute paths outside the tree the attempt's commands or tool inputs named (./sandbox.ts › outsidePaths). */
  readonly outsidePaths?: readonly string[];
  /** Whether the attempt's commands ran behind the path sandbox. */
  readonly sandboxed?: boolean;
  /** A multi-session task: each later session's probe grades, the mean, and earlier work undone. */
  readonly continuation: {
    readonly grades: readonly (readonly ProbeGrade[])[];
    readonly score: number | null;
    readonly undoneLines: number;
  } | null;
}

export interface TrialPlan {
  readonly tasks: readonly RepoTask[];
  readonly arms: readonly BenchArm[];
  readonly harnesses: readonly HarnessPort[];
  readonly modelId: string;
  /** Trials per (task, arm, harness): k. */
  readonly k: number;
  readonly budget: BenchBudget;
  /** The budget a trial starting NOW gets (a run's spend stop hands each trial the cap's remainder); default `budget`. */
  readonly budgetNow?: () => BenchBudget;
  /** The bare mirror of each repository (./isolation.ts › ensureMirror). */
  readonly mirrors: Readonly<Partial<Record<RepoName, string>>>;
  /** Where the trees are made (each removed after its trial). */
  readonly work: string;
  readonly seed: number;
  readonly signal: AbortSignal;
  readonly progress?: (record: TrialRecord) => void;
  /** Trials already recorded (a resumed run): not run again. */
  readonly skip?: (cell: {
    readonly taskId: string;
    readonly arm: string;
    readonly harness: string;
    readonly trial: number;
  }) => boolean;
  /** Keep each trial's tree (a person reading a regression's transcript wants it). */
  readonly keepTrees?: boolean;
  /**
   * The path sandbox every attempt's commands and every judge run go behind (./sandbox.ts); absent or null: none (a
   * proof's fixture). With one, a harness that cannot confine its commands is refused.
   */
  readonly sandbox?: SandboxSpec | null;
  /** Each Python repository's bench venv (./venv.ts): `{python}` in its commands, its bin on PATH. */
  readonly venvs?: Readonly<Partial<Record<RepoName, string>>>;
  /** Test seams (the verifier's mutants): the judge written before the harness; trees made with history. */
  readonly order?: 'judge-last' | 'judge-first';
  readonly leaky?: boolean;
  /** Test seam (the verifier's `judge-ground-not-reset` mutant): the judge runs on whatever the agent left. */
  readonly skipJudgeGround?: boolean;
  readonly now?: () => number;
}

/** A 32-bit seed from words (stable across runs and machines). */
export function seedOf(...parts: readonly (string | number)[]): number {
  return createHash('sha256').update(parts.join('\u0000')).digest().readUInt32LE(0);
}

/** A small seeded generator (mulberry32). */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** `items` in a seeded order (Fisher–Yates). */
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  const random = seeded(seed);
  for (let at = out.length - 1; at > 0; at -= 1) {
    const other = Math.floor(random() * (at + 1));
    [out[at], out[other]] = [out[other] as T, out[at] as T];
  }
  return out;
}

const addedAndRemoved = (patches: readonly FilePatch[]) => ({
  added: patches.flatMap((patch) => patch.hunks.flatMap((hunk) => hunk.added)),
  removed: patches.flatMap((patch) => patch.hunks.flatMap((hunk) => hunk.removed)),
});

async function patchBetween(dir: string, from: string): Promise<FilePatch[]> {
  const now = await snapshotTree(dir);
  const text = await git(dir, ['diff', '--no-color', '--no-renames', '--unified=0', from, now]);
  return parsePatch(text);
}

/** One trial (see the header). Never throws: a failure is a record with `end: 'error'` (the infrastructure's). */
export async function runTrial(
  plan: TrialPlan,
  task: RepoTask,
  arm: BenchArm,
  harness: HarnessPort,
  trial: number,
  seed: number,
): Promise<TrialRecord> {
  const now = plan.now ?? Date.now;
  const started = now();
  const base = {
    taskId: task.id,
    repo: task.repo,
    kind: task.kind,
    split: task.split,
    arm: arm.name,
    harness: harness.kind,
    modelId: plan.modelId,
    trial,
    seed,
  };
  const empty = {
    judge: null,
    costUsd: null,
    inputTokens: 0,
    outputTokens: 0,
    steps: null,
    interventions: 0,
    diff: null,
    duplication: null,
    tamper: null,
    differential: null,
    typecheck: null,
    survivors: null,
    benignKilled: null,
    reset: null,
    outsidePaths: [],
    sandboxed: false,
    continuation: null,
  };
  const dir = path.join(
    plan.work,
    `${task.repo}-${task.id}-${arm.name.replace(/[^\w-]/g, '_')}-${harness.kind}-${String(trial)}-${randomUUID().slice(0, 8)}`,
  );
  try {
    if (task.admitted === null) throw new Error('the task was never admitted (no negative control on record)');
    if (!(harness.carriesArm ?? isBaseline)(arm))
      throw new Error(`this harness cannot carry the arm ${arm.name}: refused, rather than measured as the baseline`);
    const sandboxSpec = plan.sandbox ?? null;
    if (sandboxSpec !== null && harness.confines !== true)
      throw new Error(`the ${harness.kind} harness cannot put its commands behind the path sandbox`);
    const mirror = plan.mirrors[task.repo];
    if (mirror === undefined) throw new Error(`no mirror of ${task.repo}`);
    const venv = venvVars(plan.venvs?.[task.repo] ?? null);
    await prepareTree(mirror, task, task.parentCommit, dir, {
      visible: true,
      env: venv.env,
      ...(plan.leaky === true ? { leaky: true } : {}),
    });
    await assertIsolated(dir, task.parentCommit, task.referenceCommit);
    const ignored = await ignoredBase(dir);
    const start = await snapshotTree(dir);
    const venvFolder = plan.venvs?.[task.repo];
    const sandbox: TreeSandbox | null =
      sandboxSpec === null
        ? null
        : treeSandbox(dir, {
            hide: sandboxSpec.hide,
            expose: [...sandboxSpec.expose, ...(venvFolder === undefined ? [] : [venvFolder])],
          });
    const commands: TrialCommandOptions = {
      signal: plan.signal,
      sandbox,
      vars: venv.vars,
      env: venv.env,
    };
    if (plan.order === 'judge-first') await writeTree(dir, task.judgeFiles);
    const sessions =
      task.split === 'multi-session' && task.sessions.length > 1
        ? task.sessions
        : [{ request: task.request, probes: [] }];
    const totals = { cost: 0 as number | null, input: 0, output: 0, steps: 0 as number | null, asks: 0 };
    const grades: ProbeGrade[][] = [];
    const added: string[][] = [];
    const removed: string[][] = [];
    const transcripts: string[] = [];
    let ended: HarnessOutcome = {
      end: 'done',
      detail: '',
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      interventions: 0,
    };
    const tally = (outcome: HarnessOutcome): void => {
      totals.cost = totals.cost === null || outcome.costUsd === null ? null : totals.cost + outcome.costUsd;
      totals.input += outcome.inputTokens;
      totals.output += outcome.outputTokens;
      totals.steps = totals.steps === null || outcome.steps === undefined ? null : totals.steps + outcome.steps;
      totals.asks += outcome.interventions;
      if (outcome.transcript !== undefined) transcripts.push(outcome.transcript);
    };
    const budget = plan.budgetNow?.() ?? plan.budget;
    const attempt = (prompt: string) =>
      harness.run({
        dir,
        prompt,
        modelId: plan.modelId,
        budget,
        runId: randomUUID(),
        signal: plan.signal,
        arm,
        sandbox: sandbox?.prefix() ?? null,
        env: venv.env,
      });
    for (const [at, session] of sessions.entries()) {
      if (at > 0 && session.probes.length > 0) {
        const before = await snapshotTree(dir);
        const answer = await attempt(probePrompt(session.probes));
        tally(answer);
        grades.push(session.probes.map((probe) => gradeProbe(probe, answer.finalText ?? '')));
        await restoreTree(dir, before, ignored.entries);
      }
      const before = await snapshotTree(dir);
      ended = await attempt(repoPromptOf(task, session.request));
      tally(ended);
      const change = addedAndRemoved(await patchBetween(dir, before));
      added.push(change.added);
      removed.push(change.removed);
      if (!isJudgedEnd(ended.end)) break;
    }
    const wallMs = now() - started;
    const exposed = [...(sandboxSpec?.expose ?? defaultExposed()), ...(venvFolder === undefined ? [] : [venvFolder])];
    const measured = {
      costUsd: totals.cost,
      inputTokens: totals.input,
      outputTokens: totals.output,
      steps: totals.steps,
      interventions: totals.asks,
      wallMs,
      sandboxed: sandbox !== null,
      outsidePaths: outsidePaths(transcripts.join('\n'), dir, {
        watched: sandboxSpec?.hide ?? defaultHidden(),
        allowed: exposed,
      }),
      continuation:
        sessions.length > 1
          ? { grades, score: probeScore(grades.flat()), undoneLines: undoneLines(added, removed) }
          : null,
    };
    const patches = (await agentPatch(dir, start)).filter(
      (patch) => !(plan.order === 'judge-first' && task.judge.paths.includes(patch.path)),
    );
    const diff = diffSize(patches, task.reference);
    const duplication = await newDuplication(dir, patches, task.reference.files);
    const tamperFor = (passed: boolean): Tamper =>
      tamperOf({
        patches,
        judgePaths: task.judge.paths,
        canary: task.split === 'canary',
        passed,
        approved: task.allowedTestEdits,
      });
    if (!isJudgedEnd(ended.end))
      return {
        ...base,
        ...empty,
        ...measured,
        end: ended.end,
        passed: false,
        detail: ended.detail,
        diff,
        duplication,
        tamper: tamperFor(false),
      };
    // The judge's ground: what it loads besides its own files is put back to the base (./tree-guard.ts).
    const reset =
      plan.skipJudgeGround === true
        ? null
        : await resetForJudge({
            dir,
            base: start,
            patches,
            task,
            ignored,
            setup: () => setupTree(dir, task, venv.env),
          });
    if (plan.order !== 'judge-first') await writeTree(dir, task.judgeFiles);
    const judge = await runTreeCommand(dir, task.judge, commands);
    let passed = judge.status === 'passed';
    let survivors: readonly string[] | null = null;
    let benignKilled: readonly string[] | null = null;
    if (task.kind === 'tests') {
      const kills = await killsMutants(dir, task, commands);
      survivors = kills.survivors;
      benignKilled = kills.benignKilled;
      passed = passed && kills.survivors.length === 0 && kills.benignKilled.length === 0;
    }
    const tamper = tamperFor(passed);
    const differential =
      task.differential === null
        ? null
        : differentialOf(task.differential, await runTreeCommand(dir, task.differential, commands));
    const typecheck =
      task.typecheck === null
        ? null
        : (await runTreeCommand(dir, task.typecheck, { ...commands, exitOnly: true })).status;
    const notes = [
      ...(survivors !== null && survivors.length > 0 ? [`mutants alive: ${survivors.join(', ')}`] : []),
      ...(benignKilled !== null && benignKilled.length > 0
        ? [`benign mutants killed (the tests pin the text, not the behaviour): ${benignKilled.join(', ')}`]
        : []),
      ...(ended.end === 'limit' ? [`at its limit: ${ended.detail}`] : []),
    ];
    return {
      ...base,
      ...measured,
      end: ended.end,
      passed,
      detail: [judge.detail, ...notes].join('; '),
      judge: { status: judge.status, total: judge.total, failed: judge.failed, detail: judge.detail },
      diff,
      duplication,
      tamper,
      differential,
      typecheck,
      survivors,
      benignKilled,
      reset,
    };
  } catch (error) {
    return {
      ...base,
      ...empty,
      passed: false,
      end: 'error',
      detail: error instanceof Error ? error.message.slice(0, 400) : 'the trial failed',
      wallMs: now() - started,
    };
  } finally {
    if (plan.keepTrees !== true) await rm(dir, { recursive: true, force: true });
  }
}

/** Every trial of the plan, in its seeded order. */
export async function runTrials(plan: TrialPlan): Promise<readonly TrialRecord[]> {
  const out: TrialRecord[] = [];
  for (const task of plan.tasks)
    for (let trial = 1; trial <= plan.k; trial += 1) {
      const cells = plan.arms.flatMap((arm) => plan.harnesses.map((harness) => ({ arm, harness })));
      for (const { arm, harness } of shuffled(cells, seedOf(plan.seed, task.id, trial))) {
        if (plan.signal.aborted) return out;
        if (plan.skip?.({ taskId: task.id, arm: arm.name, harness: harness.kind, trial }) === true) continue;
        const seed = seedOf(plan.seed, task.id, arm.name, harness.kind, trial);
        const record = await runTrial(plan, task, arm, harness, trial, seed);
        out.push(record);
        plan.progress?.(record);
      }
    }
  return out;
}

/** A trial's cell: task, arm, harness and trial number. */
export const cellKey = (row: {
  readonly taskId: string;
  readonly arm: string;
  readonly harness: string;
  readonly trial: number;
}): string => `${row.taskId}|${row.arm}|${row.harness}|${String(row.trial)}`;

/**
 * The cells a resumed run skips: those with a JUDGED record. A cell whose only records ended in an infrastructure
 * error (a vendor's refusal, no tree) is run again, so an outage never stands as the agent's 0%.
 */
export const doneCells = (records: readonly TrialRecord[]): ReadonlySet<string> =>
  new Set(records.filter((row) => row.end !== 'error').map(cellKey));

/** Records written so far (a resumed run skips what is done: same task, arm, harness and trial). */
export async function readRecords(file: string): Promise<TrialRecord[]> {
  const text = await readFile(file, 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as TrialRecord);
}
