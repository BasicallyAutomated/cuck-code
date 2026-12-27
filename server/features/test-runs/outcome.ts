/**
 * A background run's outcome (issue 2026-12-14 targeted-tests-vitest-initsuite-crash): the steps of one run
 * (./commands.ts) as one output, and a runner that never got to run a test told apart from tests that failed. A run
 * where no test passed and the output shows the files could not even be loaded (a module that is not installed, a
 * runner's API called outside its runner, a command that does not exist) is an ERROR, "the test runner could not
 * start", with no counts: those files' "failures" are not about the code.
 */
import { access } from 'node:fs/promises';
import path from 'node:path';
import type { TestRunOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import { ancestors, packageJson } from './packages.ts';

export const EMPTY_SUMMARY = { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 } as const;

/** A run that never produced results. */
export const errorOutput = (message: string): TestRunOutput => ({
  status: 'error',
  summary: EMPTY_SUMMARY,
  suites: [],
  format: 'none',
  exitCode: null,
  output: message,
});

/** The outputs of a run's steps as one: counts added, the worst status, every output in order. */
export function mergeOutputs(outputs: readonly TestRunOutput[]): TestRunOutput {
  const [first] = outputs;
  if (first === undefined) return errorOutput('Nothing was run.');
  if (outputs.length === 1) return first;
  const rank = ['passed', 'failed', 'timed_out', 'cancelled', 'error'] as const;
  const worst = outputs.reduce((at, output) => (rank.indexOf(output.status) > rank.indexOf(at.status) ? output : at));
  const sum = (key: keyof typeof EMPTY_SUMMARY): number =>
    outputs.reduce((total, output) => total + output.summary[key], 0);
  return {
    status: worst.status,
    summary: {
      total: sum('total'),
      passed: sum('passed'),
      failed: sum('failed'),
      skipped: sum('skipped'),
      durationMs: sum('durationMs'),
    },
    suites: outputs.flatMap((output) => output.suites),
    format: outputs.every((output) => output.format === first.format) ? first.format : 'none',
    exitCode: outputs.find((output) => output.exitCode !== 0)?.exitCode ?? first.exitCode,
    output: outputs.map((output) => output.output).join('\n'),
  };
}

/** Lines that say a test file could not be loaded or the runner itself could not run. */
const START_FAILURE = [
  // vitest's describe()/it() called with no vitest runner around them (plain node ran a vitest file).
  /TypeError: Cannot read properties of undefined \(reading 'config'\)/,
  /ERR_MODULE_NOT_FOUND/,
  /Cannot find (?:module|package) ['"][^'"]+['"]/,
  /ERR_UNKNOWN_FILE_EXTENSION/,
  /ERR_REQUIRE_ESM/,
  /could not determine executable to run/,
  /: (?:command )?not found$/m,
  /Startup Error/,
  /No test files found/,
];

/** The line of `text` that shows the runner could not start, or null. */
export function startFailureLine(text: string): string | null {
  for (const pattern of START_FAILURE) {
    const match = pattern.exec(text);
    if (match === null) continue;
    const start = text.lastIndexOf('\n', match.index) + 1;
    const end = text.indexOf('\n', match.index);
    return text
      .slice(start, end < 0 ? undefined : end)
      .replace(/^[#\s]+/, '')
      .trim();
  }
  return null;
}

/**
 * The output as the job reports it: one where no test passed and the runner could not start (`startFailureLine`), or
 * where a TAP-speaking runner reported no test at all yet exited non-zero, becomes an error saying so.
 */
export function classifyOutput(output: TestRunOutput): TestRunOutput {
  if (output.status !== 'failed' && output.status !== 'error') return output;
  if (output.summary.passed > 0) return output;
  const line = startFailureLine(output.output);
  const silent = output.format === 'tap' && output.summary.total === 0 && output.exitCode !== 0;
  if (line === null && !silent) return output;
  return {
    ...output,
    status: 'error',
    summary: EMPTY_SUMMARY,
    output: `The test runner could not start, so no test ran: ${line ?? 'it reported no test'}\n\n${output.output}`,
  };
}

const present = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/**
 * Why `source` may not run JavaScript tests in `dir` (root-relative): its package declares dependencies, and neither it
 * nor any folder up to the root has a `node_modules`. Null when it has one, or needs none. Said with a runner that
 * could not start, never instead of running (a tree's tests may need none of its dependencies).
 */
export async function missingInstall(source: string, dir: string): Promise<string | null> {
  const folders = dir === '.' ? ['.'] : ancestors(`${dir}/x`);
  let declares = false;
  for (const at of folders) {
    if (await present(path.join(source, at, 'node_modules'))) return null;
    const pkg = await packageJson(source, at);
    if (pkg !== null && Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0) declares = true;
  }
  if (!declares) return null;
  return (
    `The project's dependencies are not installed where its tests run ` +
    `(no node_modules in ${path.join(source, dir)} or above it). Install them there with its package manager, ` +
    `then run the tests again.`
  );
}
