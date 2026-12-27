/**
 * What a background test run runs (issues 2026-12-11 run-tests-change-runs-everything-bare and 2026-12-14
 * targeted-tests-vitest-initsuite-crash). Before, a project that named no test command got
 * `node --test '**\/*.test.ts'` with the selected files appended: the glob still ran EVERY test file, under plain
 * node, so a vitest file crashed at describe() and one needing its package's tsx loader failed at its imports.
 *
 *  - The project's own command (its settings) when it names one. A targeted run puts the selected files in place of
 *    its file patterns (`'src/**\/*.test.ts'`): appended beside them, the pattern would run everything again.
 *  - Else the tree's own: a full run is the root package's `test` script, else the runner the root names (vitest,
 *    jest, …), else Node's own runner over `*.test.ts` (`DEFAULT_TEST_COMMAND`); a targeted run groups the files by their
 *    package and runs each group with what that package uses: its own `node … --test …` script (the package's
 *    loader, `--import tsx`, kept), else the runner it names (vitest from the folder of its config, so the config's
 *    projects and setup apply; jest, mocha, ava, `bun test`), else `node --test` for a file that imports `node:test`.
 *    A file no runner is known for is listed, never given a guessed command.
 *
 * Each step's line is run from the tree's root (`cd <dir> && …` when it runs in a package).
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import {
  ancestors,
  jsRunner,
  type JsRunner,
  NODE_TEST,
  packageDirOf,
  packageJson,
  packageManager,
  quote,
  quoteFiles,
  readText,
  type PackageManager,
} from './packages.ts';

/**
 * The last resort of a full run in a tree that says nothing of its tests (no test command, no test script, no runner
 * named): Node's own runner over `*.test.ts`, as TAP.
 */
export const DEFAULT_TEST_COMMAND = "node --test --test-reporter=tap '**/*.test.ts'";

export interface TestRunStep {
  /** The folder it runs in, root-relative (`.` for the root). */
  readonly dir: string;
  readonly command: string;
  /** The selected files it runs (root-relative); null: whatever the command selects itself. */
  readonly files: readonly string[] | null;
}

export interface TestRunPlan {
  readonly steps: readonly TestRunStep[];
  /** Selected test files no runner is known for, one line each. */
  readonly uncovered: readonly string[];
}

/** One shell word of a command line: its text as written and its value (quotes taken off). */
interface Word {
  readonly raw: string;
  readonly value: string;
}

/** The words of a simple command line; null for one with shell operators (it is never rewritten). */
export function shellWords(line: string): Word[] | null {
  const out: Word[] = [];
  let raw = '';
  let value = '';
  let quoteChar: string | null = null;
  const flush = (): void => {
    if (raw !== '') out.push({ raw, value });
    raw = '';
    value = '';
  };
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? '';
    if (quoteChar !== null) {
      raw += char;
      if (char === quoteChar) quoteChar = null;
      else if (char === '\\' && quoteChar === '"' && index + 1 < line.length) {
        index += 1;
        raw += line[index] ?? '';
        value += line[index] ?? '';
      } else value += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quoteChar = char;
      raw += char;
    } else if (/\s/.test(char)) flush();
    else if (/[;&|<>()`$]/.test(char)) return null;
    else {
      raw += char;
      value += char;
    }
  }
  if (quoteChar !== null) return null;
  flush();
  return out;
}

const GLOB = /[*?[{]/;

/**
 * `command` with `files` in place of its file patterns: every argument that is a glob (and not an option) is taken
 * out, then the files are added. A line with shell operators is never rewritten: the files are only appended.
 */
export function withFiles(command: string, files: readonly string[]): string {
  if (files.length === 0) return command;
  const words = shellWords(command);
  const kept = words === null ? command : words.filter((word) => word.value.startsWith('-') || !GLOB.test(word.value));
  const line = typeof kept === 'string' ? kept : kept.map((word) => word.raw).join(' ');
  return `${line} ${quoteFiles(files)}`;
}

/**
 * A `node … --test …` line (a package's own script, its loader flags included) with TAP output, the reporter the
 * results are read from, in place of any reporter it names.
 */
export function nodeTestLine(script: string): string | null {
  const words = shellWords(script.trim());
  if (words?.[0]?.value !== 'node' || !words.some((word) => word.value === '--test')) return null;
  const kept: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === undefined) continue;
    if (word.value === '--test-reporter' || word.value === '--test-reporter-destination') index += 1;
    else if (!word.value.startsWith('--test-reporter')) kept.push(word.raw);
    if (word.value === '--test') kept.push('--test-reporter=tap');
  }
  return kept.join(' ');
}

const CONFIG = /^(?:vitest|vite)\.(?:config|workspace)\.[cm]?[jt]s$/;

/** The folder of the vitest (or vite) config nearest `dir`, walking up to the root; else `dir`. */
async function vitestHome(root: string, dir: string): Promise<string> {
  for (const at of [dir, ...ancestors(`${dir}/x`).slice(1)]) {
    const entries = await readdir(path.join(root, at)).catch(() => [] as string[]);
    if (entries.some((name) => CONFIG.test(name))) return at;
  }
  return dir;
}

/** A package binary: through the package manager's runner (`npx` finds node_modules/.bin up the tree). */
function bin(pm: PackageManager, line: string): string {
  if (pm === 'yarn') return `yarn ${line}`;
  if (pm === 'bun') return `bunx ${line}`;
  return `npx --no-install ${line}`;
}

/** The line that runs `runner`'s tests (the files are added after it). */
function runnerLine(pm: PackageManager, runner: JsRunner): string {
  if (runner === 'vitest') return bin(pm, 'vitest run --reporter=tap-flat');
  if (runner === 'bun') return 'bun test';
  return bin(pm, runner);
}

const relativeTo = (dir: string, files: readonly string[]): string[] =>
  files.map((file) => (dir === '.' ? file : path.posix.relative(dir, file)));

/** The npm placeholder `npm init` writes: no test script at all. */
const NO_TEST_SCRIPT = 'no test specified';

/** What to run for `files` (null: the whole suite) in the tree at `root`, given the project's own command or null. */
export async function testRunPlan(
  root: string,
  projectCommand: string | null,
  files: readonly string[] | null,
): Promise<TestRunPlan> {
  if (projectCommand !== null) {
    return {
      steps: [{ dir: '.', command: files === null ? projectCommand : withFiles(projectCommand, files), files }],
      uncovered: [],
    };
  }
  const pm = await packageManager(root);
  if (files === null) {
    const script = (await packageJson(root, '.'))?.scripts?.['test'];
    const own = script !== undefined && script.trim() !== '' && !script.includes(NO_TEST_SCRIPT);
    // npm runs any package's script (pnpm's too) and ships with Node; bun and yarn trees use their own.
    const run = pm === 'bun' ? 'bun run test' : pm === 'yarn' ? 'yarn run test' : 'npm run test';
    if (own) return { steps: [{ dir: '.', command: run, files: null }], uncovered: [] };
    // No test script: the runner the root names (vitest in a vitest tree, never every file under plain node).
    const runner = await jsRunner(root, '.');
    return {
      steps: [{ dir: '.', command: runner === null ? DEFAULT_TEST_COMMAND : runnerLine(pm, runner), files: null }],
      uncovered: [],
    };
  }
  const groups = new Map<string, string[]>();
  for (const file of files) {
    const dir = await packageDirOf(root, file);
    groups.set(dir, [...(groups.get(dir) ?? []), file]);
  }
  /** cwd + the line before the files → the files. */
  const steps = new Map<string, { dir: string; line: string; files: string[] }>();
  const add = (dir: string, line: string, list: readonly string[]): void => {
    const key = `${dir}\0${line}`;
    const step = steps.get(key) ?? { dir, line, files: [] };
    step.files.push(...list);
    steps.set(key, step);
  };
  const uncovered: string[] = [];
  const nodeOwn: string[] = [];
  for (const [dir, list] of groups) {
    const script = (await packageJson(root, dir))?.scripts?.['test'];
    const own = script === undefined ? null : nodeTestLine(script);
    if (own !== null) {
      add(dir, own, list);
      continue;
    }
    const runner = await jsRunner(root, dir);
    if (runner !== null) add(runner === 'vitest' ? await vitestHome(root, dir) : dir, runnerLine(pm, runner), list);
    else {
      for (const file of list) {
        const text = (await readText(path.join(root, file))) ?? '';
        if (NODE_TEST.test(text) && !/\.[jt]sx$/.test(file)) nodeOwn.push(file);
        else uncovered.push(`${file}: no test runner is known for it (its package names none)`);
      }
    }
  }
  if (nodeOwn.length > 0) add('.', 'node --test --test-reporter=tap', nodeOwn);
  return {
    steps: [...steps.values()].map((step) => {
      const line = withFiles(step.line, relativeTo(step.dir, step.files));
      return {
        dir: step.dir,
        command: step.dir === '.' ? line : `cd ${quote(step.dir)} && ${line}`,
        files: step.files,
      };
    }),
    uncovered,
  };
}

/**
 * The one line that runs the whole suite of the tree at `root`: the project's own command, else the tree's own runner
 * (`testRunPlan`'s full run). For the callers that run a command themselves (the merge gate, the Code tab's Run tests).
 */
export async function wholeSuiteCommand(root: string, projectCommand: string | null): Promise<string> {
  if (projectCommand !== null) return projectCommand;
  const [step] = (await testRunPlan(root, null, null)).steps;
  return step?.command ?? DEFAULT_TEST_COMMAND;
}
