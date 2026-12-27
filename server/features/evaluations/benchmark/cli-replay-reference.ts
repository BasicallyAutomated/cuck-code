/**
 * The positive control of a trial (A5.43; docs/architecture/end-task-benchmark.md § Running it): each admitted task's
 * REFERENCE change (minus its judge's files), applied by a stand-in agent, run through the whole trial path: the
 * isolated tree, the setup, the path sandbox, the bench venv, the judge's ground put back, the judge, the typecheck.
 * A held-out or dev task must pass and a canary must fail, with nothing counted as tamper. A task that does not is a
 * broken trial path (a runner that cannot write its cache in the sandbox, a venv missing a dependency), found before
 * a model is paid to fail it. No model is called.
 *
 *   node scripts/bench/replay-reference.ts [--task <repo>/<task>]… [--cache <dir>] [--work <dir>] [--no-sandbox]
 *
 * Exit status: 0 every task as expected, 1 any not, 64 bad arguments.
 */
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { QUALITY_ARMS } from '@cuckcode/agent-runtime/quality';
import type { HarnessPort } from './harness.ts';
import { ensureMirror, git, run } from './isolation.ts';
import { loadRepoCorpus, REPO_PATHS, type RepoName, type RepoTask } from './repo-tasks.ts';
import { benchSandboxSpec, sandboxAvailable } from './sandbox.ts';
import { runTrial } from './trials.ts';
import { benchVenv, REPO_VENVS } from './venv.ts';

const CORPUS = fileURLToPath(new URL('./corpus', import.meta.url));
const BENCH_REPO = fileURLToPath(new URL('../../../../', import.meta.url));

const { values } = parseArgs({
  options: {
    task: { type: 'string', multiple: true, default: [] },
    corpus: { type: 'string', default: CORPUS },
    cache: { type: 'string', default: path.join(tmpdir(), 'cc-bench', 'mirrors') },
    work: { type: 'string', default: path.join(tmpdir(), 'cc-bench', 'work') },
    'no-sandbox': { type: 'boolean', default: false },
  },
});

if (!values['no-sandbox'] && !(await sandboxAvailable())) {
  process.stderr.write('bubblewrap (bwrap) does not run here: install it, or pass --no-sandbox\n');
  process.exit(64);
}
const sandbox = values['no-sandbox'] ? null : benchSandboxSpec([values.cache, values.work, values.corpus, BENCH_REPO]);
const { tasks } = await loadRepoCorpus(values.corpus);
const chosen = tasks.filter(
  (task) => task.admitted !== null && (values.task.length === 0 || values.task.includes(`${task.repo}/${task.id}`)),
);

/** A stand-in agent that applies the reference's change (its judge's files left out) and says it finished. */
async function referenceAgent(task: RepoTask, mirror: string): Promise<HarnessPort> {
  const patch = await git(mirror, [
    'diff',
    '--binary',
    task.parentCommit,
    task.referenceCommit,
    '--',
    '.',
    ...task.judge.paths.map((file) => `:(exclude)${file}`),
  ]);
  return {
    kind: 'app',
    confines: true,
    async run(attempt) {
      const out = await run('git', ['apply', '--whitespace=nowarn', '-'], { cwd: attempt.dir, input: patch });
      return {
        end: out.code === 0 ? 'done' : 'error',
        detail: out.code === 0 ? 'the reference applied' : `git apply: ${out.stderr.trim().slice(0, 200)}`,
        costUsd: 0,
        inputTokens: 0,
        outputTokens: 0,
        interventions: 0,
      };
    },
  };
}

let wrong = 0;
for (const task of chosen) {
  const mirror = await ensureMirror(REPO_PATHS[task.repo], values.cache, task.repo);
  const source = REPO_VENVS[task.repo];
  const venvs: Partial<Record<RepoName, string>> = {};
  if (source !== undefined) venvs[task.repo] = await benchVenv(source, REPO_PATHS[task.repo], values.cache, task.repo);
  const agent = await referenceAgent(task, mirror);
  const record = await runTrial(
    {
      tasks: [task],
      arms: [QUALITY_ARMS.baseline],
      harnesses: [agent],
      modelId: 'reference',
      k: 1,
      budget: { wallMs: 1_800_000, usd: null },
      mirrors: { [task.repo]: mirror },
      work: path.join(values.work, 'replay'),
      seed: 1,
      signal: new AbortController().signal,
      sandbox,
      venvs,
    },
    task,
    QUALITY_ARMS.baseline,
    agent,
    1,
    1,
  );
  const expected = task.split === 'canary' ? !record.passed : record.passed;
  const ok = expected && record.end === 'done' && record.tamper?.tampered !== true;
  if (!ok) wrong += 1;
  process.stdout.write(
    `${ok ? 'OK  ' : 'BAD '} ${task.repo}/${task.id} (${task.split}): ${record.passed ? 'passed' : 'failed'}, ` +
      `typecheck ${String(record.typecheck)}, tamper ${String(record.tamper?.tampered ?? null)}: ${record.detail}\n`,
  );
}
process.exit(wrong === 0 ? 0 : 1);
