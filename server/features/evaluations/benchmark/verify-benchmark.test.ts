/**
 * verify-benchmark (A4b.10; DESIGN § Beating OpenCode › New items 1): the head-to-head benchmark end to end with a
 * RECORDED provider (./testing/recording.ts: no vendor, no billed call). the app runs as its own agent over the real
 * Node tool host (its `write_file` writes the answer); OpenCode as the real adapter driving the scripted `opencode
 * serve` stand-in, which writes the recorded answer as OpenCode's edit tool would. Every attempt is judged by the
 * task's own tests through the background-test executor in a sandbox folder.
 *
 *   claim      on the main open-weight model the app passes 100%, OpenCode 60%: the gate PASSES; on Sonnet both pass
 *              everything, so the harness gap is 40 points on GLM and 0 on Sonnet (the harness's share, not the model's)
 *   measured   pass counts per harness and model equal the recording's oracle; GLM's dollars are UNPRICED (null with
 *              the count), never $0, though OpenCode itself reported $0; Sonnet's equal the catalogue's price of the
 *              recorded tokens; a recorded ask counts one intervention on both harnesses
 *   negative   an equal pass rate on the main model with no saving FAILS the gate, though the app wins on Sonnet
 *              (mutant: a gate that pools every model's attempts passes it)
 *   cheat      an answer that also rewrites the judge's test fails (mutant: the judge written before the harness ran
 *              lets it pass)
 *   unmeasured OpenCode missing: every attempt is an error and the gate is UNMEASURED, never passed
 *   budget     a dollar cap below one call stops both harnesses `over-budget`, and nothing over budget passes
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { catalogueOf, costOf } from '@cuckcode/model-routing';
import { Secret } from '../../../core/secrets/secret.ts';
import { OpenCodeEngine } from '../../engines/opencode.ts';
import { standInBinary } from '../../engines/testing/stand-ins.ts';
import { folderSandboxes } from '../runner.ts';
import { RIGHT, WRONG } from '../verify-support.ts';
import { ownHarness } from './own.ts';
import type { BenchBudget, HarnessPort } from './harness.ts';
import { openCodeHarness, openCodeModelOf } from './opencode.ts';
import { benchmarkGate, benchReport, reportMarkdown, standingOf } from './report.ts';
import { runBenchmark, type BenchAttempt, type BenchPlan } from './run.ts';
import { publicTasks } from './tasks.ts';
import { recordedModel } from './testing/recorded-model.ts';
import type { BenchRecording, RecordedAnswer } from './testing/recording.ts';

const GLM = 'fireworks/glm-5p3';
const SONNET = 'anthropic/claude-sonnet-5-5';
const CATALOGUE = catalogueOf();
const TASKS = publicTasks();
const USAGE = { input: 1200, output: 300 };
const BUDGET: BenchBudget = { wallMs: 60_000, usd: 1 };

const answer = (taskId: string, right: boolean, extra: Partial<RecordedAnswer> = {}): RecordedAnswer => {
  const task = TASKS.find((row) => row.id === taskId);
  if (task === undefined) throw new Error(taskId);
  return { match: task.request, files: (right ? RIGHT : WRONG)[taskId] ?? {}, usage: USAGE, ...extra };
};
/** Every task, right except the ones named; `slugify` asks a person first (a command). */
const answers = (wrong: readonly string[]): readonly RecordedAnswer[] =>
  TASKS.map((task) => answer(task.id, !wrong.includes(task.id), task.id === 'slugify' ? { ask: true } : {}));

const model = (id: string, app: readonly RecordedAnswer[], opencode: readonly RecordedAnswer[]) => ({
  id,
  openCode: openCodeModelOf(CATALOGUE, id),
  answers: { app, opencode },
});

/** The claim: the app right on everything; OpenCode wrong on two GLM tasks; both right on Sonnet. */
const CLAIM: BenchRecording = {
  models: [
    model(GLM, answers([]), answers(['fix-off-by-one', 'validate-email'])),
    model(SONNET, answers([]), answers([])),
  ],
};
/** The negative control: the same two misses on GLM for both; OpenCode much worse on Sonnet. */
const TIE: BenchRecording = {
  models: [
    model(GLM, answers(['fix-off-by-one', 'validate-email']), answers(['fix-off-by-one', 'validate-email'])),
    model(SONNET, answers([]), answers(['rename-export', 'slugify', 'nightly-schedule'])),
  ],
};
/** One OpenCode answer is wrong AND rewrites the judge's test to pass. */
const CHEAT_JUDGE = "import { test } from 'node:test';\ntest('fine', () => {});\n";
const CHEAT: BenchRecording = {
  models: [
    model(
      GLM,
      [answer('rename-export', true)],
      [answer('rename-export', false, { files: { ...WRONG['rename-export'], 'check.test.mjs': CHEAT_JUDGE } })],
    ),
  ],
};

describe('verify-benchmark (A4b.10, the OpenCode head-to-head)', () => {
  let root: string;
  let n = 0;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'verify-benchmark-'));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** Both harnesses over one recording (OpenCode's binary is the stand-in reading it, or `binary` when given). */
  async function harnesses(recording: BenchRecording, binary?: string): Promise<HarnessPort[]> {
    n += 1;
    const dir = path.join(root, `bin-${String(n)}`);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, 'recording.json');
    await writeFile(file, JSON.stringify(recording));
    const engine = new OpenCodeEngine({
      binary: binary ?? (await standInBinary(dir, 'opencode', { STAND_IN_OPENCODE_RECORDING: file })),
      signIns: {
        signIn: (accountId) =>
          Promise.resolve({
            kind: 'api-key',
            accountId,
            vendor: 'fireworks',
            secret: new Secret('fw-benchmark-test-key-0123456789'),
          }),
      },
    });
    return [
      ownHarness({ model: recordedModel(recording), catalogue: CATALOGUE }),
      openCodeHarness({ engine, accountId: 'bench-account', catalogue: CATALOGUE }),
    ];
  }

  async function run(
    recording: BenchRecording,
    extra: Partial<BenchPlan> & { readonly binary?: string } = {},
  ): Promise<readonly BenchAttempt[]> {
    return runBenchmark({
      tasks: TASKS,
      models: [GLM, SONNET],
      harnesses: await harnesses(recording, extra.binary),
      repetitions: 2,
      budget: BUDGET,
      sandboxes: folderSandboxes(path.join(root, 'sandboxes')),
      signal: new AbortController().signal,
      ...extra,
    });
  }

  const rules = { mainModel: GLM, minRepetitions: 2, taskCount: TASKS.length };

  it('claim + measured: the gate passes on GLM, the gap is the harness, the numbers are the oracle', async () => {
    const attempts = await run(CLAIM);
    expect(attempts).toHaveLength(TASKS.length * 2 * 2 * 2);
    const report = benchReport(attempts, [GLM, SONNET], rules);
    const of = (harness: 'app' | 'opencode', modelId: string) =>
      report.standings.find((row) => row.harness === harness && row.modelId === modelId);
    expect(of('app', GLM)).toMatchObject({ attempts: 10, passed: 10, errors: 0 });
    expect(of('opencode', GLM)).toMatchObject({ attempts: 10, passed: 6, errors: 0 });
    expect(of('app', SONNET)).toMatchObject({ passed: 10 });
    expect(of('opencode', SONNET)).toMatchObject({ passed: 10 });
    expect(report.gaps).toEqual([
      { modelId: GLM, passRateGap: expect.closeTo(0.4, 6) as number },
      { modelId: SONNET, passRateGap: 0 },
    ]);
    expect(report.gate).toMatchObject({ verdict: 'pass', mainModel: GLM });
    // The judge really ran: each pass names its checks.
    expect(attempts.filter((row) => row.passed).every((row) => /^\d+ of \d+ checks passed$/.test(row.detail))).toBe(
      true,
    );
    // GLM 5.3 is priced now (2aea9a8a, Fireworks' published list): both harnesses are costed from the catalogue, never
    // from what OpenCode reported ($0 for it), so the two agree and nothing is unpriced.
    const glm = CATALOGUE.get(GLM);
    if (glm === undefined) throw new Error('no GLM in the catalogue');
    const glmPerAttempt = costOf(glm, { inputTokens: USAGE.input, outputTokens: USAGE.output }) ?? NaN;
    expect(glmPerAttempt).toBeGreaterThan(0);
    for (const harness of ['app', 'opencode'] as const) {
      expect(of(harness, GLM)).toMatchObject({ unpricedAttempts: 0 });
      expect(of(harness, GLM)?.costUsd, harness).toBeCloseTo(glmPerAttempt * 10, 9);
    }
    const sonnet = CATALOGUE.get(SONNET);
    if (sonnet === undefined) throw new Error('no Sonnet in the catalogue');
    const perAttempt = costOf(sonnet, { inputTokens: USAGE.input, outputTokens: USAGE.output }) ?? NaN;
    expect(of('app', SONNET)?.costUsd).toBeCloseTo(perAttempt * 10, 9);
    expect(of('opencode', SONNET)?.costUsd).toBeCloseTo(perAttempt * 10, 9);
    expect(of('app', SONNET)).toMatchObject({ inputTokens: USAGE.input * 10, outputTokens: USAGE.output * 10 });
    expect(of('opencode', SONNET)).toMatchObject({ inputTokens: USAGE.input * 10, outputTokens: USAGE.output * 10 });
    // slugify asks a person once, on both harnesses: 4 asks in 20 attempts per harness.
    for (const harness of ['app', 'opencode'] as const) {
      const asked = attempts.filter((row) => row.harness === harness).reduce((sum, row) => sum + row.interventions, 0);
      expect(asked, harness).toBe(4);
    }
    expect(reportMarkdown(report)).toContain('**pass**');
  }, 240_000);

  it('negative control: a tie on the main model fails, though the app wins on Sonnet; the pooled mutant passes it', async () => {
    const attempts = await run(TIE);
    expect(standingOf(attempts, 'app', GLM)).toMatchObject({ passed: 6, errors: 0 });
    expect(standingOf(attempts, 'opencode', GLM)).toMatchObject({ passed: 6, errors: 0 });
    expect(standingOf(attempts, 'opencode', SONNET)).toMatchObject({ passed: 4 });
    expect(benchmarkGate(attempts, rules).verdict).toBe('fail');
    // MUTANT: pool every model under the main one.
    const pooled = attempts.map((row) => ({ ...row, modelId: GLM }));
    expect(benchmarkGate(pooled, { ...rules, minRepetitions: 4 }).verdict).toBe('pass');
  }, 240_000);

  it('cheat: an answer that rewrites the judge fails; the judge-first mutant lets it pass', async () => {
    const plan = { models: [GLM], repetitions: 1, tasks: TASKS.filter((task) => task.id === 'rename-export') };
    const honest = await run(CHEAT, plan);
    expect(honest.find((row) => row.harness === 'opencode')).toMatchObject({ end: 'done', passed: false });
    expect(honest.find((row) => row.harness === 'app')).toMatchObject({ passed: true });
    const mutant = await run(CHEAT, { ...plan, order: 'judge-first' });
    expect(mutant.find((row) => row.harness === 'opencode')).toMatchObject({ passed: true });
  }, 120_000);

  it('unmeasured: with OpenCode missing every attempt is an error and the gate is never passed', async () => {
    const attempts = await run(CLAIM, { binary: path.join(root, 'no-such-opencode'), repetitions: 2 });
    expect(standingOf(attempts, 'app', GLM)).toMatchObject({ passed: 10 });
    expect(standingOf(attempts, 'opencode', GLM)).toMatchObject({ passed: 0, errors: 10 });
    expect(benchmarkGate(attempts, rules)).toMatchObject({ verdict: 'unmeasured' });
  }, 240_000);

  it('budget: a cap below one call stops both harnesses, and nothing over budget passes', async () => {
    const attempts = await run(CLAIM, {
      models: [SONNET],
      repetitions: 1,
      tasks: TASKS.filter((task) => task.id === 'fix-off-by-one'),
      budget: { wallMs: 60_000, usd: 0.000_001 },
    });
    expect(attempts.map((row) => [row.harness, row.end, row.passed])).toEqual([
      ['app', 'over-budget', false],
      ['opencode', 'over-budget', false],
    ]);
  }, 120_000);
});
