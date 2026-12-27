/**
 * Runs the end-task benchmark on the owner's repositories (A5.43; docs/architecture/quality-program.md § The
 * benchmark): admitted corpus tasks × quality arms × harnesses × k trials, each in a fresh isolated tree, judged by
 * the hidden tests written last. Model calls go through the APP'S OWN POOLS: a throwaway local engine started with
 * this environment's vendor keys bills and ledgers every call (server/features/evaluations/benchmark/pool-model.ts).
 * These are REAL, billed calls, and the agents run commands they choose on THIS machine: run it through the memory
 * gate (`heavy --mem <GB> -- node scripts/bench/run-arms.ts …`).
 *
 *   node scripts/bench/run-arms.ts --model fireworks/glm-5p3 --arms baseline [--harness app,bash-baseline] [--k 3]
 *     [--split held-out,canary] [--repo autohub,cuckcode] [--task <id>]… [--wall-s 1200] [--parallel 2]
 *     [--max-spend <USD> [--price-in <USD/Mtok> --price-out <USD/Mtok>]] [--base-url <url>] [--max-tasks <n>]
 *     [--out <dir>] [--work <dir>] [--cache <dir>] [--seed 1] [--keep-trees]
 *
 * `--max-spend` is a HARD stop (./spend.ts): no trial starts once the run has spent the cap, and a trial that starts
 * gets only the cap's remainder (split over `--parallel`), so its meter stops it mid-turn. A model the catalogue does
 * not price (every Fireworks model) needs `--price-in`/`--price-out` with a cap; without them the run is refused.
 * Trials the cap left unrun are listed in report.json (`spend.notRun`).
 *
 * A LOCAL model (./local-models.ts: `openai/qwen3.8-27b` on :8080, `openai/inkling-2-mini` on :8081, or any
 * openai-compatible model with `--base-url <url>`) runs against the owner's llama.cpp server: the engine gets only a
 * placeholder key for that server and no other vendor's key, the server is checked to serve that model before any
 * trial, and as the model costs $0 no price, cap or wallet is asked for. Start the server's unit first.
 *
 * Every command an agent runs, and every judge, goes behind the path sandbox (./sandbox.ts, bubblewrap): the owner's
 * checkouts, the mirrors, this corpus and other trees are not there. A machine without bubblewrap is refused;
 * `--no-sandbox` runs without it (the report says so per trial; such numbers measure leakage as much as skill).
 * Sampleshop's judges run a bench copy of its venv (./venv.ts), made once under `--cache`.
 *
 * An arm is accepted only when every switch it turns on has a real body in this host (the server's own lane wiring,
 * built against the throwaway engine: ./bench-quality.ts); otherwise the run is refused and the inert switches named.
 *
 * Writes `<out>/trials.jsonl` (one record per trial, appended as each ends; a re-run skips the trials already JUDGED
 * there and runs again the ones that ended in an infrastructure error),
 * `<out>/report.md` and `<out>/report.json`. Claude Code (`--harness claude-code`) runs only with `--claude-account`
 * and `--claude-binary`, and only the baseline arm until the CLAUDE lane's hooks carry arms.
 * Exit status: 0 done, 64 bad arguments.
 */
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { catalogueOf } from '@cuckcode/model-routing';
import { inertSwitches, isBaseline, parseArmList } from './arms.ts';
import { benchQuality } from './bench-quality.ts';
import { bashHarness } from './harness-bash.ts';
import type { HarnessPort } from './harness.ts';
import { boundTrialMemory, ensureMirror } from './isolation.ts';
import { checkLocalServer, isFree, localRunFor } from './local-models.ts';
import { benchSandboxSpec, sandboxAvailable, type SandboxSpec } from './sandbox.ts';
import { benchVenv, REPO_VENVS } from './venv.ts';
import { ownHarness } from './own.ts';
import { poolEngine } from './pool-model.ts';
import { openWallet, pricedCatalogue, SpendCap } from './spend.ts';
import { isInfraError, repoBenchReport, repoReportMarkdown } from './report.ts';
import { loadRepoCorpus, REPO_NAMES, REPO_PATHS, REPO_TASK_SPLITS, type RepoName } from './repo-tasks.ts';
import { cellKey, doneCells, readRecords, runTrials, type TrialRecord } from './trials.ts';

const CORPUS = fileURLToPath(new URL('./corpus', import.meta.url));
/** This repository's root (hidden from every trial: its corpus holds the hidden judges). */
const BENCH_REPO = fileURLToPath(new URL('../../../../', import.meta.url));

// Every trial child (the agent's commands, the judges) inherits this environment: bound its memory first.
boundTrialMemory();

const { values } = parseArgs({
  options: {
    model: { type: 'string', default: 'fireworks/glm-5p3' },
    arms: { type: 'string', default: 'baseline' },
    harness: { type: 'string', default: 'app' },
    k: { type: 'string', default: '3' },
    split: { type: 'string', default: 'held-out,canary' },
    repo: { type: 'string', default: REPO_NAMES.join(',') },
    task: { type: 'string', multiple: true, default: [] },
    'wall-s': { type: 'string', default: '1200' },
    usd: { type: 'string', default: 'none' },
    'max-spend': { type: 'string' },
    'price-in': { type: 'string' },
    'price-out': { type: 'string' },
    'base-url': { type: 'string' },
    'max-tasks': { type: 'string' },
    parallel: { type: 'string', default: '1' },
    out: { type: 'string' },
    work: { type: 'string', default: path.join(tmpdir(), 'cc-bench', 'work') },
    cache: { type: 'string', default: path.join(tmpdir(), 'cc-bench', 'mirrors') },
    corpus: { type: 'string', default: CORPUS },
    seed: { type: 'string', default: '1' },
    'keep-trees': { type: 'boolean', default: false },
    'no-sandbox': { type: 'boolean', default: false },
  },
});

function usage(message: string): never {
  process.stderr.write(`${message}\n\nSee the header of scripts/bench/run-arms.ts.\n`);
  process.exit(64);
}

const shipped = catalogueOf();
if (!shipped.has(values.model)) usage(`${values.model} is not in the catalogue`);
const rateIn = values['price-in'] === undefined ? null : Number(values['price-in']);
const rateOut = values['price-out'] === undefined ? null : Number(values['price-out']);
if ((rateIn === null) !== (rateOut === null)) usage('--price-in and --price-out go together');
if ((rateIn !== null && !(rateIn >= 0)) || (rateOut !== null && !(rateOut >= 0))) usage('a price is dollars per Mtok');
const catalogue = pricedCatalogue(
  shipped,
  values.model,
  rateIn === null || rateOut === null ? null : { inputPerMTok: rateIn, outputPerMTok: rateOut },
);
const local = localRunFor(catalogue, values.model, values['base-url']);
if (local.kind === 'refused') usage(local.why);
const free = isFree(catalogue, values.model);
const maxSpend = values['max-spend'] === undefined ? null : Number(values['max-spend']);
if (maxSpend !== null && !(maxSpend > 0)) usage('--max-spend is dollars above 0');
if (maxSpend !== null && (catalogue.get(values.model)?.price ?? null) === null)
  usage(`${values.model} has no price, so --max-spend could not stop it: give --price-in and --price-out`);
const cap = maxSpend === null ? null : new SpendCap(maxSpend);
// The owner's wallet (2026-11-23: a fixed real-model budget): when it exists, every run must name a cap within what is
// left, the cap is reserved up front (a killed run keeps it spent) and the unspent part is refunded at the end.
const wallet = openWallet(
  process.env['CUCK_BENCH_WALLET'] ?? path.join(homedir(), '.config', 'cuck-bench', 'wallet.json'),
);
// A $0 model (a local one) spends nothing from it, so it asks for no cap.
if (wallet !== null && !free) {
  if (maxSpend === null)
    usage(`the bench wallet (${wallet.path}) holds $${wallet.remaining.toFixed(2)}: give --max-spend`);
  if (maxSpend > wallet.remaining)
    usage(`--max-spend $${String(maxSpend)} is more than the wallet's $${wallet.remaining.toFixed(2)}`);
  wallet.reserve(maxSpend);
}
const k = Number(values.k);
const parallel = Number(values.parallel);
const wallSeconds = Number(values['wall-s']);
const usd = values.usd === 'none' ? null : Number(values.usd);
if (!Number.isInteger(k) || k < 1) usage('--k is a whole number of at least 1');
if (!Number.isInteger(parallel) || parallel < 1) usage('--parallel is a whole number of at least 1');
if (!(wallSeconds > 0)) usage('--wall-s is seconds');
let arms;
try {
  arms = parseArmList(values.arms);
} catch (error) {
  usage(error instanceof Error ? error.message : 'bad --arms');
}
const splits = values.split.split(',').filter((s) => s !== '');
for (const split of splits) if (!(REPO_TASK_SPLITS as readonly string[]).includes(split)) usage(`no split ${split}`);
const repos = values.repo.split(',').filter((r) => r !== '') as RepoName[];
for (const repo of repos) if (!(REPO_NAMES as readonly string[]).includes(repo)) usage(`no repo ${repo}`);

const corpus = await loadRepoCorpus(values.corpus);
for (const problem of corpus.problems) process.stderr.write(`skipped: ${problem}\n`);
const matching = corpus.tasks.filter(
  (task) =>
    task.admitted !== null &&
    repos.includes(task.repo) &&
    splits.includes(task.split) &&
    (values.task.length === 0 || values.task.includes(task.id)),
);
const maxTasks = values['max-tasks'] === undefined ? null : Number(values['max-tasks']);
if (maxTasks !== null && !(Number.isInteger(maxTasks) && maxTasks > 0)) usage('--max-tasks is a whole number');
const tasks = maxTasks === null ? matching : matching.slice(0, maxTasks);
if (tasks.length === 0) usage('no admitted task matches');

let sandbox: SandboxSpec | null = null;
if (!values['no-sandbox']) {
  if (!(await sandboxAvailable()))
    usage('bubblewrap (bwrap) does not run here: install it, or pass --no-sandbox (agents could read the future)');
  sandbox = benchSandboxSpec([values.cache, values.work, values.corpus, BENCH_REPO]);
} else process.stderr.write('bench: --no-sandbox: agents can read the owner’s checkouts and the mirrors\n');

if (local.kind === 'local') {
  const problem = await checkLocalServer(local.baseUrl, catalogue.get(values.model)?.vendorModel ?? values.model);
  if (problem !== null) usage(problem);
}
// A local run's engine holds only the local server's account: no paid vendor's key is in it.
const engine = await poolEngine(
  {},
  local.kind === 'local' ? { vendors: ['openai-compatible'], source: local.source } : {},
);
const quality = benchQuality(engine.services, await engine.principal());
const harnesses: HarnessPort[] = [];
for (const kind of values.harness.split(',').filter((h) => h !== '')) {
  if (kind === 'app') harnesses.push(ownHarness({ model: engine.model, catalogue, ...quality.harness }));
  else if (kind === 'bash-baseline') harnesses.push(bashHarness({ model: engine.model, catalogue }));
  else usage(`--harness ${kind}: app or bash-baseline here (claude-code needs a subscription the owner approved)`);
}
// An arm no harness here can carry is refused before anything runs (a resumed run would retry it forever).
for (const harness of harnesses)
  for (const arm of arms)
    if (!(harness.carriesArm ?? isBaseline)(arm)) {
      await engine.close();
      const inert = harness.kind === 'app' ? inertSwitches(arm, quality.carried) : [];
      usage(
        `the ${harness.kind} harness cannot carry the arm ${arm.name}` +
          (inert.length === 0 ? '' : `: no body here for ${inert.join(', ')} (their lanes have not landed)`),
      );
    }

const out = values.out ?? path.join(values.work, `run-${new Date().toISOString().replace(/[:.]/g, '-')}`);
await mkdir(out, { recursive: true });
const log = path.join(out, 'trials.jsonl');
const done = await readRecords(log);
const key = cellKey;
// Only judged trials are done: one that ended in an infrastructure error (a vendor's refusal, no tree) runs again.
const judgedBefore = done.filter((row) => !isInfraError(row));
const finished = doneCells(done);
const mirrors: Partial<Record<RepoName, string>> = {};
const venvs: Partial<Record<RepoName, string>> = {};
for (const repo of new Set(tasks.map((task) => task.repo))) {
  mirrors[repo] = await ensureMirror(REPO_PATHS[repo], values.cache, repo);
  const source = REPO_VENVS[repo];
  if (source !== undefined) venvs[repo] = await benchVenv(source, REPO_PATHS[repo], values.cache, repo);
}

const controller = new AbortController();
process.once('SIGINT', () => {
  controller.abort();
});
process.stderr.write(
  `bench: ${String(tasks.length)} tasks × ${String(arms.length)} arms × ${String(harnesses.length)} harnesses × k=${String(k)} ` +
    `on ${values.model}${local.kind === 'local' ? ` at ${local.baseUrl}` : ''} (${String(finished.size)} already done) → ${out}\n`,
);
const started = Date.now();
// Each task in its own lane of `parallel`; inside a task the trials run in their seeded order.
const queue = [...tasks];
const records: TrialRecord[] = [...judgedBefore];
for (const row of done) cap?.add(row.costUsd);
const spentBefore = cap?.spent ?? 0;
const lanes = Math.min(parallel, queue.length);
const notRun: string[] = [];
await Promise.all(
  Array.from({ length: lanes }, async () => {
    for (let task = queue.shift(); task !== undefined; task = queue.shift()) {
      await runTrials({
        tasks: [task],
        arms,
        harnesses,
        modelId: values.model,
        k,
        budget: { wallMs: wallSeconds * 1000, usd },
        budgetNow: () => ({
          wallMs: wallSeconds * 1000,
          usd: cap === null ? usd : Math.min(usd ?? Infinity, cap.budgetFor(lanes)),
        }),
        mirrors,
        work: values.work,
        sandbox,
        venvs,
        seed: Number(values.seed),
        signal: controller.signal,
        keepTrees: values['keep-trees'],
        skip: (row) => {
          if (finished.has(key(row))) return true;
          if (cap?.exhausted !== true) return false;
          notRun.push(key(row));
          return true;
        },
        progress: (row) => {
          cap?.add(row.costUsd);
          // A trial cut short by Ctrl-C is not a result: it is left unrecorded, so a re-run runs it again.
          if (controller.signal.aborted) {
            notRun.push(key(row));
            return;
          }
          records.push(row);
          void appendFile(log, `${JSON.stringify(row)}\n`);
          process.stderr.write(
            `${row.passed ? 'PASS' : 'FAIL'} ${row.repo}/${row.taskId} ${row.arm} ${row.harness} #${String(row.trial)} ` +
              `(${(row.wallMs / 1000).toFixed(0)} s, ${String(row.inputTokens)}/${String(row.outputTokens)} tok): ${row.detail}\n`,
          );
        },
      });
    }
  }),
);
const ledger = await engine.ledgerTotals();
await engine.close();
const report = repoBenchReport(records, { k, base: arms[0]?.name ?? 'baseline' });
const markdown = repoReportMarkdown(report);
await writeFile(path.join(out, 'report.md'), markdown);
await writeFile(
  path.join(out, 'report.json'),
  `${JSON.stringify(
    {
      at: new Date().toISOString(),
      model: values.model,
      arms: arms.map((arm) => arm.name),
      harnesses: harnesses.map((harness) => harness.kind),
      k,
      seed: Number(values.seed),
      tasks: tasks.map((task) => `${task.repo}/${task.id}`),
      wallMs: Date.now() - started,
      ledger,
      spend:
        cap === null
          ? null
          : { cap: cap.cap, spent: cap.spent, unpricedTrials: cap.unpricedTrials, stopped: notRun.length > 0, notRun },
      report,
    },
    null,
    2,
  )}\n`,
);
process.stdout.write(markdown);
if (wallet !== null && !free && cap !== null && maxSpend !== null) wallet.refund(maxSpend - (cap.spent - spentBefore));
if (cap !== null)
  process.stdout.write(
    `\nSpend: $${cap.spent.toFixed(4)} of the $${cap.cap.toFixed(2)} cap` +
      (notRun.length === 0
        ? '; every trial ran.\n'
        : `; ${controller.signal.aborted ? 'interrupted' : 'stopped at the cap'}, ${String(notRun.length)} trials not run.\n`),
  );
process.stdout.write(
  `\nLedger: ${String(ledger.calls)} calls, ${String(ledger.inputTokens)}/${String(ledger.outputTokens)} tokens, ` +
    `${ledger.costUsd === null ? `unpriced (${String(ledger.unpricedCalls)} calls)` : `$${ledger.costUsd.toFixed(4)}`}\n`,
);
