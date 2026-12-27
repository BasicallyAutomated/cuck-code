/**
 * Admits drafted end-task benchmark tasks (A5.43; docs/architecture/quality-program.md § The benchmark). A draft is a
 * corpus folder (`server/features/evaluations/benchmark/corpus/<repo>/<task>/task.json`) a person wrote: the request,
 * the parent and reference commits, the judge's paths and command, the setup. Admission makes a tree at the reference
 * and one at the parent, runs the judge on both, and admits the task ONLY when the reference passes and the parent
 * fails (a canary: both fail; a test-writing task: the reference's tests also kill every mutant). Admitted, the judge's
 * files are copied from the reference into `judge/` and task.json gains its `admitted` record; refused, nothing is
 * written. Exit status: 0 every task admitted, 1 any refused, 64 bad arguments.
 *
 * Judges run test commands: run this through the memory gate (`heavy --mem <GB> -- node scripts/bench/admit-task.ts …`).
 *
 * The judges run behind the same path sandbox as a trial's (./sandbox.ts), so a task is admitted in the environment
 * it will be judged in; `--no-sandbox` runs them without it. `--check` re-runs the negative control of tasks already
 * admitted (after a change to the sandbox or the venv) and writes nothing.
 *
 *   node scripts/bench/admit-task.ts --task <repo>/<task>… [--corpus <dir>] [--cache <dir>] [--work <dir>]
 *     [--repo-path <repo>=<path>]… [--force] [--check] [--no-sandbox]
 */
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { admitRepoTask, type RepoTaskDraft } from './admission.ts';
import { ensureMirror } from './isolation.ts';
import { benchVenv, REPO_VENVS } from './venv.ts';
import { benchSandboxSpec, sandboxAvailable } from './sandbox.ts';
import { writeTree } from '../runner.ts';
import { loadRepoTask, REPO_NAMES, REPO_PATHS, storedTree, type RepoName } from './repo-tasks.ts';

const CORPUS = fileURLToPath(new URL('./corpus', import.meta.url));
/** This repository's root (hidden from the judges: its corpus holds every task's judge). */
const BENCH_REPO = fileURLToPath(new URL('../../../../', import.meta.url));

const { values } = parseArgs({
  options: {
    task: { type: 'string', multiple: true, default: [] },
    corpus: { type: 'string', default: CORPUS },
    cache: { type: 'string', default: path.join(tmpdir(), 'cc-bench', 'mirrors') },
    work: { type: 'string' },
    'repo-path': { type: 'string', multiple: true, default: [] },
    force: { type: 'boolean', default: false },
    check: { type: 'boolean', default: false },
    'no-sandbox': { type: 'boolean', default: false },
  },
});

function usage(message: string): never {
  process.stderr.write(`${message}\n\nSee the header of scripts/bench/admit-task.ts.\n`);
  process.exit(64);
}

const paths: Record<RepoName, string> = { ...REPO_PATHS };
for (const pair of values['repo-path']) {
  const [name, where] = pair.split('=');
  if (!(REPO_NAMES as readonly string[]).includes(name ?? '') || where === undefined) usage(`bad --repo-path ${pair}`);
  paths[name as RepoName] = where;
}
if (values.task.length === 0) usage('--task <repo>/<task> names no task');
if (!values['no-sandbox'] && !(await sandboxAvailable()))
  usage('bubblewrap (bwrap) does not run here: install it, or pass --no-sandbox');
const sandbox = values['no-sandbox']
  ? null
  : benchSandboxSpec([values.cache, ...(values.work === undefined ? [] : [values.work]), values.corpus, BENCH_REPO]);

let refusals = 0;
for (const ref of values.task) {
  const [repo, id] = ref.split('/');
  if (!(REPO_NAMES as readonly string[]).includes(repo ?? '') || id === undefined) usage(`bad --task ${ref}`);
  const folder = path.join(values.corpus, repo as RepoName, id);
  const loaded = await loadRepoTask(folder, repo as RepoName);
  if ('problem' in loaded) {
    process.stderr.write(`REFUSED ${ref}: ${loaded.problem}\n`);
    refusals += 1;
    continue;
  }
  if (loaded.admitted !== null && !values.force && !values.check) {
    process.stderr.write(`skip ${ref}: already admitted ${loaded.admitted.at} (--force re-admits)\n`);
    continue;
  }
  const mirror = await ensureMirror(paths[loaded.repo], values.cache, loaded.repo);
  const venvSource = REPO_VENVS[loaded.repo];
  const venv =
    venvSource === undefined ? null : await benchVenv(venvSource, paths[loaded.repo], values.cache, loaded.repo);
  const { admitted: _a, judgeFiles: _j, reference: _r, ...rest } = loaded;
  const draft: RepoTaskDraft = {
    ...rest,
    differential:
      loaded.differential === null
        ? null
        : { command: loaded.differential.command, timeoutMs: loaded.differential.timeoutMs },
  };
  const started = Date.now();
  const result = await admitRepoTask(draft, {
    mirror,
    venv,
    sandbox,
    ...(values.work === undefined ? {} : { work: values.work }),
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(0);
  if (!result.admitted || result.file === null) {
    process.stderr.write(`REFUSED ${ref} (${seconds} s): ${result.reason}\n`);
    refusals += 1;
    continue;
  }
  if (values.check) {
    process.stderr.write(`HOLDS ${ref} (${seconds} s): ${result.reason}\n`);
    continue;
  }
  await writeTree(path.join(folder, 'judge'), storedTree(result.judgeFiles));
  await writeFile(path.join(folder, 'task.json'), `${JSON.stringify(result.file, null, 2)}\n`);
  process.stderr.write(`ADMITTED ${ref} (${seconds} s): ${result.reason}\n`);
}
process.exit(refusals === 0 ? 0 : 1);
