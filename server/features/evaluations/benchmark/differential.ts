/**
 * Running a test command in a repository tree and reading what it said (A5.43; docs/architecture/quality-program.md §
 * The benchmark): the hidden judge, the regression and differential suites and a test-writing task's mutant runs all
 * go through `runTreeCommand`. The counts come from a JUnit report the command writes to `{junit}` (vitest
 * `--reporter=junit --outputFile={junit}`, node `--test-reporter=junit --test-reporter-destination={junit}`, pytest
 * `--junitxml={junit}`), in a folder OUTSIDE the tree, so the agent cannot plant one. A command that exits 0 but
 * reports no test case is an error, never a pass: a judge that ran nothing proves nothing.
 *
 * The differential (PatchDiff: 29.6% of "plausible" patches diverge from the reference) runs the reference's full
 * touched-package tests on the agent's patch: a case that failed at the reference too is the environment's, not the
 * patch's; any other failure is a divergence, and one that passed at the parent is also a regression. A pure-function
 * probe (`probeAgrees`) compares what the agent's tree and the reference's print for the same generated inputs.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { RepoDifferential, TreeCommand } from './repo-tasks.ts';
import { benchEnv, run, runShell } from './isolation.ts';
import type { TreeSandbox } from './sandbox.ts';

/** How a tree command runs: behind a sandbox, with `{name}` placeholders filled (`{python}`: a bench venv's). */
export interface TreeCommandOptions {
  readonly signal?: AbortSignal;
  readonly env?: NodeJS.ProcessEnv;
  readonly sandbox?: TreeSandbox | null;
  readonly vars?: Readonly<Record<string, string>>;
  /** Judge by the exit status alone (a typecheck: it writes no JUnit report). */
  readonly exitOnly?: boolean;
}

/** `command` with `{junit}` and `vars` filled; a placeholder left unfilled is an error (the command would misfire). */
export function fillCommand(command: string, vars: Readonly<Record<string, string>>): string {
  let out = command;
  for (const [name, value] of Object.entries(vars)) out = out.replaceAll(`{${name}}`, value);
  const left = /\{(python|venv|junit)\}/.exec(out);
  if (left !== null) throw new Error(`the command needs {${left[1] ?? ''}}, which this run does not provide`);
  return out;
}

export interface JudgeRun {
  readonly status: 'passed' | 'failed' | 'error';
  readonly total: number;
  readonly failed: number;
  readonly skipped: number;
  /** The failing cases' ids (`<classname> › <name>`). */
  readonly failures: readonly string[];
  /** Every case's id (passed, failed or skipped). */
  readonly cases: readonly string[];
  /** One line. */
  readonly detail: string;
  readonly ms: number;
  /** The output's last lines (for a person reading why). */
  readonly tail: string;
}

export interface JunitCounts {
  readonly cases: readonly string[];
  readonly failures: readonly string[];
  readonly skipped: number;
}

const decode = (text: string): string =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

const attribute = (tag: string, name: string): string => {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match === null ? '' : decode(match[1] ?? '');
};

/** The cases of a JUnit report (several `<testsuites>` documents concatenated are read as one). */
export function parseJunit(xml: string): JunitCounts {
  const cases: string[] = [];
  const failures: string[] = [];
  let skipped = 0;
  const pattern = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const match of xml.matchAll(pattern)) {
    const tag = match[1] ?? '';
    const body = match[3] ?? '';
    const classname = attribute(tag, 'classname');
    const name = attribute(tag, 'name');
    const id = classname === '' ? name : `${classname} › ${name}`;
    cases.push(id);
    if (/<(failure|error)\b/.test(body)) failures.push(id);
    else if (/<skipped\b/.test(body)) skipped += 1;
  }
  return { cases, failures, skipped };
}

const tailOf = (text: string, lines = 40): string => text.split('\n').slice(-lines).join('\n').slice(-6000);

/** Runs `spec.command` at `dir` (`bash -c`) and reads its JUnit report. */
export async function runTreeCommand(
  dir: string,
  spec: TreeCommand,
  options: TreeCommandOptions = {},
): Promise<JudgeRun> {
  const reports = await mkdtemp(path.join(tmpdir(), 'bench-junit-'));
  const junit = path.join(reports, 'report.xml');
  const started = Date.now();
  try {
    const command = fillCommand(spec.command, { ...options.vars, junit });
    const prefix = options.sandbox?.prefix([reports]) ?? [];
    const out = await runShell(prefix, command, {
      cwd: dir,
      env: { ...benchEnv(), ...options.env, CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' },
      timeoutMs: spec.timeoutMs,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const ms = Date.now() - started;
    const tail = tailOf(`${out.stdout}\n${out.stderr}`);
    if (options.exitOnly === true)
      return {
        status: out.code === 0 ? 'passed' : 'failed',
        total: 0,
        failed: out.code === 0 ? 0 : 1,
        skipped: 0,
        failures: [],
        cases: [],
        detail: `exit ${String(out.code)}`,
        ms,
        tail,
      };
    const xml = await readFile(junit, 'utf8').catch(() => null);
    if (xml === null) {
      const why = out.code === 0 ? 'it wrote no JUnit report' : `exit ${String(out.code)} and no JUnit report`;
      return { status: 'error', total: 0, failed: 0, skipped: 0, failures: [], cases: [], detail: why, ms, tail };
    }
    const counts = parseJunit(xml);
    const total = counts.cases.length;
    const failed = counts.failures.length;
    const base = { total, failed, skipped: counts.skipped, failures: counts.failures, cases: counts.cases, ms, tail };
    if (total === 0) return { ...base, status: 'error', detail: 'the report holds no test case' };
    const ran = total - counts.skipped;
    const detail = `${String(ran - failed)} of ${String(ran)} cases passed${counts.skipped > 0 ? ` (${String(counts.skipped)} skipped)` : ''}`;
    // Exit status and the report must agree: a crash after a green report is not a pass.
    if (failed === 0 && out.code === 0 && ran > 0) return { ...base, status: 'passed', detail };
    return {
      ...base,
      status: 'failed',
      detail: out.code !== 0 && failed === 0 ? `${detail}, exit ${String(out.code)}` : detail,
    };
  } finally {
    await rm(reports, { recursive: true, force: true });
  }
}

export interface DifferentialResult {
  readonly status: 'agrees' | 'diverges' | 'error';
  /** Failures the reference did not have (the patch behaves differently from the reference). */
  readonly divergences: readonly string[];
  /** Of those, the cases that passed at the parent (the patch broke something that worked). */
  readonly regressions: readonly string[];
  /** The share of the suite's cases that passed (null when it did not run). */
  readonly passFraction: number | null;
  readonly detail: string;
}

/** The differential's reading of one run of the reference's touched-package suite. */
export function differentialOf(spec: RepoDifferential, result: JudgeRun): DifferentialResult {
  if (result.status === 'error')
    return { status: 'error', divergences: [], regressions: [], passFraction: null, detail: result.detail };
  const known = new Set(spec.referenceFailures);
  const atParent = new Set(spec.parentFailures);
  const divergences = result.failures.filter((id) => !known.has(id));
  const regressions = divergences.filter((id) => !atParent.has(id));
  const ran = result.total - result.skipped;
  return {
    status: divergences.length === 0 ? 'agrees' : 'diverges',
    divergences,
    regressions,
    passFraction: ran === 0 ? null : (ran - result.failed) / ran,
    detail: `${String(divergences.length)} divergences, ${String(regressions.length)} regressions (${result.detail})`,
  };
}

/**
 * The pure-function probe: `probe` prints JSON (outputs for generated inputs) in both trees; the trees agree when
 * the outputs are equal. Null when either side could not run.
 */
export async function probeAgrees(
  agentDir: string,
  referenceDir: string,
  probe: TreeCommand,
  signal?: AbortSignal,
): Promise<boolean | null> {
  const once = async (dir: string): Promise<string | null> => {
    const out = await run('bash', ['-c', probe.command], {
      cwd: dir,
      env: benchEnv(),
      timeoutMs: probe.timeoutMs,
      ...(signal === undefined ? {} : { signal }),
    });
    if (out.code !== 0) return null;
    try {
      return JSON.stringify(JSON.parse(out.stdout));
    } catch {
      return null;
    }
  };
  const [agent, reference] = await Promise.all([once(agentDir), once(referenceDir)]);
  return agent === null || reference === null ? null : agent === reference;
}
