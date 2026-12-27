/**
 * Reads a test runner's own JSON report into one record per test, and decides a shard's result against the flaky-test
 * quarantine (scripts/lib/flaky.ts has the rules). Two report shapes, both written by the runner's stock `json`
 * reporter when `TEST_JSON_REPORT` names a file (vitest.config.ts, playwright.config.ts):
 *   Vitest      `testResults[]` per file, `assertionResults[]` per test; a file that failed with no failed test (it
 *               did not import, or a hook failed) becomes a record with the empty name and the file's message.
 *   Playwright  `suites[]` (file, then describes) of `specs[]` of `tests[]` per project; `unexpected` is a failure,
 *               `expected` and `flaky` (passed on a retry) are passes, `skipped` is not a run.
 */
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { globRegExp, isExpired, isGlob, type QuarantineEntry } from './flaky.ts';

export type Runner = 'vitest' | 'playwright';

export interface TestRecord {
  /** Repo-relative, forward slashes. */
  readonly file: string;
  readonly name: string;
  /** Playwright's project; undefined for Vitest, whose report does not say (the shard declares its projects). */
  readonly project: string | undefined;
  readonly status: 'passed' | 'failed';
  readonly message: string;
}

export interface ParsedReport {
  readonly records: TestRecord[];
  /** Problems the report itself states that no test owns (global errors, counts that disagree). */
  readonly problems: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const rel = (cwd: string, file: string): string =>
  path.relative(cwd, path.resolve(cwd, file)).split(path.sep).join('/');

export function parseVitestReport(report: unknown, cwd: string): ParsedReport {
  if (!isRecord(report) || !Array.isArray(report['testResults'])) throw new Error('not a Vitest JSON report');
  const records: TestRecord[] = [];
  let failedTests = 0;
  for (const result of list(report['testResults'])) {
    if (!isRecord(result)) continue;
    const file = rel(cwd, text(result['name']));
    let fileFailed = false;
    for (const test of list(result['assertionResults'])) {
      if (!isRecord(test)) continue;
      const status = test['status'];
      if (status !== 'passed' && status !== 'failed') continue;
      const name = [...list(test['ancestorTitles']).map(text), text(test['title'])].join(' > ');
      const message = list(test['failureMessages']).map(text).join('\n');
      if (status === 'failed') {
        failedTests++;
        fileFailed = true;
      }
      records.push({ file, name, project: undefined, status, message });
    }
    // The file itself: failed when the report says so but no test of it failed (an import or a hook failed).
    const fileLevelFailure = result['status'] === 'failed' && !fileFailed;
    records.push({
      file,
      name: '',
      project: undefined,
      status: fileLevelFailure ? 'failed' : 'passed',
      message: text(result['message']),
    });
  }
  const problems: string[] = [];
  if (typeof report['numFailedTests'] === 'number' && report['numFailedTests'] !== failedTests) {
    problems.push(
      `the report counts ${String(report['numFailedTests'])} failed tests but lists ${String(failedTests)}`,
    );
  }
  return { records, problems };
}

export function parsePlaywrightReport(report: unknown, cwd: string): ParsedReport {
  if (!isRecord(report) || !Array.isArray(report['suites'])) throw new Error('not a Playwright JSON report');
  const config = isRecord(report['config']) ? report['config'] : {};
  const rootDir = text(config['rootDir']) || cwd;
  const records: TestRecord[] = [];
  const walk = (suite: Record<string, unknown>, titles: string[]): void => {
    for (const spec of list(suite['specs'])) {
      if (!isRecord(spec)) continue;
      const file = rel(cwd, path.resolve(rootDir, text(spec['file']) || text(suite['file'])));
      const name = [...titles, text(spec['title'])].join(' › ');
      for (const test of list(spec['tests'])) {
        if (!isRecord(test) || test['status'] === 'skipped') continue;
        const messages = list(test['results'])
          .filter(isRecord)
          .map((result) => (isRecord(result['error']) ? text(result['error']['message']) : ''))
          .filter((message) => message !== '');
        records.push({
          file,
          name,
          project: text(test['projectName']),
          status: test['status'] === 'unexpected' ? 'failed' : 'passed',
          message: messages.join('\n'),
        });
      }
    }
    for (const child of list(suite['suites'])) if (isRecord(child)) walk(child, [...titles, text(child['title'])]);
  };
  // The top-level suites are the files (their title is the path); describe titles start below them.
  for (const top of list(report['suites'])) if (isRecord(top)) walk(top, []);
  const problems: string[] = [];
  const errors = list(report['errors']);
  if (errors.length > 0) {
    const first = isRecord(errors[0]) ? text(errors[0]['message']).split('\n')[0] : '';
    problems.push(`Playwright reported ${String(errors.length)} error(s) outside any test: ${first ?? ''}`);
  }
  const stats = isRecord(report['stats']) ? report['stats'] : {};
  const failed = records.filter((record) => record.status === 'failed').length;
  if (typeof stats['unexpected'] === 'number' && stats['unexpected'] !== failed) {
    problems.push(`the report counts ${String(stats['unexpected'])} unexpected tests but lists ${String(failed)}`);
  }
  return { records, problems };
}

const IMPORT_FAILURE = 'Failed to import test file ';

/**
 * Vitest's JSON report gives a browser test file that did not load only "Failed to import test file <path>": the
 * browser runner wraps every import error in that one message and keeps the reason as the error's cause, which only
 * the console output prints ("Caused by: …"). Each such record gets that line appended here, so a file-level entry's
 * failure signature can name the reason (a load failure) instead of excusing every file that did not load: a missing
 * export, or a module that throws as it loads, is a real failure with the same first line. A record whose cause the
 * output does not show keeps its message, and a signature that needs the cause then does not excuse it.
 */
export function withImportCauses(records: readonly TestRecord[], output: string): TestRecord[] {
  if (output === '') return [...records];
  const lines = stripVTControlCharacters(output).split('\n');
  return records.map((record) => {
    if (record.status !== 'failed' || record.name !== '') return record;
    const head = record.message.split('\n')[0] ?? '';
    if (!head.startsWith(IMPORT_FAILURE)) return record;
    const at = lines.findIndex((line) => line.trimEnd().endsWith(head));
    if (at < 0) return record;
    for (const line of lines.slice(at + 1)) {
      const trimmed = line.trim();
      if (trimmed.includes(IMPORT_FAILURE) || trimmed.startsWith('⎯')) break;
      if (trimmed.startsWith('Caused by: ')) return { ...record, message: `${record.message}\n${trimmed}` };
    }
    return record;
  });
}

export const parseReport = (runner: Runner, report: unknown, cwd: string): ParsedReport =>
  runner === 'vitest' ? parseVitestReport(report, cwd) : parsePlaywrightReport(report, cwd);

const projectMatches = (wanted: string, actual: string): boolean =>
  actual === wanted || actual.startsWith(`${wanted} (`);

/** Whether the entry names this test (file, project, name), whatever its result. */
export function entryNames(entry: QuarantineEntry, record: TestRecord, shardProjects: readonly string[]): boolean {
  const fileOk = isGlob(entry.file) ? globRegExp(entry.file).test(record.file) : entry.file === record.file;
  if (!fileOk) return false;
  if (entry.project !== undefined) {
    const projects = record.project === undefined ? shardProjects : [record.project];
    if (!projects.some((project) => projectMatches(entry.project ?? '', project))) return false;
  }
  return new RegExp(entry.test, 'u').test(record.name);
}

/** Whether the entry excuses this failure: it names the test, and the message matches its signature if it has one. */
export const entryExcuses = (entry: QuarantineEntry, record: TestRecord, shardProjects: readonly string[]): boolean =>
  record.status === 'failed' &&
  entryNames(entry, record, shardProjects) &&
  (entry.failure === undefined || new RegExp(entry.failure, 'u').test(record.message));

export interface DecideInput {
  readonly runner: Runner;
  readonly entries: readonly QuarantineEntry[];
  /** The runner's exit status. */
  readonly exit: number;
  /** The parsed report, or why there is none. */
  readonly report: ParsedReport | { readonly missing: string };
  /** The Vitest projects the shard ran (Playwright records carry their own). */
  readonly projects: readonly string[];
  /** The runner's output, for what no report records (Vitest's unhandled errors). */
  readonly output: string;
  readonly today: string;
}

export interface Verdict {
  readonly status: 'pass' | 'pass-quarantined' | 'fail';
  readonly exit: number;
  readonly quarantined: { readonly entry: QuarantineEntry; readonly record: TestRecord }[];
  readonly failures: TestRecord[];
  readonly expired: QuarantineEntry[];
  /** Per active entry the run reached: did its tests all pass? (scripts/t3.sh counts passes in a row.) */
  readonly results: { readonly id: string; readonly result: 'pass' | 'fail' }[];
  /** Why the shard fails beyond its listed failures. */
  readonly reasons: string[];
}

export function decide(input: DecideInput): Verdict {
  const reasons: string[] = [];
  const parsed = 'records' in input.report ? input.report.records : [];
  const records = input.runner === 'vitest' ? withImportCauses(parsed, input.output) : parsed;
  if ('missing' in input.report) reasons.push(`no test report: ${input.report.missing}`);
  else reasons.push(...input.report.problems);
  if (input.exit > 128 || input.exit === 124)
    reasons.push(`the runner was killed or timed out (exit ${String(input.exit)}): a leak or a hang, never a flake`);
  const unhandled =
    input.runner === 'vitest' ? /Vitest caught \d+ unhandled errors?|⎯ Unhandled Errors ⎯/u.exec(input.output) : null;
  if (unhandled !== null) reasons.push(`${unhandled[0]}: an error no test owns`);
  const active = input.entries.filter((entry) => !isExpired(entry, input.today));
  const quarantined: Verdict['quarantined'] = [];
  const failures: TestRecord[] = [];
  for (const record of records) {
    if (record.status !== 'failed') continue;
    const entry = active.find((candidate) => entryExcuses(candidate, record, input.projects));
    if (entry === undefined) failures.push(record);
    else quarantined.push({ entry, record });
  }
  const reached = (entry: QuarantineEntry): boolean =>
    records.some((record) => entryNames(entry, record, input.projects));
  const expired = input.entries.filter((entry) => isExpired(entry, input.today) && reached(entry));
  for (const entry of expired) {
    reasons.push(
      `quarantine entry ${entry.id} expired on ${entry.expires}: renew it with new evidence, or fix the test and remove it`,
    );
  }
  if (input.exit !== 0 && failures.length === 0 && quarantined.length === 0) {
    reasons.push(`the runner exited ${String(input.exit)} but no test failed`);
  }
  const results = active.filter(reached).map((entry) => ({
    id: entry.id,
    result: quarantined.some((hit) => hit.entry === entry) ? ('fail' as const) : ('pass' as const),
  }));
  const failed = reasons.length > 0 || failures.length > 0;
  const status = failed ? 'fail' : quarantined.length > 0 ? 'pass-quarantined' : 'pass';
  return { status, exit: failed ? input.exit || 1 : 0, quarantined, failures, expired, results, reasons };
}

const describe = (record: TestRecord): string =>
  `${record.file}${record.name === '' ? ' (the file did not load)' : ` > ${record.name}`}${record.project === undefined ? '' : ` [${record.project}]`}`;
const firstLine = (message: string): string =>
  message
    .split('\n')
    .find((line) => line.trim() !== '')
    ?.trim()
    .slice(0, 200) ?? '';

/** The verdict as the shard log shows it: human sections, then `FLAKY-*` lines scripts/t3.sh collects. */
export function formatVerdict(shard: string, verdict: Verdict): string[] {
  const out = [
    `flaky-quarantine: ${shard}: ${String(verdict.failures.length)} failed, ${String(verdict.quarantined.length)} quarantined (docs/ci-shards.md § Flaky tests)`,
  ];
  if (verdict.quarantined.length > 0) {
    out.push('', '== QUARANTINED FAIL (reported, does not fail the shard) ==');
    for (const { entry, record } of verdict.quarantined) {
      out.push(
        `  [${entry.id}] ${describe(record)}`,
        `      ${firstLine(record.message)}`,
        `      cause: ${entry.cause} (owner ${entry.owner}, expires ${entry.expires})`,
      );
    }
  }
  if (verdict.failures.length > 0 || verdict.reasons.length > 0) {
    out.push('', '== FAIL ==');
    for (const record of verdict.failures) out.push(`  ${describe(record)}`, `      ${firstLine(record.message)}`);
    for (const reason of verdict.reasons) out.push(`  ${reason}`);
  }
  out.push('');
  for (const { entry, record } of verdict.quarantined)
    out.push(`FLAKY-QUARANTINED ${entry.id} ${shard} ${describe(record)}`);
  for (const entry of verdict.expired) out.push(`FLAKY-EXPIRED ${entry.id} ${shard} expired ${entry.expires}`);
  for (const { id, result } of verdict.results) out.push(`FLAKY-RESULT ${id} ${result} ${shard}`);
  out.push(`FLAKY-VERDICT ${verdict.status} ${shard}`);
  return out;
}
