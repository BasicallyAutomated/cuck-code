/**
 * flaky-quarantine — the flaky-test quarantine's command line (the rules: scripts/lib/flaky.ts; the file:
 * scripts/flaky-quarantine.json; the process: docs/ci-shards.md § Flaky tests).
 *
 *   node scripts/flaky-quarantine.ts check [--file <json>]
 *       Validates the quarantine (evidence, cause, owner, a 14-day expiry, no duplicates, files that exist). Exit 1
 *       on any problem. The same check runs as a unit test (scripts/flaky-quarantine.test.ts), so the unit shard and
 *       every lane's `pnpm test` refuse a bad entry.
 *   node scripts/flaky-quarantine.ts verdict --shard <name> --runner vitest|playwright --exit <status>
 *       --report <json> [--projects a,b] [--log <file>] [--file <json>] [--today YYYY-MM-DD]
 *       Decides a test shard's result from the runner's exit status and its JSON report (scripts/flaky-gate.sh calls
 *       it). Prints the QUARANTINED FAIL and FAIL sections and the FLAKY-* lines scripts/t3.sh collects; exits 0 when
 *       every failure is quarantined, otherwise the runner's status (1 when the runner passed but the verdict did not).
 *   node scripts/flaky-quarantine.ts list [--file <json>] [--today YYYY-MM-DD]
 *       One line per entry: id, expiry (EXPIRED when past), file and test.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  fileExistsUnder,
  isExpired,
  QUARANTINE_FILE,
  todayUtc,
  validateQuarantine,
  type Validation,
} from './lib/flaky.ts';
import { decide, formatVerdict, parseReport, type ParsedReport, type Runner } from './lib/flaky-report.ts';
import { REPO_ROOT } from './lib/paths.ts';

function load(file: string, root: string): Validation {
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return { entries: [], errors: [`${file}: ${error instanceof Error ? error.message : String(error)}`] };
  }
  return validateQuarantine(doc, (entryFile) => fileExistsUnder(root, entryFile));
}

function readReport(runner: Runner, file: string, cwd: string): ParsedReport | { missing: string } {
  if (!existsSync(file)) return { missing: `${file} was not written (the runner did not get as far as reporting)` };
  try {
    return parseReport(runner, JSON.parse(readFileSync(file, 'utf8')), cwd);
  } catch (error) {
    return { missing: `${file}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      file: { type: 'string' },
      shard: { type: 'string' },
      runner: { type: 'string' },
      exit: { type: 'string' },
      report: { type: 'string' },
      projects: { type: 'string' },
      log: { type: 'string' },
      today: { type: 'string' },
    },
  });
  // Paths are read from the current directory: the shard's checkout (scripts/flaky-gate.sh runs at its root).
  const cwd = process.cwd();
  const root = existsSync(path.join(cwd, QUARANTINE_FILE)) ? cwd : REPO_ROOT;
  const file = values.file ?? path.join(root, QUARANTINE_FILE);
  const today = values.today ?? todayUtc();
  const quarantine = load(file, root);

  if (command === 'check' || command === 'list') {
    for (const error of quarantine.errors) console.error(`flaky-quarantine: ${error}`);
    if (command === 'list') {
      for (const entry of quarantine.entries) {
        console.log(
          `${entry.id}  ${isExpired(entry, today) ? `EXPIRED ${entry.expires}` : `expires ${entry.expires}`}  ${entry.file} :: ${entry.test}`,
        );
      }
    } else if (quarantine.errors.length === 0) {
      console.log(`flaky-quarantine: ${String(quarantine.entries.length)} entries, all valid`);
    }
    return quarantine.errors.length === 0 ? 0 : 1;
  }
  if (command !== 'verdict') {
    console.error('usage: node scripts/flaky-quarantine.ts check|list|verdict … (see the header of this file)');
    return 2;
  }
  const runner = values.runner;
  const exit = Number(values.exit);
  if (
    (runner !== 'vitest' && runner !== 'playwright') ||
    values.report === undefined ||
    values.shard === undefined ||
    !Number.isInteger(exit)
  ) {
    console.error(
      'flaky-quarantine verdict: needs --shard, --runner vitest|playwright, --exit <status> and --report <json>',
    );
    return 2;
  }
  if (quarantine.errors.length > 0) {
    for (const error of quarantine.errors) console.error(`flaky-quarantine: ${error}`);
    console.error('flaky-quarantine: the quarantine is invalid, so it excuses nothing; the runner decides');
  }
  const verdict = decide({
    runner,
    entries: quarantine.errors.length > 0 ? [] : quarantine.entries,
    exit,
    report: readReport(runner, values.report, cwd),
    projects: (values.projects ?? '').split(',').filter((project) => project !== ''),
    output: values.log !== undefined && existsSync(values.log) ? readFileSync(values.log, 'utf8') : '',
    today,
  });
  for (const line of formatVerdict(values.shard, verdict)) console.log(line);
  return verdict.exit;
}

process.exitCode = main(process.argv.slice(2));
