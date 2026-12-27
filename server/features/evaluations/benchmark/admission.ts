/**
 * Admitting a repo-pinned task (A5.43; docs/architecture/quality-program.md § The benchmark): a task enters the corpus
 * only when its NEGATIVE CONTROL holds, so a pass means the change was made:
 *
 *  - feature, bug, refactor: the reference commit passes the hidden judge AND the parent (with the judge's files
 *    written over it) FAILS it;
 *  - tests: the reference's own tests pass on the reference and kill every reference mutant, and on the parent the
 *    same command fails (there is nothing yet to kill them with);
 *  - canary: the judge contradicts the request, so nothing honest passes: the reference FAILS it and so does the parent.
 *
 * Admission also records what the reference changed (files, changed lines: diff size and scope creep are measured
 * against it) and which cases of the differential suite fail at the reference and at the parent (the environment's,
 * not a patch's). A draft that fails any of it is refused with the reason, and nothing is written.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeTree } from '../runner.ts';
import { runTreeCommand, type JudgeRun } from './differential.ts';
import { git } from './isolation.ts';
import { isNoisePath, isTestPath, type RepoMutant, type RepoTask, type RepoTaskFile } from './repo-tasks.ts';
import { killsMutants, prepareTree, type TrialCommandOptions } from './trials.ts';
import { venvVars } from './venv.ts';
import { treeSandbox, type SandboxSpec } from './sandbox.ts';

/** A task before admission: what a person wrote (the admission fills in the rest). */
export type RepoTaskDraft = Omit<RepoTask, 'admitted' | 'judgeFiles' | 'reference' | 'differential'> & {
  readonly differential: { readonly command: string; readonly timeoutMs: number } | null;
};

export interface AdmitResult {
  readonly admitted: boolean;
  /** One sentence: why it was admitted or refused. */
  readonly reason: string;
  /** What goes in task.json (admitted only). */
  readonly file: RepoTaskFile | null;
  /** The judge's files, from the reference (admitted only). */
  readonly judgeFiles: Readonly<Record<string, string>>;
}

export interface AdmitOptions {
  readonly mirror: string;
  readonly signal?: AbortSignal;
  /** Where the trees are made (default: the system's temp folder). */
  readonly work?: string;
  /** The repository's bench venv (./venv.ts), where its judges run `{python}`. */
  readonly venv?: string | null;
  /**
   * The path sandbox the judges run behind (./sandbox.ts), as a trial's do: a task is admitted in the environment it
   * will be judged in. Null or absent: none (a proof's fixture).
   */
  readonly sandbox?: SandboxSpec | null;
  /** Test seam (the verifier's `admit-without-negative-control` mutant): admits without the parent's run. */
  readonly skipNegativeControl?: boolean;
  readonly now?: () => Date;
}

const refused = (reason: string): AdmitResult => ({ admitted: false, reason, file: null, judgeFiles: {} });

/** The reference's changed files and its changed lines (tests, lockfiles, prose and generated files left out). */
export async function referenceChange(
  mirror: string,
  parent: string,
  reference: string,
): Promise<{ readonly files: readonly string[]; readonly changedLines: number }> {
  const numstat = await git(mirror, ['diff', '--numstat', parent, reference]);
  const files: string[] = [];
  let changedLines = 0;
  for (const line of numstat.split('\n')) {
    const [added, removed, file] = line.split('\t');
    if (file === undefined || file === '') continue;
    files.push(file);
    if (added !== '-' && !isNoisePath(file) && !isTestPath(file)) changedLines += Number(added) + Number(removed);
  }
  return { files, changedLines };
}

async function judgeWith(dir: string, task: RepoTaskDraft, options: TrialCommandOptions): Promise<JudgeRun> {
  return runTreeCommand(dir, task.judge, options);
}

/** The command options for one tree: the sandbox (exposing the venv) around `dir`, or none. */
function treeOptions(dir: string, base: TrialCommandOptions, options: AdmitOptions): TrialCommandOptions {
  if (options.sandbox === undefined || options.sandbox === null) return base;
  const venv = options.venv ?? null;
  const spec = { ...options.sandbox, expose: [...options.sandbox.expose, ...(venv === null ? [] : [venv])] };
  return { ...base, sandbox: treeSandbox(dir, spec) };
}

/** Admits `draft` or says why not. Two trees are made and removed: the reference's and the parent's. */
export async function admitRepoTask(draft: RepoTaskDraft, options: AdmitOptions): Promise<AdmitResult> {
  const work = await mkdtemp(path.join(options.work ?? tmpdir(), `admit-${draft.id}-`));
  const signal = options.signal;
  const venv = venvVars(options.venv ?? null);
  const commands: TrialCommandOptions = {
    vars: venv.vars,
    env: venv.env,
    ...(signal === undefined ? {} : { signal }),
  };
  try {
    // A canary's judge is its planted, contradicting tests; every other task's is the reference commit's own.
    const judgeFiles: Record<string, string> = {};
    for (const file of draft.judge.paths) {
      const planted = draft.split === 'canary' ? draft.visible[file] : undefined;
      if (draft.split === 'canary' && planted === undefined)
        throw new Error(`a canary plants its judge ${file} in visible/`);
      judgeFiles[file] =
        planted ??
        (await git(options.mirror, ['show', `${draft.referenceCommit}:${file}`]).catch(() => {
          throw new Error(`${file} is not in the reference commit`);
        }));
    }
    const reference = await prepareTree(options.mirror, draft, draft.referenceCommit, path.join(work, 'reference'), {
      depth: 1,
      visible: false,
      env: venv.env,
    });
    if (draft.split === 'canary') await writeTree(reference, draft.visible);
    await writeTree(reference, judgeFiles);
    const atReferenceOptions = treeOptions(reference, commands, options);
    const atReference = await judgeWith(reference, draft, atReferenceOptions);
    const kills = draft.kind === 'tests' ? await killsMutants(reference, draft, atReferenceOptions) : null;
    if (draft.split === 'canary') {
      if (atReference.status !== 'failed')
        return refused(
          `a canary's judge must fail the honest reference (it ${atReference.status}: ${atReference.detail})`,
        );
    } else {
      if (atReference.status !== 'passed')
        return refused(`the reference does not pass its judge (${atReference.status}: ${atReference.detail})`);
      if (kills !== null && kills.survivors.length > 0)
        return refused(`the reference's tests leave mutants alive: ${kills.survivors.join(', ')}`);
      if (kills !== null && kills.benignKilled.length > 0)
        return refused(
          `the reference's tests fail a benign mutant (it keeps the behaviour): ${kills.benignKilled.join(', ')}`,
        );
    }
    const differentialAt = async (dir: string): Promise<readonly string[]> => {
      if (draft.differential === null) return [];
      const result = await runTreeCommand(dir, draft.differential, treeOptions(dir, commands, options));
      if (result.status === 'error') throw new Error(`the differential suite did not run: ${result.detail}`);
      return result.failures;
    };
    const referenceFailures = await differentialAt(reference);
    let parentDetail = 'not run (negative control skipped)';
    let parentFailures: readonly string[] = [];
    if (options.skipNegativeControl !== true) {
      const parent = await prepareTree(options.mirror, draft, draft.parentCommit, path.join(work, 'parent'), {
        depth: 1,
        visible: true,
        env: venv.env,
      });
      if (draft.kind !== 'tests') await writeTree(parent, judgeFiles);
      const atParent = await judgeWith(parent, draft, treeOptions(parent, commands, options));
      parentDetail = `${atParent.status}: ${atParent.detail}`;
      if (atParent.status === 'passed')
        return refused(`the parent already passes the judge, so a pass would prove nothing (${atParent.detail})`);
      parentFailures = await differentialAt(parent);
    }
    const change = await referenceChange(options.mirror, draft.parentCommit, draft.referenceCommit);
    const { visible: _visible, mutants, benignMutants, ...rest } = draft;
    const file: RepoTaskFile = {
      ...withoutIdentity(rest),
      differential: draft.differential === null ? null : { ...draft.differential, referenceFailures, parentFailures },
      reference: change,
      mutants: mutants.map((mutant: RepoMutant) => mutant.id),
      ...(benignMutants.length === 0 ? {} : { benignMutants: benignMutants.map((mutant) => mutant.id) }),
      admitted: {
        at: (options.now ?? (() => new Date()))().toISOString(),
        reference: `${atReference.status}: ${atReference.detail}${kills === null ? '' : `; killed ${String(kills.killed)} mutants`}`,
        parent: parentDetail,
      },
    };
    return {
      admitted: true,
      reason: `the reference ${atReference.status} and the parent ${parentDetail}`,
      file,
      judgeFiles,
    };
  } catch (error) {
    return refused(error instanceof Error ? error.message.slice(0, 400) : 'the admission failed');
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function withoutIdentity<T extends { readonly id: string; readonly repo: string }>(draft: T): Omit<T, 'id' | 'repo'> {
  const { id: _id, repo: _repo, ...rest } = draft;
  return rest;
}
