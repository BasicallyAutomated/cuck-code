/**
 * The head-to-head benchmark from the command line (scripts/benchmark.ts runs this): every task through the app and
 * through OpenCode with the same model, budget and machine, several times, then the report and the gate. It is the
 * check that re-runs before a release; its exit status is the gate (0 pass, 1 fail, 2 unmeasured, 64 bad arguments).
 *
 *   node scripts/benchmark.ts --models fireworks/glm-5p3,anthropic/claude-sonnet-5-5 --main fireworks/glm-5p3 \
 *     [--reps 3] [--usd 0.50 | --usd none] [--wall-s 300] [--tasks <folder>]… [--no-public] \
 *     [--opencode <binary>] [--out report.json] [--work <folder>]
 *
 * Keys come from the environment (ANTHROPIC_API_KEY, FIREWORKS_API_KEY, OPENAI_API_KEY) and go only to their own
 * vendor: the app's calls through the provider adapters, OpenCode's as its own sign-in. These are REAL, billed calls.
 * Both agents run commands they choose in each attempt's folder on THIS machine: run it on a scratch machine.
 */
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { catalogueOf, type VendorKind } from '@cuckcode/model-routing';
import { Secret } from '../../../core/secrets/secret.ts';
import { OpenCodeEngine } from '../../engines/opencode.ts';
import { folderSandboxes } from '../runner.ts';
import { ownHarness } from './own.ts';
import { directModelPort } from './direct-model.ts';
import { openCodeHarness } from './opencode.ts';
import { benchReport, reportMarkdown } from './report.ts';
import { runBenchmark } from './run.ts';
import { loadProjectTasks, publicTasks, type BenchTask } from './tasks.ts';

const KEY_VARIABLE: Partial<Readonly<Record<VendorKind, string>>> = {
  anthropic: 'ANTHROPIC_API_KEY',
  fireworks: 'FIREWORKS_API_KEY',
  'openai-compatible': 'OPENAI_API_KEY',
};
const SIGN_IN_VENDOR: Partial<Readonly<Record<VendorKind, 'anthropic' | 'fireworks' | 'openai-compatible'>>> = {
  anthropic: 'anthropic',
  fireworks: 'fireworks',
  'openai-compatible': 'openai-compatible',
};

function usage(message: string): never {
  process.stderr.write(`${message}\n\nSee the header of server/features/evaluations/benchmark/cli.ts.\n`);
  process.exit(64);
}

const { values } = parseArgs({
  options: {
    models: { type: 'string' },
    main: { type: 'string' },
    reps: { type: 'string', default: '3' },
    usd: { type: 'string', default: '0.5' },
    'wall-s': { type: 'string', default: '300' },
    tasks: { type: 'string', multiple: true, default: [] },
    'no-public': { type: 'boolean', default: false },
    opencode: { type: 'string', default: 'opencode' },
    out: { type: 'string' },
    work: { type: 'string' },
  },
});

const catalogue = catalogueOf();
const models = (values.models ?? '').split(',').filter((id) => id !== '');
if (models.length === 0) usage('--models names no model');
for (const id of models) if (!catalogue.has(id)) usage(`${id} is not in the catalogue`);
const main = values.main ?? models[0] ?? '';
if (!models.includes(main)) usage('--main must be one of --models');
const repetitions = Number(values.reps);
const wallSeconds = Number(values['wall-s']);
const usd = values.usd === 'none' ? null : Number(values.usd);
if (!Number.isInteger(repetitions) || repetitions < 1) usage('--reps is a whole number of at least 1');
if (!(wallSeconds > 0)) usage('--wall-s is a number of seconds');
if (usd !== null && !(usd > 0)) usage('--usd is dollars above 0, or none');

const tasks: BenchTask[] = values['no-public'] ? [] : [...publicTasks()];
for (const folder of values.tasks) {
  const loaded = await loadProjectTasks(path.resolve(folder));
  for (const problem of loaded.problems) process.stderr.write(`skipped: ${problem}\n`);
  tasks.push(...loaded.tasks);
}
if (tasks.length === 0) usage('no task to run');

const keyFor = (vendor: string): Secret | null => {
  const name = KEY_VARIABLE[vendor as VendorKind];
  const value = name === undefined ? undefined : process.env[name];
  return value === undefined || value === '' ? null : new Secret(value);
};
const vendorOf = (modelId: string): VendorKind => catalogue.get(modelId)?.vendor ?? 'local';
for (const id of models)
  if (keyFor(vendorOf(id)) === null) usage(`${id} needs ${KEY_VARIABLE[vendorOf(id)] ?? 'a key'} in the environment`);

const engine = new OpenCodeEngine({
  binary: values.opencode,
  signIns: {
    signIn(accountId) {
      const vendor = SIGN_IN_VENDOR[accountId as VendorKind];
      const secret = keyFor(accountId);
      if (vendor === undefined || secret === null) return Promise.reject(new Error(`no key for ${accountId}`));
      return Promise.resolve({ kind: 'api-key', accountId, vendor, secret });
    },
  },
});

const work = values.work ?? (await mkdtemp(path.join(tmpdir(), 'app-benchmark-')));
await mkdir(work, { recursive: true });
const controller = new AbortController();
process.once('SIGINT', () => {
  controller.abort();
});
process.stderr.write(
  `benchmark: ${String(tasks.length)} tasks × ${String(models.length)} models × ${String(repetitions)} runs × 2 ` +
    `harnesses in ${work} (real, billed calls; agents run commands on this machine)\n`,
);
const attempts = await runBenchmark({
  tasks,
  models,
  harnesses: [
    ownHarness({ model: directModelPort(catalogue, keyFor), catalogue }),
    openCodeHarness({ engine, accountId: vendorOf, catalogue }),
  ],
  repetitions,
  budget: { wallMs: wallSeconds * 1000, usd },
  sandboxes: folderSandboxes(work),
  signal: controller.signal,
  progress: (row) => {
    process.stderr.write(
      `${row.passed ? 'PASS' : 'FAIL'}  ${row.harness} ${row.modelId} ${row.taskId} #${String(row.repetition)}: ${row.detail}\n`,
    );
  },
});
const report = benchReport(attempts, models, { mainModel: main, minRepetitions: repetitions, taskCount: tasks.length });
process.stdout.write(reportMarkdown(report));
if (values.out !== undefined)
  await writeFile(
    values.out,
    `${JSON.stringify({ at: new Date().toISOString(), tasks: tasks.map((t) => t.id), report, attempts }, null, 2)}\n`,
  );
process.exit(report.gate.verdict === 'pass' ? 0 : report.gate.verdict === 'fail' ? 1 : 2);
