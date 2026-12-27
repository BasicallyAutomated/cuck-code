/**
 * The flaky-test quarantine (scripts/flaky-quarantine.json; docs/ci-shards.md § Flaky tests). A test that fails only
 * under load is listed there with its evidence, a suspected cause, an owner and an expiry at most 14 days out. The
 * test shards still RUN it: `scripts/flaky-gate.sh` runs the shard's command, and `decide` reads the runner's own JSON
 * report (Vitest's `json` reporter, Playwright's `json` reporter) to sort every failure into one of two lists:
 *   QUARANTINED FAIL  a failure an unexpired entry names: reported on its own, and it does not fail the shard;
 *   FAIL              everything else: the shard fails as before.
 * An expired entry no longer excuses anything, and a shard that ran its test fails until the entry is renewed with
 * new evidence (or removed because the test was fixed). Nothing is re-run to decide: one run, one report.
 *
 * Anything the report cannot attribute to a named test fails the shard whatever the quarantine says: no report, a
 * runner killed by a signal (an OOM is a leak, never a flake), Vitest's unhandled errors, Playwright's global errors,
 * a non-zero exit with no failed test, and a report whose failure count disagrees with its own records.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const QUARANTINE_FILE = 'scripts/flaky-quarantine.json';
/** An entry expires at most this many days after it was added (or last renewed with new evidence). */
export const MAX_QUARANTINE_DAYS = 14;
/** A quarantined test that passes this many runs in a row is flagged for removal (scripts/t3.sh counts them). */
export const PASS_STREAK_FOR_REMOVAL = 5;

export interface Evidence {
  /** The day of the failing run (YYYY-MM-DD). */
  readonly date: string;
  /** Where it failed: a log path (rq id, rig, load) and what failed. */
  readonly failed: string;
  /** Where the same test passed at the same code, run alone or on a quieter rig: a log path and what passed. */
  readonly passed: string;
}

export interface QuarantineEntry {
  readonly id: string;
  /** Repo-relative test file, or a glob (`*`, `**`, `?`), which then needs a `failure` signature. */
  readonly file: string;
  /** Regular expression over the test's full name: Vitest's titles joined by ` > `, Playwright's by ` › `. A
   *  file-level failure (a test file that did not load) has the empty name, so `^$` names that. */
  readonly test: string;
  /** Vitest project (`server`, `unit`, `browser (chromium)`; `browser` = every instance) or Playwright project. */
  readonly project?: string;
  /** Regular expression the failure's message must match, for an entry that names a symptom, not one test. */
  readonly failure?: string;
  readonly evidence: readonly Evidence[];
  readonly cause: string;
  /** The area that owns the fix (a folder or feature), which renews or removes the entry. */
  readonly owner: string;
  readonly added: string;
  /** Set when the entry is renewed: the evidence must then hold a failure from that day or later. */
  readonly renewed?: string;
  /** The last day the entry excuses a failure (YYYY-MM-DD, UTC). */
  readonly expires: string;
}

const ENTRY_KEYS = new Set([
  'id',
  'file',
  'test',
  'project',
  'failure',
  'evidence',
  'cause',
  'owner',
  'added',
  'renewed',
  'expires',
]);
const REQUIRED_TEXT = ['id', 'file', 'test', 'cause', 'owner', 'added', 'expires'] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A real calendar day as epoch days, or undefined. */
function epochDay(text: unknown): number | undefined {
  if (typeof text !== 'string' || !DAY.test(text)) return undefined;
  const ms = Date.parse(`${text}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== text) return undefined;
  return ms / MS_PER_DAY;
}

/** Today in UTC (YYYY-MM-DD): the day the expiry is compared with, here and in scripts/t3.sh. */
export const todayUtc = (): string => new Date(Date.now()).toISOString().slice(0, 10);

function regexError(source: unknown): string | undefined {
  try {
    new RegExp(String(source), 'u');
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export const isGlob = (file: string): boolean => /[*?]/.test(file);

/** `**` any depth, `*` within one path segment, `?` one character; everything else literal. */
export function globRegExp(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i] ?? '';
    if (char === '*' && glob[i + 1] === '*') {
      out += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += glob[i + 2] === '/' ? 2 : 1;
    } else if (char === '*') out += '[^/]*';
    else if (char === '?') out += '[^/]';
    else out += char.replace(/[\\^$.|+()[\]{}]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 'u');
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'target', 'test-results', 'playwright-report', 'coverage']);

/** Whether `file` (a path, or a glob matching at least one file) exists under `root`. */
export function fileExistsUnder(root: string, file: string): boolean {
  if (!isGlob(file)) return existsSync(path.join(root, file));
  const pattern = globRegExp(file);
  const prefix = file.slice(0, file.search(/[*?]/)).replace(/[^/]*$/, '');
  const walk = (dir: string): boolean => {
    let names: string[];
    try {
      names = readdirSync(path.join(root, dir));
    } catch {
      return false;
    }
    for (const name of names) {
      const rel = dir === '' ? name : `${dir}/${name}`;
      if (SKIP_DIRS.has(name)) continue;
      if (pattern.test(rel)) return true;
      if (walk(rel)) return true;
    }
    return false;
  };
  return walk(prefix.replace(/\/$/, ''));
}

export interface Validation {
  readonly entries: QuarantineEntry[];
  readonly errors: string[];
}

/**
 * Every problem with a quarantine document, one line each. An entry is refused without evidence (a failing run AND
 * a passing one), a cause, an owner or an expiry; with an expiry more than 14 days after it was added or renewed; when
 * it would excuse any failure at all (a glob, or a test pattern matching every name, without a failure signature);
 * when its file does not exist (`exists`); and when another entry has its id or its file, test and project.
 */
export function validateQuarantine(doc: unknown, exists?: (file: string) => boolean): Validation {
  const errors: string[] = [];
  if (!isRecord(doc) || !Array.isArray(doc['entries'])) {
    return { entries: [], errors: ['the quarantine must be an object with an "entries" array'] };
  }
  for (const key of Object.keys(doc)) {
    if (key !== 'entries' && key !== '$comment') errors.push(`unknown top-level key "${key}"`);
  }
  const ids = new Set<string>();
  const keys = new Set<string>();
  const entries: QuarantineEntry[] = [];
  doc['entries'].forEach((raw: unknown, index) => {
    const at = isRecord(raw) && typeof raw['id'] === 'string' ? `entry "${raw['id']}"` : `entry #${String(index + 1)}`;
    const problems: string[] = [];
    if (!isRecord(raw)) {
      errors.push(`${at}: not an object`);
      return;
    }
    for (const key of Object.keys(raw)) if (!ENTRY_KEYS.has(key)) problems.push(`unknown key "${key}"`);
    for (const key of REQUIRED_TEXT) {
      const value = raw[key];
      if (typeof value !== 'string' || value.trim() === '') problems.push(`no ${key}`);
    }
    for (const key of ['project', 'failure', 'renewed'] as const) {
      const value = raw[key];
      if (key in raw && (typeof value !== 'string' || value.trim() === ''))
        problems.push(`${key} must be a non-empty string`);
    }
    if (typeof raw['id'] === 'string' && !/^[a-z0-9][a-z0-9-]*$/.test(raw['id']))
      problems.push('id must be kebab-case');
    const evidence = raw['evidence'];
    if (!Array.isArray(evidence) || evidence.length === 0)
      problems.push('no evidence (a failing run and a passing one)');
    else {
      evidence.forEach((item: unknown, n) => {
        const label = `evidence #${String(n + 1)}`;
        if (!isRecord(item)) problems.push(`${label} is not an object`);
        else {
          for (const key of Object.keys(item))
            if (!['date', 'failed', 'passed'].includes(key)) problems.push(`${label}: unknown key "${key}"`);
          if (epochDay(item['date']) === undefined) problems.push(`${label}: date must be YYYY-MM-DD`);
          for (const key of ['failed', 'passed'] as const) {
            const value = item[key];
            if (typeof value !== 'string' || value.trim() === '')
              problems.push(`${label}: no "${key}" (where it ${key})`);
          }
        }
      });
    }
    const added = epochDay(raw['added']);
    const renewed = 'renewed' in raw ? epochDay(raw['renewed']) : undefined;
    const expires = epochDay(raw['expires']);
    if (typeof raw['added'] === 'string' && added === undefined) problems.push('added must be YYYY-MM-DD');
    if ('renewed' in raw && renewed === undefined) problems.push('renewed must be YYYY-MM-DD');
    if (typeof raw['expires'] === 'string' && expires === undefined) problems.push('expires must be YYYY-MM-DD');
    const base = renewed ?? added;
    if (renewed !== undefined && added !== undefined && renewed < added) problems.push('renewed is before added');
    if (base !== undefined && expires !== undefined) {
      if (expires < base) problems.push('expires before it was added');
      if (expires - base > MAX_QUARANTINE_DAYS) {
        problems.push(
          `expires more than ${String(MAX_QUARANTINE_DAYS)} days after it was ${renewed === undefined ? 'added' : 'renewed'}`,
        );
      }
    }
    if (renewed !== undefined && Array.isArray(evidence)) {
      const fresh = evidence.some(
        (item: unknown) => isRecord(item) && (epochDay(item['date']) ?? -Infinity) >= renewed,
      );
      if (!fresh) problems.push('renewed without new evidence (an evidence date on or after the renewal)');
    }
    for (const key of ['test', 'failure'] as const) {
      if (typeof raw[key] === 'string') {
        const problem = regexError(raw[key]);
        if (problem !== undefined) problems.push(`${key} is not a regular expression: ${problem}`);
      }
    }
    const file = typeof raw['file'] === 'string' ? raw['file'] : '';
    const hasFailure = typeof raw['failure'] === 'string' && raw['failure'] !== '';
    if (file !== '' && isGlob(file) && !hasFailure) problems.push('a glob file needs a failure signature (failure)');
    // A pattern that matches the empty name matches every name (or, as `^$`, every file that did not load).
    const test = raw['test'];
    if (typeof test === 'string' && regexError(test) === undefined && new RegExp(test, 'u').test('') && !hasFailure) {
      problems.push(
        test === '^$'
          ? 'a file-level entry (test "^$") needs a failure signature'
          : 'test matches every test name: name the test, or add a failure signature',
      );
    }
    if (file !== '' && exists !== undefined && !exists(file))
      problems.push(`file ${file} does not exist (remove the entry, or fix its path)`);
    if (typeof raw['id'] === 'string') {
      if (ids.has(raw['id'])) problems.push('duplicate id');
      ids.add(raw['id']);
    }
    const key = `${file}\u0000${String(raw['test'])}\u0000${typeof raw['project'] === 'string' ? raw['project'] : ''}`;
    if (keys.has(key)) problems.push('duplicate: another entry has the same file, test and project');
    keys.add(key);
    if (problems.length > 0) errors.push(...problems.map((problem) => `${at}: ${problem}`));
    else entries.push(raw as unknown as QuarantineEntry);
  });
  return { entries, errors };
}

export const isExpired = (entry: QuarantineEntry, today: string): boolean => entry.expires < today;
