/**
 * Where a repro runs on this app (round two, lane TESTS; A5.45): the real `ReproFirstPorts` over the session's project
 * (its folder is the session's worktree) and its background test jobs (A2.22, ../test-runs).
 *
 *  - The PRE-FIX tree is a commit: of the tree as it was at the bug turn's first edit (`treeNow`, a checkpoint commit
 *    with its own index: the folder is untouched), or the last commit (`head`).
 *  - The negative control (`runTests` with a base): the pre-fix commit is checked out in a snapshot worktree of its
 *    own (`overlaySnapshot`, off the project folder), the repro files AND the other test files changed since then
 *    (the helpers a repro imports) are written into it with their CURRENT content, and each repro file runs there as
 *    a test job of its own (the job service snapshots that tree, so the repro is part of what ran). The snapshot is
 *    removed afterwards. A run that cannot be made (no fleet, a sandbox that cannot reach the snapshot) comes back as
 *    a crash, which the policy refuses as "proves nothing": never as a failing, accepted repro.
 *  - One file per job, and only that file: the project's command with its own test globs taken out
 *    (`perFileCommand`: a glob would otherwise run the whole suite beside it), or, when the project names none, the
 *    file's own package runner (../test-runs/commands.ts, never every file under plain node), and a file that
 *    failed while LOADING is marked so (`loadFailedIn`: an import or export that does not resolve).
 *  - The fix (`runTests` without a base): each file on the tree as it is now.
 *  - The tests near the change (`runRegression`): one targeted job on the tree now selects them (the import graph of
 *    what changed since the pre-fix commit, ../test-runs/selection.ts). When it fails, each selected file runs alone
 *    on the tree now AND on the pre-fix tree, so a test that was already red before the fix is not held against it.
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isTestFile, RUNNER_GLOB_FILES, type TestRunResult } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import type { OpenProject } from '../code/workspace.ts';
import { commandLine, worktreeWorkspace } from '../done-definitions/runner.ts';
import type { CuckGitService } from '../git/service.ts';
import { gitRunnerOf, projectTestJobs } from '../lanes/tool-ports.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import type { StartTestsRequest, TestJobView } from '../test-runs/service.ts';
import { sessionProject, treeNow } from '../tests-first/ports.ts';
import type { ReproFirstPorts } from './service.ts';

/** `a/./b` as `a/b`; null for an absolute path, a drive, or one that climbs out with `..`. */
function rootRelative(file: string): string | null {
  const unified = file.replaceAll('\\', '/').trim();
  if (unified === '' || unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) return null;
  const parts = unified.split('/').filter((part) => part !== '' && part !== '.');
  return parts.length === 0 || parts.includes('..') ? null : parts.join('/');
}

/** One file of a snapshot: its root-relative path and the content to put there. */
export interface OverlayFile {
  readonly path: string;
  readonly content: string;
}

/**
 * A detached checkout of `base` with `files` written over it: the pre-fix tree plus the repro. `drop` removes it.
 * A path that is not root-relative, or leaves the tree, is refused (nothing is written outside the snapshot).
 */
export async function overlaySnapshot(
  git: Pick<CuckGitService, 'snapshot' | 'dropSnapshot'>,
  base: string,
  files: readonly OverlayFile[],
): Promise<{ readonly dir: string; drop(): Promise<void> }> {
  const relative = files.map((file) => {
    const normalized = rootRelative(file.path);
    if (normalized === null) throw new Error(`${file.path} is not a root-relative path`);
    return { path: normalized, content: file.content };
  });
  const dir = await git.snapshot(base);
  try {
    for (const file of relative) {
      const full = path.join(dir, ...file.path.split('/'));
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, file.content, 'utf8');
    }
  } catch (error) {
    await git.dropSnapshot(dir).catch(() => undefined);
    throw error;
  }
  return { dir, drop: () => git.dropSnapshot(dir) };
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** A command-line word that is a test glob the runner expands (`'**\/*.test.ts'`, `tests/*.py`), not an option. */
const GLOB_WORD = /^(?:'[^']*[*?][^']*'|"[^"]*[*?][^"]*"|[^\s'"-][^\s'"]*[*?][^\s'"]*)$/;

/**
 * The command that runs `file` and only it: the project's test command with its own test globs taken out, then the
 * file. A command that names no glob (`pnpm vitest run`) keeps its words.
 */
export function perFileCommand(command: string, file: string): string {
  const words = command.trim().split(/\s+/);
  const kept = words.filter((word, at) => at === 0 || !GLOB_WORD.test(word));
  return commandLine(kept.join(' '), [file], 0);
}

/** A job's command for `file` alone: `perFileCommand`, or, with no project command, the file's own package runner. */
const perFileJob = (command: string | null, file: string): Pick<StartTestsRequest, 'command' | 'files'> =>
  command === null ? { command: null, files: [file] } : { command: perFileCommand(command, file) };

const KNOWN_LOAD_ERROR =
  /ERR_MODULE_NOT_FOUND|Cannot find (?:module|package)|does not provide an export named|ERR_UNKNOWN_FILE_EXTENSION|SyntaxError:|ModuleNotFoundError|ImportError while importing|ERROR collecting|Failed to load url|Failed to resolve import/;
/** A failed assertion, as Node prints it (the error's name, or its code). */
const ASSERTION_FAILED = /AssertionError|ERR_ASSERTION/;

/**
 * Whether the run's output says the file failed while LOADING, before any test of it ran: a well-known load error (a
 * module or export that does not resolve, a syntax error, pytest's collection error, vitest's "Failed to load"), or
 * Node's file-level failure (`not ok N - <the file>`) that no failed assertion explains.
 *
 * A file-level failure is also how `node --test` reports a file that LOADED and then threw from its own top level: a
 * repro written as a plain script (`assert.ok(…)` outside any `test()`) that fails its assertion. Its output carries
 * the AssertionError (`ERR_ASSERTION`): that is a failing repro, not one that does not load (2026-12-04: four repros
 * refused as "does not LOAD" that ran to their failed assertion).
 */
export function loadFailedIn(output: string | null, file: string): boolean {
  if (output === null || output === '') return false;
  if (KNOWN_LOAD_ERROR.test(output)) return true;
  const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^not ok \\d+ - (?:\\./)?${escaped}\\s*$`, 'm').test(output) && !ASSERTION_FAILED.test(output);
}

/** A job's view as one file's result (no summary, an error or a cancel: it did not run). */
export function resultOf(
  filePath: string,
  view: Pick<TestJobView, 'status' | 'summary'> & { readonly output?: string | null },
): TestRunResult {
  const summary = view.summary;
  return {
    path: filePath,
    total: summary?.total ?? 0,
    passed: summary?.passed ?? 0,
    failed: summary?.failed ?? 0,
    crashed: view.status === 'error' || view.status === 'cancelled' || summary === null,
    loadFailed: (summary?.failed ?? 0) > 0 && loadFailedIn(view.output ?? null, filePath),
  };
}

/** At most this many selected regression files are run one by one (before and after) when the selection fails. */
const MAX_REGRESSION_FILES = 12;

/** The label the tests near a change are reported under. */
export const NEAR_THE_CHANGE = '(the tests near the change)';

export function sessionReproFirstPorts(services: AppServices, principal: Principal): ReproFirstPorts {
  const open = (sessionId: string): Promise<OpenProject> => sessionProject(services, principal, sessionId);
  const readNow = async (project: OpenProject, paths: readonly string[]): Promise<OverlayFile[]> => {
    const tree = worktreeWorkspace(project.dir);
    const signal = new AbortController().signal;
    const read = await Promise.all(
      paths.map(async (file) => {
        const content = await tree.read(file, signal).catch(() => null);
        return content === null ? null : { path: file, content };
      }),
    );
    return read.filter((file) => file !== null);
  };
  return {
    async treeNow(sessionId) {
      return treeNow(services, await open(sessionId), 'repro first: the pre-fix tree');
    },
    async head(sessionId) {
      const project = await open(sessionId);
      return (await laneWorkspacesOf(services).git(project, null)).resolve('HEAD');
    },
    async hasRunner(sessionId) {
      const project = await open(sessionId);
      if (project.settings.testCommand !== null) return true;
      const tree = worktreeWorkspace(project.dir);
      const signal = new AbortController().signal;
      const exists = async (file: string): Promise<boolean> =>
        (await tree.read(file, signal).catch(() => null)) !== null;
      for (const file of RUNNER_GLOB_FILES) if (await exists(file)) return true;
      const manifest = await tree.read('package.json', signal).catch(() => null);
      if (manifest !== null && /"(?:test|vitest|jest|mocha)"\s*:/.test(manifest)) return true;
      // No config, no test script: it still has one when test files are already in the tree.
      const listed = await (
        await gitRunnerOf(services, project)
      )
        .run(project.dir, ['ls-files', '--cached', '--others', '--exclude-standard'])
        .catch(() => null);
      return listed?.code !== 0 ? true : listed.stdout.split('\n').some((file) => isTestFile(file));
    },
    async runTests(sessionId, paths, base) {
      const project = await open(sessionId);
      const tests = await projectTestJobs(services, project);
      // None named: the tree's own runner, planned by each job (../test-runs/commands.ts).
      const command = project.settings.testCommand;
      const runIn = async (
        worktree: string,
        files: readonly string[],
        label: string,
      ): Promise<readonly TestRunResult[]> =>
        Promise.all(
          files.map(async (file) => {
            const job = await tests.start({
              projectId: project.id,
              sessionId,
              laneId: null,
              worktree,
              branch: 'HEAD',
              base: 'HEAD',
              ...perFileJob(command, file),
              targeted: false,
              label: `${label}: ${file}`,
            });
            return resultOf(file, await tests.settled(job.id));
          }),
        );
      if (base === null) return runIn(project.dir, paths, 'repro first: the fix');
      const git = await laneWorkspacesOf(services).git(project, null);
      // The repro's own helpers go with it: every test file changed since the pre-fix tree, as it is now.
      const now = await treeNow(services, project, 'repro first: the repro as it is').catch(() => null);
      const helpers =
        now === null
          ? []
          : (await git.changedFiles(base, now).catch((): readonly string[] => [])).filter(
              (file) => isTestFile(file) && !paths.includes(file),
            );
      const snapshot = await overlaySnapshot(git, base, await readNow(project, [...paths, ...helpers]));
      try {
        return await runIn(snapshot.dir, paths, 'repro first: the pre-fix tree');
      } finally {
        await snapshot.drop().catch((error: unknown) => {
          services.log.warn({ err: error, sessionId }, 'repro first: a pre-fix snapshot was not removed');
        });
      }
    },
    async runRegression(sessionId, base) {
      const project = await open(sessionId);
      const tests = await projectTestJobs(services, project);
      // None named: the tree's own runner, planned by each job (../test-runs/commands.ts).
      const command = project.settings.testCommand;
      const job = await tests.start({
        projectId: project.id,
        sessionId,
        laneId: null,
        worktree: project.dir,
        branch: 'HEAD',
        base: base ?? 'HEAD',
        command,
        targeted: true,
        label: 'repro first: the tests near the change',
      });
      const view = await tests.settled(job.id);
      if (view.files !== null && view.files.length === 0) return { after: [] };
      if (view.status === 'passed') return { after: [] };
      const selected = view.files?.slice(0, MAX_REGRESSION_FILES) ?? null;
      if (selected === null || base === null) return { after: [resultOf(NEAR_THE_CHANGE, view)] };
      // Which of them the FIX broke: each alone, now and on the pre-fix tree (a test red before is not the fix's).
      const one = async (worktree: string, file: string, label: string): Promise<TestRunResult> => {
        const single = await tests.start({
          projectId: project.id,
          sessionId,
          laneId: null,
          worktree,
          branch: 'HEAD',
          base: 'HEAD',
          ...perFileJob(command, file),
          targeted: false,
          label: `${label}: ${file}`,
        });
        return resultOf(file, await tests.settled(single.id));
      };
      const after = await Promise.all(selected.map((file) => one(project.dir, file, 'repro first: near the fix')));
      const git = await laneWorkspacesOf(services).git(project, null);
      const snapshot = await overlaySnapshot(git, base, []);
      try {
        const before = await Promise.all(
          selected.map((file) => one(snapshot.dir, file, 'repro first: near the pre-fix tree')),
        );
        return { after, before };
      } finally {
        await snapshot.drop().catch((error: unknown) => {
          services.log.warn({ err: error, sessionId }, 'repro first: a pre-fix snapshot was not removed');
        });
      }
    },
    async hashes(sessionId, paths) {
      const project = await open(sessionId);
      const read = await readNow(project, paths);
      return Object.fromEntries(read.map((file) => [file.path, sha256(file.content)]));
    },
    now: () => services.now().getTime(),
  };
}
