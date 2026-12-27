/**
 * The implicit definition of done (round two, rank 1, switch `defaultDone`; docs/architecture/quality-gate.md): a
 * project that never accepted a definition of done is still checked, by the per-change rule the owner's own projects
 * already follow:
 *
 *  - TYPECHECK each workspace a changed TypeScript or JavaScript file is in: the nearest folder (walking up to the
 *    tree's root) whose package.json has a `typecheck` script runs it with the tree's package manager; with no such
 *    script anywhere up the tree, the nearest tsconfig.json is checked with `tsc --noEmit -p`. A Python change is
 *    typechecked with mypy only when the project configures mypy.
 *  - TESTS of the changed files, chosen like `run_tests` chooses (../test-runs/selection.ts: the test files that reach a
 *    changed file through relative imports, and the changed test files themselves), run with the project's own test
 *    command, else the runner its package.json names (vitest, jest, mocha, ava, `bun test`), else `node --test` for
 *    a test file that imports `node:test`. A test no runner is known for is listed, never given a guessed command;
 *    browser tests (Playwright, an `e2e/` folder) are left to the late gate. Python: the changed test files and the
 *    `test_<module>.py` files of the changed modules, with pytest, through the project's own interpreter (its
 *    `.venv`, `uv run`, `poetry run`) before the machine's `python3`.
 *  - A `tsc` fallback runs only where the project has TypeScript (a dependency, or installed): otherwise the file is
 *    listed as not typechecked.
 *
 * Every check is required. The definition is built per task (it depends on what changed), never stored, and is
 * version 0. It claims nothing beyond what it ran: `notCovered` lists what no check reaches, and the session's verifier
 * puts that and the definition's own limits in the known unknowns (../sessions/session-verifier.ts).
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { DoneCheck, DoneDefinition } from '../../../packages/agent-runtime/src/contract/done.ts';
import {
  ancestors,
  exists,
  jsRunner,
  NODE_TEST,
  packageDirOf,
  packageJson,
  packageManager,
  quote,
  quoteFiles as files,
  readText,
  type PackageManager,
} from '../test-runs/packages.ts';
import { affectedTests, importGraph } from '../test-runs/selection.ts';

/** The version an implicit definition carries (a stored one starts at 1). */
export const DEFAULT_DEFINITION_VERSION = 0;

export interface DefaultDoneInput {
  readonly projectId: string;
  /** The task's tree on this machine (a lane's worktree, or the project's folder). */
  readonly worktree: string;
  /** The project's data folder (never read as code). */
  readonly dataFolder: string;
  readonly changedPaths: readonly string[];
  /** The project's own test command (its settings), or null. */
  readonly testCommand: string | null;
  readonly now: number;
}

export interface DefaultDone {
  readonly definition: DoneDefinition;
  /** What no check reaches, one line each, for the known unknowns. */
  readonly notCovered: readonly string[];
}

const JS_SOURCE = /\.[cm]?[jt]sx?$/;
const PY_TEST = /(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$/;
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  '.tox',
]);
const MAX_WALK = 20_000;

/** `<pm> run <script>` in `dir` (root-relative), from the tree's root. */
function runScript(pm: PackageManager, dir: string, script: string): string {
  if (dir === '.') return `${pm} run ${script}`;
  if (pm === 'pnpm') return `pnpm --dir ${quote(dir)} run ${script}`;
  if (pm === 'yarn') return `yarn --cwd ${quote(dir)} run ${script}`;
  if (pm === 'bun') return `bun --cwd ${quote(dir)} run ${script}`;
  return `npm --prefix ${quote(dir)} run ${script}`;
}

/** A binary of `dir`'s packages, run in `dir`. */
function execIn(pm: PackageManager, dir: string, command: string): string {
  if (pm === 'pnpm') return dir === '.' ? `pnpm exec ${command}` : `pnpm --dir ${quote(dir)} exec ${command}`;
  if (pm === 'yarn') return dir === '.' ? `yarn ${command}` : `yarn --cwd ${quote(dir)} ${command}`;
  const run = pm === 'bun' ? `bunx ${command}` : `npx --no-install ${command}`;
  return dir === '.' ? run : `cd ${quote(dir)} && ${run}`;
}

/** A solution-style tsconfig (only `references`, no files of its own) checks nothing with `-p`. */
const solutionOnly = (text: string): boolean => /"references"\s*:/.test(text) && /"files"\s*:\s*\[\s*\]/.test(text);

/** The typecheck commands for the changed JS/TS files, one per workspace, and the files none reaches. */
async function typechecks(
  root: string,
  pm: PackageManager,
  changed: readonly string[],
): Promise<{ checks: DoneCheck[]; uncovered: string[] }> {
  const byDir = new Map<string, string>();
  const uncovered: string[] = [];
  const scriptAt = new Map<string, boolean>();
  for (const file of changed.filter((candidate) => JS_SOURCE.test(candidate))) {
    const dirs = ancestors(file);
    let found: { dir: string; command: string } | null = null;
    for (const dir of dirs) {
      let has = scriptAt.get(dir);
      if (has === undefined) {
        has = typeof (await packageJson(root, dir))?.scripts?.['typecheck'] === 'string';
        scriptAt.set(dir, has);
      }
      if (has) {
        found = { dir, command: runScript(pm, dir, 'typecheck') };
        break;
      }
    }
    if (found === null) {
      for (const dir of dirs) {
        const text = await readText(path.join(root, dir, 'tsconfig.json'));
        if (text === null || solutionOnly(text)) continue;
        if (!(await hasTypescript(root, dir))) break;
        found = { dir, command: execIn(pm, '.', `tsc --noEmit -p ${quote(dir)}`) };
        break;
      }
    }
    if (found === null)
      uncovered.push(
        `${file}: no typecheck reaches it (no typecheck script, and no tsconfig.json with TypeScript installed)`,
      );
    else byDir.set(found.dir, found.command);
  }
  const checks: DoneCheck[] = [...byDir].map(([dir, command]) => ({
    kind: 'command',
    id: `typecheck ${dir}`,
    label: `typecheck ${dir}`,
    command,
    expectExit: 0,
  }));
  return { checks, uncovered };
}

/** A browser test (Playwright) or one under an `e2e/` folder: the late gate's, never the implicit definition's. */
const E2E_PATH = /(?:^|\/)(?:e2e|playwright)\//;
const PLAYWRIGHT = /from\s+['"]@playwright\/test['"]|require\(\s*['"]@playwright\/test['"]\s*\)/;

/** Whether the project can run `tsc` (TypeScript is a dependency of the root or `dir`, or installed at the root). */
async function hasTypescript(root: string, dir: string): Promise<boolean> {
  for (const at of [dir, '.']) {
    const pkg = await packageJson(root, at);
    if (pkg !== null && 'typescript' in { ...pkg.dependencies, ...pkg.devDependencies }) return true;
  }
  return exists(path.join(root, 'node_modules', 'typescript', 'package.json'));
}

async function jsTests(
  input: DefaultDoneInput,
  pm: PackageManager,
): Promise<{ checks: DoneCheck[]; selected: number; uncovered: string[] }> {
  const sources = input.changedPaths.filter((file) => JS_SOURCE.test(file));
  if (sources.length === 0) return { checks: [], selected: 0, uncovered: [] };
  // Only sources go in, so the selection is never "everything" (a lockfile or a README selects nothing here).
  const affected = affectedTests(await importGraph(input.worktree, input.dataFolder), sources) ?? [];
  const uncovered: string[] = [];
  const selected: string[] = [];
  for (const file of affected) {
    const text = (await readText(path.join(input.worktree, file))) ?? '';
    if (E2E_PATH.test(file) || PLAYWRIGHT.test(text))
      uncovered.push(`${file}: a browser test (left to the late gate, never run here)`);
    else selected.push(file);
  }
  if (selected.length === 0) return { checks: [], selected: 0, uncovered };
  // The project's own command, unless it is plainly Python's (a mixed tree): then the package's runner.
  if (input.testCommand !== null && !/\bpytest\b/.test(input.testCommand)) {
    return {
      checks: [{ kind: 'tests', id: 'tests', command: `${input.testCommand} ${files(selected)}`, filter: null }],
      selected: selected.length,
      uncovered,
    };
  }
  const groups = new Map<string, string[]>();
  for (const file of selected) {
    const dir = await packageDirOf(input.worktree, file);
    groups.set(dir, [...(groups.get(dir) ?? []), file]);
  }
  const checks: DoneCheck[] = [];
  let run = 0;
  for (const [dir, list] of groups) {
    const runner = await jsRunner(input.worktree, dir);
    const relative = list.map((file) => (dir === '.' ? file : path.posix.relative(dir, file)));
    let command: string | null = null;
    if (runner === 'vitest') command = execIn(pm, dir, `vitest run ${files(relative)}`);
    else if (runner === 'jest') command = execIn(pm, dir, `jest ${files(relative)}`);
    else if (runner === 'mocha') command = execIn(pm, dir, `mocha ${files(relative)}`);
    else if (runner === 'ava') command = execIn(pm, dir, `ava ${files(relative)}`);
    else if (runner === 'bun') command = `bun --cwd ${quote(dir)} test ${files(relative)}`;
    else {
      // No runner named: Node's own, for the files that import it (and that Node can load as they are).
      const own: string[] = [];
      for (const file of list) {
        const text = (await readText(path.join(input.worktree, file))) ?? '';
        if (NODE_TEST.test(text) && !/\.[jt]sx$/.test(file)) own.push(file);
        else uncovered.push(`${file}: no test runner is known for it (the package names none)`);
      }
      if (own.length > 0) command = `node --test --test-reporter=tap ${files(own)}`;
      run += own.length;
    }
    if (command === null) continue;
    if (runner !== null) run += list.length;
    checks.push({ kind: 'tests', id: dir === '.' ? 'tests' : `tests ${dir}`, command, filter: null });
  }
  return { checks, selected: run, uncovered };
}

/** A plain test script (`test.mjs`, `tests.js`, `cart.test.mjs`): a program that exits non-zero when it fails. */
const SCRIPT_TEST = /(?:^|\/)(?:tests?|[^/]+\.(?:test|spec))\.[cm]?js$/;
/** A test written for a runner (it would not run as a plain program): left to the runners above. */
const RUNNER_TEST = /from\s+['"](?:node:test|vitest|@jest\/globals|mocha|ava)['"]|\b(?:describe|it|test)\s*\(\s*['"`]/;

/**
 * The plain test scripts the task wrote (2026-11-26, a local model's `test.mjs` ran `wordfreq.mjs` through
 * child_process and passed, and the turn still said "no passing test covers it": the import graph never sees a
 * program run as a process). One that names a changed source (by import or by its file name) runs as `node <file>`
 * in its own folder.
 */
async function scriptTests(input: DefaultDoneInput): Promise<{ checks: DoneCheck[]; selected: number }> {
  const sources = input.changedPaths.filter((file) => JS_SOURCE.test(file) && !SCRIPT_TEST.test(file));
  const checks: DoneCheck[] = [];
  for (const file of input.changedPaths.filter((changed) => SCRIPT_TEST.test(changed))) {
    const text = await readText(path.join(input.worktree, file));
    if (text === null || RUNNER_TEST.test(text) || E2E_PATH.test(file)) continue;
    if (!sources.some((source) => text.includes(path.posix.basename(source)))) continue;
    const dir = path.posix.dirname(file);
    checks.push({
      kind: 'tests',
      id: `script ${file}`,
      command: `cd ${quote(dir)} && node ${quote(path.posix.basename(file))}`,
      filter: null,
    });
  }
  return { checks, selected: checks.length };
}

/** Every file under the root (skipping build, dependency and virtual-env folders), at most `MAX_WALK`. */
async function walk(root: string, dataFolder: string): Promise<string[]> {
  const out: string[] = [];
  const queue = [''];
  while (queue.length > 0 && out.length < MAX_WALK) {
    const dir = queue.shift() ?? '';
    const entries = await readdir(path.join(root, dir), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name) || entry.name === dataFolder) continue;
      const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) queue.push(rel);
      else if (entry.isFile()) out.push(rel);
    }
  }
  return out;
}

/** The project's Python: its virtual env, `uv run` or `poetry run` where it uses them, else the machine's python3. */
async function pythonOf(root: string): Promise<string> {
  for (const venv of ['.venv', 'venv']) {
    if (await exists(path.join(root, venv, 'bin', 'python'))) return `${venv}/bin/python`;
    if (await exists(path.join(root, venv, 'Scripts', 'python.exe'))) return `${venv}/Scripts/python.exe`;
  }
  if (await exists(path.join(root, 'uv.lock'))) return 'uv run python';
  if (await exists(path.join(root, 'poetry.lock'))) return 'poetry run python';
  return 'python3';
}

const pytestCommand = (own: string | null, python: string): string =>
  own !== null && /\bpytest\b/.test(own) ? own : `${python} -m pytest -q`;

async function pythonChecks(
  input: DefaultDoneInput,
): Promise<{ checks: DoneCheck[]; selected: number; typechecked: boolean }> {
  const changed = input.changedPaths.filter((file) => file.endsWith('.py'));
  if (changed.length === 0) return { checks: [], selected: 0, typechecked: false };
  const root = input.worktree;
  const checks: DoneCheck[] = [];
  const pyproject = (await readText(path.join(root, 'pyproject.toml'))) ?? '';
  const setupCfg = (await readText(path.join(root, 'setup.cfg'))) ?? '';
  const mypy =
    (await exists(path.join(root, 'mypy.ini'))) || pyproject.includes('[tool.mypy]') || setupCfg.includes('[mypy]');
  const python = await pythonOf(root);
  if (mypy) {
    checks.push({
      kind: 'command',
      id: 'typecheck python',
      label: 'typecheck python',
      command: `${python} -m mypy ${files(changed)}`,
      expectExit: 0,
    });
  }
  const tree = await walk(root, input.dataFolder);
  const stems = new Set(changed.filter((file) => !PY_TEST.test(file)).map((file) => path.posix.basename(file, '.py')));
  const tests = new Set(changed.filter((file) => PY_TEST.test(file)));
  for (const file of tree) {
    const name = path.posix.basename(file);
    const match = /^test_(.+)\.py$/.exec(name) ?? /^(.+)_test\.py$/.exec(name);
    if (match?.[1] !== undefined && stems.has(match[1])) tests.add(file);
  }
  const selected = [...tests].filter((file) => tree.includes(file)).sort();
  if (selected.length > 0) {
    const command = pytestCommand(input.testCommand, python);
    checks.push({ kind: 'tests', id: 'tests python', command: `${command} ${files(selected)}`, filter: null });
  }
  return { checks, selected: selected.length, typechecked: mypy };
}

/** The implicit definition for one task's change. */
export async function defaultDefinition(input: DefaultDoneInput): Promise<DefaultDone> {
  const pm = await packageManager(input.worktree);
  const code = input.changedPaths.filter((file) => JS_SOURCE.test(file) || file.endsWith('.py'));
  const types = await typechecks(input.worktree, pm, input.changedPaths);
  const js = await jsTests(input, pm);
  const scripts = await scriptTests(input);
  const py = await pythonChecks(input);
  const checks = [...types.checks, ...js.checks, ...scripts.checks, ...py.checks];
  const notCovered = [...types.uncovered, ...js.uncovered];
  if (code.length > 0 && js.selected + scripts.selected + py.selected === 0)
    notCovered.push(
      'no test reaches the changed files (the selection follows relative imports, test_<module>.py and test scripts that name a changed file)',
    );
  if (code.some((file) => file.endsWith('.py')) && !py.typechecked)
    notCovered.push('the changed Python files are not typechecked (the project configures no mypy)');
  return {
    definition: {
      projectId: input.projectId,
      version: DEFAULT_DEFINITION_VERSION,
      checks,
      required: checks.map((check) => check.id),
      mutation: { enabled: false, maxMutants: 0, timeoutMs: 0 },
      source: 'prover',
      updatedAt: input.now,
    },
    notCovered,
  };
}
