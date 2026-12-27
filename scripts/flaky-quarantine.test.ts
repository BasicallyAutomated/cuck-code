import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileExistsUnder, globRegExp, QUARANTINE_FILE, validateQuarantine, type QuarantineEntry } from './lib/flaky.ts';
import {
  decide,
  formatVerdict,
  parsePlaywrightReport,
  parseVitestReport,
  type DecideInput,
} from './lib/flaky-report.ts';
import { REPO_ROOT } from './lib/paths.ts';

const ok: QuarantineEntry = {
  id: 'sandbox-reads',
  file: 'server/features/code/code.test.ts',
  test: '^the code module > runs the tests$',
  project: 'server',
  evidence: [{ date: '2026-11-13', failed: 'rq-a: 2 of 448 failed under load', passed: 'rq-b: 448 of 448 alone' }],
  cause: 'reads the sandbox before its event lands',
  owner: 'server/features/code',
  added: '2026-11-15',
  expires: '2026-11-29',
};
const always = (): boolean => true;
const errorsOf = (entries: unknown[]): string[] => validateQuarantine({ entries }, always).errors;
const without = (key: keyof QuarantineEntry): Record<string, unknown> =>
  Object.fromEntries(Object.entries(ok).filter(([name]) => name !== key));

describe('the quarantine file', () => {
  it('is valid: every entry has evidence, a cause, an owner, an expiry within 14 days, an existing file, no duplicates', () => {
    const doc: unknown = JSON.parse(readFileSync(path.join(REPO_ROOT, QUARANTINE_FILE), 'utf8'));
    expect(validateQuarantine(doc, (file) => fileExistsUnder(REPO_ROOT, file)).errors).toEqual([]);
  });
});

describe('validateQuarantine refuses', () => {
  it('accepts a complete entry', () => {
    expect(errorsOf([ok])).toEqual([]);
  });
  it.each([
    ['evidence', 'no evidence'],
    ['cause', 'no cause'],
    ['expires', 'no expires'],
    ['owner', 'no owner'],
    ['added', 'no added'],
    ['test', 'no test'],
    ['file', 'no file'],
  ] as const)('an entry without %s', (key, message) => {
    expect(errorsOf([without(key)]).join('\n')).toContain(message);
  });
  it('empty evidence, or evidence without a passing run', () => {
    expect(errorsOf([{ ...ok, evidence: [] }]).join('\n')).toContain('no evidence');
    expect(errorsOf([{ ...ok, evidence: [{ date: '2026-11-13', failed: 'rq-a', passed: '' }] }]).join('\n')).toContain(
      'no "passed"',
    );
  });
  it('a blank cause', () => {
    expect(errorsOf([{ ...ok, cause: '   ' }]).join('\n')).toContain('no cause');
  });
  it('an expiry more than 14 days out, before it was added, or not a date', () => {
    expect(errorsOf([{ ...ok, expires: '2026-11-30' }]).join('\n')).toContain('more than 14 days after it was added');
    expect(errorsOf([{ ...ok, expires: '2026-11-14' }]).join('\n')).toContain('expires before it was added');
    expect(errorsOf([{ ...ok, expires: '2026-02-30' }]).join('\n')).toContain('expires must be YYYY-MM-DD');
  });
  it('a renewal without evidence from that day on, and accepts one with it', () => {
    const renewed = { ...ok, renewed: '2026-11-28', expires: '2026-12-12' };
    expect(errorsOf([renewed]).join('\n')).toContain('renewed without new evidence');
    const fresh = { ...renewed, evidence: [...ok.evidence, { date: '2026-11-28', failed: 'rq-c', passed: 'rq-d' }] };
    expect(errorsOf([fresh])).toEqual([]);
  });
  it('duplicates: the same id, or the same file, test and project', () => {
    expect(errorsOf([ok, { ...ok, test: '^other$' }]).join('\n')).toContain('duplicate id');
    expect(errorsOf([ok, { ...ok, id: 'again' }]).join('\n')).toContain('same file, test and project');
  });
  it('an entry that would excuse any failure: a catch-all test, a glob or a file-level entry without a signature', () => {
    expect(errorsOf([{ ...ok, test: '.*' }]).join('\n')).toContain('matches every test name');
    expect(errorsOf([{ ...ok, file: 'server/**' }]).join('\n')).toContain('a glob file needs a failure signature');
    expect(errorsOf([{ ...ok, test: '^$' }]).join('\n')).toContain('file-level entry');
    expect(errorsOf([{ ...ok, file: 'server/**', test: '^$', failure: '^Failed to import' }])).toEqual([]);
  });
  it('a bad regular expression, an unknown key, a file that does not exist', () => {
    expect(errorsOf([{ ...ok, test: '(' }]).join('\n')).toContain('test is not a regular expression');
    expect(errorsOf([{ ...ok, expiry: '2026-11-29' }]).join('\n')).toContain('unknown key "expiry"');
    expect(validateQuarantine({ entries: [ok] }, () => false).errors.join('\n')).toContain('does not exist');
  });
});

describe('globRegExp', () => {
  it('reads **, * and ? as path globs', () => {
    expect(globRegExp('**').test('tests/browser/a.test.ts')).toBe(true);
    expect(globRegExp('tests/**/*.test.ts').test('tests/a.test.ts')).toBe(true);
    expect(globRegExp('tests/**/*.test.ts').test('tests/x/y/a.test.ts')).toBe(true);
    expect(globRegExp('tests/*.ts').test('tests/x/a.ts')).toBe(false);
    expect(globRegExp('a?.ts').test('ab.ts')).toBe(true);
  });
});

const CWD = '/repo';
const vitestReport = (
  files: { file: string; status: string; message?: string; tests: [string[], string, string][] }[],
): unknown => ({
  numFailedTests: files.flatMap((file) => file.tests).filter(([, , status]) => status === 'failed').length,
  testResults: files.map((file) => ({
    name: `${CWD}/${file.file}`,
    status: file.status,
    message: file.message ?? '',
    assertionResults: file.tests.map(([ancestors, title, status]) => ({
      ancestorTitles: ancestors,
      title,
      status,
      failureMessages: status === 'failed' ? ['AssertionError: expected +0 to be 4'] : [],
    })),
  })),
});
const base = (over: Partial<DecideInput>): DecideInput => ({
  runner: 'vitest',
  entries: [ok],
  exit: 1,
  report: { records: [], problems: [] },
  projects: ['server'],
  output: '',
  today: '2026-11-20',
  ...over,
});
const sandbox = (status: string): unknown =>
  vitestReport([
    {
      file: 'server/features/code/code.test.ts',
      status: status === 'failed' ? 'failed' : 'passed',
      tests: [
        [['the code module'], 'runs the tests', status],
        [['the code module'], 'reads a file', 'passed'],
      ],
    },
  ]);

describe('decide', () => {
  it('a quarantined failure is reported on its own and does not fail the shard', () => {
    const verdict = decide(base({ report: parseVitestReport(sandbox('failed'), CWD) }));
    expect(verdict).toMatchObject({ status: 'pass-quarantined', exit: 0, failures: [], reasons: [] });
    expect(verdict.quarantined.map((hit) => hit.record.name)).toEqual(['the code module > runs the tests']);
    expect(verdict.results).toEqual([{ id: 'sandbox-reads', result: 'fail' }]);
    const log = formatVerdict('server', verdict);
    expect(log).toContain('== QUARANTINED FAIL (reported, does not fail the shard) ==');
    expect(log).toContain('FLAKY-VERDICT pass-quarantined server');
  });
  it('any other failure fails the shard, the quarantined one still listed apart', () => {
    const report = vitestReport([
      {
        file: 'server/features/code/code.test.ts',
        status: 'failed',
        tests: [[['the code module'], 'runs the tests', 'failed']],
      },
      { file: 'server/core/x.test.ts', status: 'failed', tests: [[['x'], 'breaks', 'failed']] },
    ]);
    const verdict = decide(base({ report: parseVitestReport(report, CWD) }));
    expect(verdict.status).toBe('fail');
    expect(verdict.exit).toBe(1);
    expect(verdict.quarantined).toHaveLength(1);
    expect(verdict.failures.map((record) => record.file)).toEqual(['server/core/x.test.ts']);
  });
  it('an expired entry excuses nothing and fails a shard that ran its test, even when the test passed', () => {
    const failed = decide(base({ report: parseVitestReport(sandbox('failed'), CWD), today: '2026-11-30' }));
    expect(failed.status).toBe('fail');
    expect(failed.quarantined).toEqual([]);
    const passed = decide(base({ exit: 0, report: parseVitestReport(sandbox('passed'), CWD), today: '2026-11-30' }));
    expect(passed).toMatchObject({ status: 'fail', exit: 1 });
    expect(passed.reasons.join('\n')).toContain('sandbox-reads expired on 2026-11-29');
    expect(formatVerdict('server', passed)).toContain('FLAKY-EXPIRED sandbox-reads server expired 2026-11-29');
  });
  it('an expired entry a shard did not reach is not that shard’s failure', () => {
    const report = vitestReport([{ file: 'src/a.test.ts', status: 'passed', tests: [[['a'], 'b', 'passed']] }]);
    expect(decide(base({ exit: 0, report: parseVitestReport(report, CWD), today: '2026-11-30' })).status).toBe('pass');
  });
  it('a passing run records a pass for the entries it reached (the 5-in-a-row count)', () => {
    const verdict = decide(base({ exit: 0, report: parseVitestReport(sandbox('passed'), CWD) }));
    expect(verdict).toMatchObject({ status: 'pass', exit: 0, results: [{ id: 'sandbox-reads', result: 'pass' }] });
  });
  it('fails what no test owns: no report, a signal, unhandled errors, an exit with no failed test, a miscount', () => {
    expect(decide(base({ report: { missing: 'not written' } })).status).toBe('fail');
    expect(decide(base({ exit: 137, report: parseVitestReport(sandbox('failed'), CWD) })).exit).toBe(137);
    const unhandled = decide(
      base({
        report: parseVitestReport(sandbox('failed'), CWD),
        output: 'Vitest caught 1 unhandled error during the test run.',
      }),
    );
    expect(unhandled.status).toBe('fail');
    expect(decide(base({ report: parseVitestReport(sandbox('passed'), CWD) })).reasons.join('\n')).toContain(
      'no test failed',
    );
    const miscount = { ...(sandbox('failed') as Record<string, unknown>), numFailedTests: 5 };
    expect(decide(base({ report: parseVitestReport(miscount, CWD) })).status).toBe('fail');
  });
  it('matches the project: an entry for the server project does not excuse the same name elsewhere', () => {
    expect(decide(base({ projects: ['unit'], report: parseVitestReport(sandbox('failed'), CWD) })).status).toBe('fail');
    expect(
      decide(
        base({
          entries: [{ ...ok, project: 'browser' }],
          projects: ['browser (chromium)'],
          report: parseVitestReport(sandbox('failed'), CWD),
        }),
      ).status,
    ).toBe('pass-quarantined');
  });
  it('a file-level entry excuses only a file that did not load with its signature', () => {
    const entry: QuarantineEntry = {
      ...ok,
      id: 'imports',
      file: '**',
      test: '^$',
      project: 'browser (chromium)',
      failure: '^Failed to import test file ',
    };
    const loadFailure = vitestReport([
      {
        file: 'tests/browser/a.test.ts',
        status: 'failed',
        message: 'Failed to import test file /repo/tests/browser/a.test.ts',
        tests: [],
      },
    ]);
    const input = { entries: [entry], projects: ['browser (chromium)'] };
    expect(decide(base({ ...input, report: parseVitestReport(loadFailure, CWD) })).status).toBe('pass-quarantined');
    const otherError = vitestReport([
      { file: 'tests/browser/a.test.ts', status: 'failed', message: 'SyntaxError: Unexpected token', tests: [] },
    ]);
    expect(decide(base({ ...input, report: parseVitestReport(otherError, CWD) })).status).toBe('fail');
    const testFailure = vitestReport([
      { file: 'tests/browser/a.test.ts', status: 'failed', tests: [[['a'], 'b', 'failed']] },
    ]);
    expect(decide(base({ ...input, report: parseVitestReport(testFailure, CWD) })).status).toBe('fail');
  });
  it('a file-level load-failure entry needs the cause the console prints: a load failure, never any import error', () => {
    // The signature the retired browser-test-file-import entry shipped with (removed 2026-11-19 after 17 passes).
    const entry: QuarantineEntry = {
      ...ok,
      id: 'browser-test-file-import',
      file: '**',
      test: '^$',
      project: 'browser (chromium)',
      failure:
        '^Failed to import test file [^\\n]*\\nCaused by: TypeError: Failed to fetch dynamically imported module',
    };
    const files = ['tests/browser/a.test.ts', 'tests/browser/b.test.ts'];
    const report = parseVitestReport(
      vitestReport(
        files.map((file) => ({
          file,
          status: 'failed',
          message: `Failed to import test file ${CWD}/${file}`,
          tests: [],
        })),
      ),
      CWD,
    );
    const block = (file: string, cause: string | undefined): string =>
      [
        `\u001b[31mError: Failed to import test file ${CWD}/${file}\u001b[39m`,
        ' ❯ collectTests node_modules/.vite/deps/plugins.js:5828:3',
        '',
        ...(cause === undefined ? [] : [`\u001b[31mCaused by: ${cause}\u001b[39m`]),
        '⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯',
      ].join('\n');
    const load = 'TypeError: Failed to fetch dynamically imported module: http://localhost:5173/x.test.ts?import';
    const real = "SyntaxError: The requested module '/src/x.ts' does not provide an export named 'y'";
    const run = (output: string): ReturnType<typeof decide> =>
      decide(base({ entries: [entry], projects: ['browser (chromium)'], report, output }));
    const both = run(`${block(files[0] ?? '', load)}\n${block(files[1] ?? '', load)}`);
    expect(both.status).toBe('pass-quarantined');
    expect(both.quarantined.map((hit) => hit.record.message.split('\n')[1])).toEqual([
      `Caused by: ${load}`,
      `Caused by: ${load}`,
    ]);
    // A real import error, a cause the output does not show (not borrowed from the next file), or no output: fails.
    const mixed = run(`${block(files[0] ?? '', real)}\n${block(files[1] ?? '', load)}`);
    expect(mixed.status).toBe('fail');
    expect(mixed.failures.map((record) => record.file)).toEqual([files[0]]);
    expect(
      run(`${block(files[0] ?? '', undefined)}\n${block(files[1] ?? '', load)}`).failures.map((r) => r.file),
    ).toEqual([files[0]]);
    expect(run('').status).toBe('fail');
  });
});

describe('parsePlaywrightReport', () => {
  const report = (status: string, errors: unknown[] = []): unknown => ({
    config: { rootDir: `${CWD}/tests/e2e` },
    errors,
    stats: { unexpected: status === 'unexpected' ? 1 : 0 },
    suites: [
      {
        title: 'shell/agents.spec.ts',
        file: 'shell/agents.spec.ts',
        specs: [],
        suites: [
          {
            title: 'views',
            file: 'shell/agents.spec.ts',
            specs: [],
            suites: [
              {
                title: 'light scheme',
                file: 'shell/agents.spec.ts',
                specs: [
                  {
                    title: 'runs: populated',
                    file: 'shell/agents.spec.ts',
                    tests: [
                      { projectName: 'text-200-compact', status, results: [{ error: { message: 'Timeout: 5000ms' } }] },
                      { projectName: 'chromium', status: 'expected', results: [{}] },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  const entry: QuarantineEntry = {
    ...ok,
    id: 'agents',
    file: 'tests/e2e/shell/agents.spec.ts',
    test: '^views › light scheme › runs: populated$',
    project: 'text-200-compact',
  };
  const input = (raw: unknown): DecideInput =>
    base({ runner: 'playwright', entries: [entry], projects: [], report: parsePlaywrightReport(raw, CWD) });

  it('names tests by file, describe titles joined by › and project', () => {
    const { records } = parsePlaywrightReport(report('unexpected'), CWD);
    expect(records).toEqual([
      {
        file: 'tests/e2e/shell/agents.spec.ts',
        name: 'views › light scheme › runs: populated',
        project: 'text-200-compact',
        status: 'failed',
        message: 'Timeout: 5000ms',
      },
      {
        file: 'tests/e2e/shell/agents.spec.ts',
        name: 'views › light scheme › runs: populated',
        project: 'chromium',
        status: 'passed',
        message: '',
      },
    ]);
  });
  it('excuses the quarantined project only; a flaky (retried) pass is a pass; global errors fail', () => {
    expect(decide(input(report('unexpected'))).status).toBe('pass-quarantined');
    expect(decide(base({ ...input(report('unexpected')), entries: [{ ...entry, project: 'chromium' }] })).status).toBe(
      'fail',
    );
    expect(decide({ ...input(report('flaky')), exit: 0 }).status).toBe('pass');
    expect(decide(input(report('unexpected', [{ message: 'Error: webServer exited' }]))).status).toBe('fail');
  });
});
