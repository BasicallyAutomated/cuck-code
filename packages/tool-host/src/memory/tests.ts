/**
 * A rule-based fake test runner: each rule is one test case whose outcome depends on the files as they are now
 * (a case exists while its test file contains its name; it passes while every `passWhen` file contains its text).
 * Deterministic, so a mock agent's fix really turns a failing test green.
 */
import { summarize } from '../reports/common.ts';
import type { TestCase, TestSuite } from '../protocol/tools.ts';
import type { HostFileSystem, HostTestAdapter, TestCollectResult } from '../host/types.ts';
import type { MemoryFs } from './fs.ts';

export interface FileCondition {
  readonly path: string;
  /** The file contains this text. */
  readonly includes: string;
}

export interface MemoryTestRule {
  /** The test file (also the suite). */
  readonly file: string;
  /** The suite path and the case name, joined with ` › `. */
  readonly fullName: string;
  /** Where the case is declared (1-based). */
  readonly line: number;
  readonly durationMs: number;
  /** The case exists only while this holds (default: its file contains the case's own name). */
  readonly presentWhen?: FileCondition;
  /** Every condition must hold for it to pass (none: it always passes). */
  readonly passWhen?: readonly FileCondition[];
  /** What a failure reports. */
  readonly failure?: {
    readonly message: string;
    readonly expected?: string;
    readonly actual?: string;
    /** The failing assertion's line (default `line + 1`). */
    readonly line?: number;
  };
}

export interface MemoryTestOptions {
  /** The command the fake shell recognizes as "run the tests" (and `test.run` uses by default). */
  readonly command: string;
  readonly rules: readonly MemoryTestRule[];
}

function holds(fs: MemoryFs, condition: FileCondition): boolean {
  return fs.text(condition.path)?.includes(condition.includes) ?? false;
}

/** The suites as the files are now; `filter` keeps the rules whose file or name contains it. */
export function evaluateRules(fs: MemoryFs, options: MemoryTestOptions, filter?: string): TestSuite[] {
  const suites = new Map<string, TestCase[]>();
  for (const rule of options.rules) {
    if (filter !== undefined && !rule.file.includes(filter) && !rule.fullName.includes(filter)) continue;
    const name = rule.fullName.split(' › ').at(-1) ?? rule.fullName;
    const present = rule.presentWhen ? holds(fs, rule.presentWhen) : (fs.text(rule.file)?.includes(name) ?? false);
    if (!present) continue;
    const passed = (rule.passWhen ?? []).every((condition) => holds(fs, condition));
    const failure = rule.failure ?? { message: 'assertion failed' };
    const testCase: TestCase = {
      name,
      fullName: rule.fullName,
      status: passed ? 'passed' : 'failed',
      durationMs: rule.durationMs,
      file: rule.file,
      ...(passed
        ? {}
        : {
            failure: {
              message: failure.message,
              ...(failure.expected === undefined ? {} : { expected: failure.expected }),
              ...(failure.actual === undefined ? {} : { actual: failure.actual }),
              location: { path: rule.file, line: failure.line ?? rule.line + 1 },
            },
          }),
    };
    const list = suites.get(rule.file) ?? [];
    list.push(testCase);
    suites.set(rule.file, list);
  }
  return [...suites].map(([file, cases]) => ({ name: file, file, cases }));
}

/** What the fake `pnpm test` prints (vitest-like, plain text). */
export function formatReport(suites: readonly TestSuite[]): string {
  const lines: string[] = [];
  for (const suite of suites) {
    const failed = suite.cases.some((testCase) => testCase.status === 'failed');
    lines.push(` ${failed ? '❯' : '✓'} ${suite.file ?? suite.name} (${String(suite.cases.length)} tests)`);
    for (const testCase of suite.cases) {
      if (testCase.status === 'failed') lines.push(`   × ${testCase.fullName} ${String(testCase.durationMs)}ms`);
    }
  }
  for (const testCase of suites.flatMap((suite) => suite.cases)) {
    if (testCase.status !== 'failed' || !testCase.failure) continue;
    lines.push('', ` FAIL  ${testCase.file ?? ''} > ${testCase.fullName.replace(/ › /g, ' > ')}`);
    lines.push(`AssertionError: ${testCase.failure.message}`);
    if (testCase.failure.location) {
      lines.push(` ❯ ${testCase.failure.location.path}:${String(testCase.failure.location.line)}`);
    }
  }
  const summary = summarize(
    suites,
    suites.flatMap((suite) => suite.cases).reduce((sum, c) => sum + c.durationMs, 0),
  );
  lines.push(
    '',
    ` Tests  ${summary.failed > 0 ? `${String(summary.failed)} failed | ` : ''}${String(summary.passed)} passed (${String(summary.total)})`,
    '',
  );
  return lines.join('\n');
}

export class MemoryTestAdapter implements HostTestAdapter {
  readonly defaultCommand: string;
  readonly #fs: MemoryFs;
  readonly #options: MemoryTestOptions;
  #last: readonly TestSuite[] | null = null;

  constructor(fs: MemoryFs, options: MemoryTestOptions) {
    this.#fs = fs;
    this.#options = options;
    this.defaultCommand = options.command;
  }

  /** Is this command line the test command (with an optional filter argument)? The filter, or null. */
  match(words: readonly string[]): { readonly filter: string | undefined } | null {
    const command = this.#options.command.split(' ');
    if (words.length < command.length || !command.every((word, index) => words[index] === word)) return null;
    const rest = words.slice(command.length).filter((word) => !word.startsWith('-'));
    return { filter: rest.length > 0 ? rest.join(' ') : undefined };
  }

  /** Runs the rules (the fake shell's test command): the report, and whether anything failed. */
  execute(filter: string | undefined): { readonly output: string; readonly exitCode: number } {
    const suites = evaluateRules(this.#fs, this.#options, filter);
    this.#last = suites;
    const failed = suites.some((suite) => suite.cases.some((testCase) => testCase.status === 'failed'));
    return { output: formatReport(suites), exitCode: failed || suites.length === 0 ? 1 : 0 };
  }

  /** The results of the run that just happened (the fake shell printed the same). */
  collect(_run: unknown, _fs: HostFileSystem): Promise<TestCollectResult> {
    const suites = this.#last ?? evaluateRules(this.#fs, this.#options);
    this.#last = null;
    return Promise.resolve({ format: 'native', suites });
  }
}
