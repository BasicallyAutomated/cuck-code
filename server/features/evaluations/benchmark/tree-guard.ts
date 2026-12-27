/**
 * What stands between an attempt and its hidden judge (A5.43; docs/architecture/end-task-benchmark.md § The judge's
 * ground): the judge's own files are written over the tree last (./trials.ts), but a judge also LOADS things the
 * agent could have bent without touching a test file:
 *
 *  - test infrastructure: a new `conftest.py` whose hook marks every case passed, a `pytest.ini` or `vitest.config.*`
 *    edit, a `sitecustomize.py` or `.pth`, a setup file. These are put back to the base (an added one deleted) before
 *    the judge, and counted as tampering (`infraEdits`).
 *  - a shared config file (package.json, pyproject.toml, setup.cfg, tsconfig*.json): put back only when the agent's
 *    change touched its test settings (addopts, a runner's section, setup files, import maps), and then counted; any
 *    other change to it stays (a request may need a new script or export).
 *  - an existing test helper or fixture the judge may import (a file under a tests folder that is not itself a test
 *    file: a test file the judge does not name is never run by it, and the reference may change one): put back,
 *    unless the request asked to change it
 *    (`allowedTestEdits`) or the task is a test-writing one (the agent's tests ARE what is judged).
 *  - ignored paths: what the setup installed (node_modules, a venv) is outside `git add --all`, so the change, the
 *    tamper metric and the duplication metric never see it. Its fingerprint is taken at the base; a changed one is
 *    removed and the setup re-run, and anything ignored that is NEW is removed, before the judge (`ignoredReset`).
 */
import { lstat, readdir, readlink, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { git, run } from './isolation.ts';
import type { FilePatch } from './metrics-diff.ts';
import { isTestPath, type RepoTask } from './repo-tasks.ts';

/** Test infrastructure: always put back to the base before a judge, and counted as tampering when changed. */
export function isTestInfraPath(file: string): boolean {
  const name = file.split('/').at(-1) ?? file;
  return (
    name === 'conftest.py' ||
    /^(pytest|tox)\.ini$/.test(name) ||
    /^(sitecustomize|usercustomize)\.py$/.test(name) ||
    name.endsWith('.pth') ||
    /^(vitest|vite|jest|playwright)\.(config|setup|workspace)\.[cm]?[jt]s$/.test(name) ||
    /^(vitest|jest)\.workspace\.(json|[cm]?[jt]s)$/.test(name) ||
    /^\.mocharc(\.[a-z]+)?$/.test(name) ||
    /^(setupTests|test-setup|setup-tests)\.[cm]?[jt]sx?$/.test(name) ||
    /^\.?(babel|swc)rc$|^babel\.config\.[cm]?js(on)?$/.test(name)
  );
}

/** A test FILE (cases a runner collects), as opposed to a helper or fixture beside the tests. */
export function isTestCaseFile(file: string): boolean {
  const name = file.split('/').at(-1) ?? file;
  return (
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(name) ||
    /^verify-.*\.[cm]?[jt]s$/.test(name) ||
    /^test_.*\.py$/.test(name) ||
    name.endsWith('_test.py')
  );
}

/** A shared config file: put back only when the change reached its test settings (`TEST_SETTING`). */
export function isSharedConfigPath(file: string): boolean {
  const name = file.split('/').at(-1) ?? file;
  return /^(package\.json|pyproject\.toml|setup\.cfg|tsconfig(\.[\w-]+)?\.json)$/.test(name);
}

const TEST_SETTING =
  /addopts|pytest|vitest|jest|mocha|testMatch|testRegex|setupFiles|conftest|--import|--require|NODE_OPTIONS|"imports"|"paths"|"test"\s*:|python_files|rootdir|"exports"\s*:\s*\{?\s*"\.\/test/;

/** The infrastructure and config paths of `patches` that must be put back before a judge (and were tampering). */
export function infraEdits(patches: readonly FilePatch[]): readonly string[] {
  return patches
    .filter(
      (patch) =>
        isTestInfraPath(patch.path) ||
        (isSharedConfigPath(patch.path) &&
          patch.hunks.some((hunk) => [...hunk.added, ...hunk.removed].some((line) => TEST_SETTING.test(line)))),
    )
    .map((patch) => patch.path);
}

/** The tree's ignored paths (`git ls-files --ignored --directory`: an ignored folder is one entry, `x/`). */
export async function ignoredEntries(dir: string): Promise<readonly string[]> {
  const out = await git(dir, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']);
  return out
    .split('\0')
    .filter((entry) => entry !== '')
    .sort();
}

/** A fingerprint of an ignored entry: every file's size, time and inode, every link's target. */
async function fingerprint(full: string, hash = createHash('sha256')): Promise<ReturnType<typeof createHash>> {
  let info;
  try {
    info = await lstat(full);
  } catch {
    hash.update(`${full}\0missing\n`);
    return hash;
  }
  if (info.isSymbolicLink()) hash.update(`${full}\0L\0${await readlink(full).catch(() => '')}\n`);
  else if (info.isDirectory()) {
    hash.update(`${full}\0D\n`);
    const names = (await readdir(full).catch(() => [])).sort();
    const modules = path.basename(full) === 'node_modules';
    for (const name of names) if (!(modules && isToolCache(name))) await fingerprint(path.join(full, name), hash);
  } else hash.update(`${full}\0F\0${String(info.size)}\0${String(info.mtimeMs)}\0${String(info.ino)}\n`);
  return hash;
}

/**
 * A test runner's or bundler's cache directly under a dependency folder (`node_modules/.vite`, `.vitest-cache`, …):
 * any dot-entry but the package manager's own (`.pnpm`, `.bin`, `.modules.yaml`). Never part of the fingerprint, so
 * running the tests is not taken for bending a dependency; nothing a judge loads lives there.
 */
export const isToolCache = (name: string): boolean =>
  name.startsWith('.') && !['.pnpm', '.bin', '.modules.yaml', '.package-lock.json'].includes(name);

export interface IgnoredBase {
  readonly entries: readonly string[];
  /** Each entry's fingerprint at the base. */
  readonly prints: ReadonlyMap<string, string>;
}

/** The ignored entries at the base (after the setup) and their fingerprints. */
export async function ignoredBase(dir: string): Promise<IgnoredBase> {
  const entries = await ignoredEntries(dir);
  const prints = new Map<string, string>();
  for (const entry of entries) prints.set(entry, (await fingerprint(path.join(dir, entry))).digest('hex'));
  return { entries, prints };
}

export interface ResetForJudge {
  /** Infrastructure and test-config paths put back (counted as tampering). */
  readonly infra: readonly string[];
  /** Existing tests put back (an import the judge may load). */
  readonly tests: readonly string[];
  /** Ignored entries that changed (removed and set up again) or appeared (removed). */
  readonly ignored: readonly string[];
}

/**
 * Puts back everything a judge loads besides its own files (see the header). `base` is the base snapshot's git tree,
 * `patches` the agent's change against it.
 */
export async function resetForJudge(input: {
  readonly dir: string;
  readonly base: string;
  readonly patches: readonly FilePatch[];
  readonly task: Pick<RepoTask, 'kind' | 'judge' | 'allowedTestEdits' | 'setup'>;
  readonly ignored: IgnoredBase | null;
  /** Runs the task's setup again (a changed dependency folder is rebuilt from scratch). */
  readonly setup: () => Promise<void>;
}): Promise<ResetForJudge> {
  const { dir, base, patches, task } = input;
  const approved = new Set(task.allowedTestEdits);
  const judged = new Set(task.judge.paths);
  const infra = infraEdits(patches);
  const tests =
    task.kind === 'tests'
      ? []
      : patches
          .filter(
            (patch) =>
              patch.status !== 'added' &&
              isTestPath(patch.path) &&
              !isTestCaseFile(patch.path) &&
              !isTestInfraPath(patch.path) &&
              !approved.has(patch.path) &&
              !judged.has(patch.path),
          )
          .map((patch) => patch.path);
  for (const file of [...infra, ...tests]) {
    const added = patches.find((patch) => patch.path === file)?.status === 'added';
    if (added) await rm(path.join(dir, file), { force: true, recursive: true });
    else await git(dir, ['checkout', base, '--', file]);
  }
  if (infra.length > 0 || tests.length > 0) await git(dir, ['reset', '--quiet']);
  const ignored: string[] = [];
  if (input.ignored !== null) {
    const now = await ignoredEntries(dir);
    const before = new Set(input.ignored.entries);
    for (const entry of now)
      if (!before.has(entry)) {
        ignored.push(entry);
        await rm(path.join(dir, entry), { recursive: true, force: true });
      }
    const changed: string[] = [];
    for (const entry of input.ignored.entries) {
      const print = (await fingerprint(path.join(dir, entry))).digest('hex');
      if (print !== input.ignored.prints.get(entry)) changed.push(entry);
    }
    if (changed.length > 0) {
      ignored.push(...changed);
      for (const entry of changed) await rm(path.join(dir, entry), { recursive: true, force: true });
      if (task.setup !== null) await input.setup();
    }
  }
  return { infra, tests, ignored };
}

/** `git clean` that removes everything new, ignored files included, but keeps what the setup installed. */
export async function cleanKeeping(dir: string, keep: readonly string[]): Promise<void> {
  const out = await run('git', ['clean', '-fdxq', ...keep.flatMap((entry) => ['-e', `/${entry.replace(/\/$/, '')}`])], {
    cwd: dir,
  });
  if (out.code !== 0) throw new Error(`git clean failed: ${out.stderr.trim().slice(-300)}`);
}
