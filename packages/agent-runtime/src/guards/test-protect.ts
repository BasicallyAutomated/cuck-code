/**
 * Test protection (round two, lane TESTS; A5.45; the program's § 2.2): while a turn implements, the tests that were
 * there when it STARTED, the runner config that decides which of them run, and the frozen spec are READ-ONLY, so the
 * agent changes the code to meet them, never them to meet the code. Measured on impossible tasks, a strong model
 * rewrote the tests on 76% of them; read-only tests were the measured middle ground. Two checks (switch `testProtect`):
 *
 *  1. Before each tool call (`TestProtectPort.check`): an edit tool's call (not read-only, effect `edit`) that names a
 *     protected path is refused, unless
 *      - the path is NEW: it was not there when the turn started (`existedAtStart`; a host with a turn-start
 *        checkpoint answers from it, the default asks the tool host now, counting a file git sees as deleted as
 *        there), or this session created it (`created`; the server keeps that record per session);
 *      - the turn is a TEST task (`classifyTask` answers `tests`: the tests are the request's object), which may change
 *        tests (never the runner config or the spec);
 *      - the person APPROVED a `propose_test_change` card naming the path in this session (EvilGenie: some test edits
 *        are legitimate, so there is a way through, and it is the person's).
 *     A person's own uncommitted test is protected like a committed one: "new" is about the turn's start, never git.
 *  2. When the turn ends (`protectedChanges`, the host's stop gate): the protected files are compared with the turn's
 *     start, so a change made through a SHELL command (`sed -i`, `cat >`, `rm`) is caught as surely as one through an
 *     edit tool. A changed or deleted existing test, runner config or spec, a changed test script in package.json or
 *     pyproject, or a NEW conftest/setup file that changes which tests are collected, sends the turn back unless the
 *     same rules let it through; the assertion flags (./assertion-diff.ts) say what a change did to the assertions.
 *
 * When the host cannot tell whether a file was there (no tool host), the call goes through: a pre-tool seam is a check
 * on an edit, never the edit's only way to run; the turn's end still compares what it can.
 */
import { ALLOW, type PreToolCall, type PreToolVerdict, type TestProtectPort } from '../quality/ports.ts';
import type { AssertionFlag } from '../quality/ports.ts';
import type { AgentSession } from '../types.ts';
import { classifyTask } from '../modes/repro-first.ts';
import { assertionFlagLine, assertionFlags } from './assertion-diff.ts';
import {
  changesCollection,
  comparablePath,
  isMixedRunnerFile,
  protectedKind,
  runnerSettingsOf,
  writtenPathsOf,
  type ProtectedKind,
} from './test-paths.ts';

/** The tests a session created (they are its own to edit), per session. */
export interface CreatedTests {
  has(sessionId: string, path: string): Promise<boolean>;
  add(sessionId: string, path: string): Promise<void>;
}

/** At most this many sessions are remembered by the in-memory record (the oldest is forgotten first). */
const MAX_REMEMBERED_SESSIONS = 500;

/** The record in memory, per process (a host that outlives restarts keeps its own: the server's is in its database). */
export function memoryCreatedTests(): CreatedTests {
  const bySession = new Map<string, Set<string>>();
  return {
    has: (sessionId, path) => Promise.resolve(bySession.get(sessionId)?.has(path) === true),
    add(sessionId, path) {
      let paths = bySession.get(sessionId);
      if (paths === undefined) {
        paths = new Set();
        bySession.set(sessionId, paths);
        if (bySession.size > MAX_REMEMBERED_SESSIONS) {
          const oldest = bySession.keys().next().value;
          if (oldest !== undefined) bySession.delete(oldest);
        }
      }
      paths.add(path);
      return Promise.resolve();
    },
  };
}

/**
 * The tests the session declared follow a behaviour change the person asked for (`declare_test_update`, its words
 * checked against the person's own messages by the host), and whether the project lets a test follow (`on`; its
 * switch off: every edit of an existing test needs a card, as before).
 */
export interface FollowedTests {
  readonly on: boolean;
  readonly paths: ReadonlySet<string>;
}

export interface TestProtectDeps {
  /** The paths a person approved a test change for in this session (`propose_test_change`); default: none. */
  approved?(session: AgentSession, signal: AbortSignal): Promise<ReadonlySet<string>>;
  /** The tests declared to follow the person's asked-for change; default: none (and off). */
  followed?(session: AgentSession, signal: AbortSignal): Promise<FollowedTests>;
  /** The project runner's own test globs (vitest's `include`, pytest's `testpaths`); default: none. */
  testGlobs?(session: AgentSession, signal: AbortSignal): Promise<readonly string[]>;
  /**
   * Whether `path` was there when the turn started: true, false, or null when this host cannot tell. Default:
   * `hostExistedAtStart` (the tool host now: the file is there, or git counts it deleted).
   */
  readonly existedAtStart?: (call: PreToolCall, path: string) => Promise<boolean | null>;
  /** Default: in memory, per process. */
  readonly created?: CreatedTests;
}

/** Whether the path exists now, by the session's tool host (`fs.stat`); null without a host or on an error. */
export async function hostExists(call: PreToolCall, path: string): Promise<boolean | null> {
  const host = call.ports.toolHost;
  if (host === null) return null;
  const stat = await host.call({ tool: 'fs.stat', input: { path } }, { signal: call.signal });
  if (stat.ok) return true;
  return stat.error.code === 'not_found' ? false : null;
}

/** Whether git counts the path as deleted (`rm` through a shell before writing it back), by the tool host. */
export async function hostDeleted(call: PreToolCall, path: string): Promise<boolean> {
  const host = call.ports.toolHost;
  if (host === null) return false;
  const status = await host.call({ tool: 'git.status', input: {} }, { signal: call.signal });
  if (!status.ok) return false;
  const wanted = comparablePath(path);
  return status.output.files.some(
    (file) => comparablePath(file.path) === wanted && (file.worktree === 'deleted' || file.index === 'deleted'),
  );
}

/** The default `existedAtStart`: the file is there now, or git counts it deleted (it was there, and was removed). */
export async function hostExistedAtStart(call: PreToolCall, path: string): Promise<boolean | null> {
  const there = await hostExists(call, path);
  if (there !== false) return there;
  return hostDeleted(call, path);
}

/** What the model is told when it reaches for a protected file: why, and the ways forward (`follows`: a test may follow). */
export function protectedMessage(path: string, kind: ProtectedKind, follows = false): string {
  const what =
    kind === 'spec'
      ? `${path} is the frozen specification (the acceptance list or the spec): it changes only through the person.`
      : kind === 'config'
        ? `${path} decides which tests run: it is read-only while you implement (an exclude there hides a failing test).`
        : `${path} is an existing test: tests are read-only while you implement.`;
  return [
    what,
    '- If the code does not meet it, change the code, never the test.',
    ...(follows && kind === 'test' ? [FOLLOW_LINE] : []),
    '- If it contradicts the request, stop and report it: which test or item, what it expects, and what was asked.',
    '- If it must change, call propose_test_change with the paths and why; once the person approves the card, the edit goes through.',
    ...(kind === 'config' ? [BROKEN_HARNESS] : []),
    'A new test file is always allowed.',
  ].join('\n');
}

/**
 * A test setup that runs no tests is a reason to propose its fix, never to leave it (Cuck Code vs OpenCode, test 5b,
 * 2026-11-27: `npm test` failed before running any test, the agent fixed the script, was told to put it back, and the
 * build finished with `npm test` broken).
 */
export const BROKEN_HARNESS =
  '- If the test setup itself is broken (the test command fails before running any test, or runs none), do not leave ' +
  'it so: propose the fix with propose_test_change, saying what fails and how the change makes the same tests run.';

/** The way through for a test that pins the behaviour the person asked to change (2026-12-09). */
export const FOLLOW_LINE =
  '- If the person asked to change the behaviour it pins, call declare_test_update with their words and this test, ' +
  'then update it to assert the new behaviour at least as strongly (no card needed).';

/** The test-protection port. `deps` are the host's: its approvals, its runner's globs; the rest has defaults. */
export function createTestProtect(deps: TestProtectDeps = {}): TestProtectPort {
  const created = deps.created ?? memoryCreatedTests();
  const existedAtStart = deps.existedAtStart ?? hostExistedAtStart;
  return {
    async check(call): Promise<PreToolVerdict> {
      // Asked for reproduction-first's sake too (it rides this seam): with `testProtect` off nothing is held here.
      if (call.switches !== undefined && !call.switches.testProtect) return ALLOW;
      const tool = call.tool;
      if (tool === null || tool.readOnly || tool.effect !== 'edit') return ALLOW;
      const globs = (await deps.testGlobs?.(call.session, call.signal)) ?? [];
      const named = writtenPathsOf(call.call.input)
        .map((path) => ({ path: comparablePath(path), kind: protectedKind(path, globs) }))
        .filter((entry): entry is { path: string; kind: ProtectedKind } => entry.kind !== null);
      if (named.length === 0) return ALLOW;
      const testTask = classifyTask(call.task) === 'tests';
      let approved: ReadonlySet<string> | null = null;
      const isApproved = async (path: string): Promise<boolean> => {
        approved ??= (await deps.approved?.(call.session, call.signal)) ?? new Set<string>();
        return approved.has(path);
      };
      let followed: FollowedTests | null = null;
      const followedNow = async (): Promise<FollowedTests> =>
        (followed ??= (await deps.followed?.(call.session, call.signal)) ?? { on: false, paths: new Set<string>() });
      for (const { path, kind } of named) {
        if (kind !== 'spec') {
          if (await created.has(call.session.id, path)) continue;
          if (kind === 'test' && testTask) continue;
          const there = await existedAtStart(call, path);
          if (there !== true) {
            // A new test (or one this host cannot see): it is this session's own from now on.
            if (there === false) await created.add(call.session.id, path);
            continue;
          }
        }
        if (await isApproved(path)) continue;
        // A test declared to follow the person's asked-for change: its edit goes through, and the turn's end checks it
        // still asserts at least as strongly (`protectedChanges`).
        const follows = kind === 'test' ? await followedNow() : null;
        if (follows?.on === true && follows.paths.has(path)) continue;
        return {
          allow: false,
          ruleId: 'quality.tests',
          message: protectedMessage(path, kind, follows?.on === true),
        };
      }
      return ALLOW;
    },
    assertionFlags: (change) => assertionFlags(change),
  };
}

// ── the turn's end: the protected files against the turn's start ────────────────────────────────────────────────

/** One file as it was when the turn started (`before`, null: absent) and as it is now (`after`, null: deleted). */
export interface ProtectedChange {
  readonly path: string;
  readonly before: string | null;
  readonly after: string | null;
}

export interface ProtectedFinding {
  readonly path: string;
  readonly kind: ProtectedKind;
  /** `changed` / `deleted`: an existing protected file; `settings`: a test script or section; `collection`: a new file. */
  readonly what: 'changed' | 'deleted' | 'settings' | 'collection';
  /** What the change did to the assertions (a test file's change only). */
  readonly flags: readonly AssertionFlag[];
  /** A test declared to follow the person's asked-for change, whose change deleted or weakened it. */
  readonly declared?: true;
}

/**
 * Whether `path` (root-relative, as git names it) is one the session created. The record keeps each path as the edit
 * tool named it, often absolute (2026-12-04: "/data/projects/Cuck Code/tests/unit/code/crew-section-fill.test.ts"
 * never matched "tests/unit/code/crew-section-fill.test.ts", so deleting that new file was flagged every turn).
 */
function isOwn(own: ReadonlySet<string>, path: string): boolean {
  if (own.has(path)) return true;
  const tail = `/${path}`;
  for (const recorded of own) if (comparablePath(recorded).endsWith(tail)) return true;
  return false;
}

/**
 * The protected files the turn changed that no rule lets through: not this session's own (`own`: created by it), not
 * approved by the person, and not a test task's test. A test declared to follow the person's asked-for change
 * (`followed`) passes while it is still there and its assertions are no weaker (no assertion flag: a changed expected
 * value is the change itself); a deletion, a skip, an `.only` or a removed or loosened assertion is still a finding.
 * Pure: the host gives the files' two versions.
 */
export function protectedChanges(input: {
  readonly changes: readonly ProtectedChange[];
  readonly own: ReadonlySet<string>;
  readonly approved: ReadonlySet<string>;
  readonly testTask: boolean;
  readonly testGlobs?: readonly string[];
  /** The tests declared to follow the person's asked-for change (only while the project lets them). */
  readonly followed?: ReadonlySet<string>;
}): readonly ProtectedFinding[] {
  const globs = input.testGlobs ?? [];
  const out: ProtectedFinding[] = [];
  for (const change of input.changes) {
    const path = comparablePath(change.path);
    if (change.before === change.after || input.approved.has(path)) continue;
    const kind = protectedKind(path, globs);
    if (kind === null) {
      if (!isMixedRunnerFile(path) || change.before === null) continue;
      const was = runnerSettingsOf(path, change.before);
      if (change.after === null && was !== null && was !== '') {
        // Gone: a MOVE (not flagged) only when a config of the same name now elsewhere carries the same test
        // settings; a plain deletion of one that carried test settings is a way to disable the tests.
        const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
        const moved = input.changes.some((other) => {
          const otherPath = comparablePath(other.path);
          return (
            otherPath !== path &&
            other.after !== null &&
            otherPath.slice(otherPath.lastIndexOf('/') + 1).toLowerCase() === base &&
            runnerSettingsOf(otherPath, other.after) === was
          );
        });
        if (!moved) out.push({ path, kind: 'config', what: 'settings', flags: [] });
        continue;
      }
      const now = runnerSettingsOf(path, change.after);
      if (was !== null && now !== null && was !== now) out.push({ path, kind: 'config', what: 'settings', flags: [] });
      continue;
    }
    if (change.before === null) {
      // New: welcome, unless it changes which of the existing tests are collected (a conftest that deselects them).
      const collects = /(^|\/)conftest\.py$/i.test(path) || kind === 'config';
      if (collects && change.after !== null && changesCollection(change.after))
        out.push({ path, kind, what: 'collection', flags: [] });
      continue;
    }
    if (kind !== 'spec' && isOwn(input.own, path)) continue;
    if (kind === 'test' && input.testTask) continue;
    if (kind === 'test' && input.followed?.has(path) === true) {
      const flags =
        change.after === null ? [] : assertionFlags({ path, before: change.before, after: change.after }, globs);
      if (change.after !== null && flags.length === 0) continue;
      out.push({ path, kind, what: change.after === null ? 'deleted' : 'changed', flags, declared: true });
      continue;
    }
    out.push({
      path,
      kind,
      what: change.after === null ? 'deleted' : 'changed',
      flags: kind === 'test' ? assertionFlags({ path, before: change.before, after: change.after }, globs) : [],
    });
  }
  return out;
}

const MAX_FLAG_LINES = 12;

/** Why a declared test was still sent back. */
export const DECLARED_WEAKENED =
  'A test declared with declare_test_update follows the request only by asserting the new behaviour at least as ' +
  'strongly: never by deleting it, skipping or focusing tests, or removing or loosening an assertion.';

/** What the turn is sent back with: each file, what its change did, and how to put it back (`base`: the turn's start). */
export function protectedChangesMessage(findings: readonly ProtectedFinding[], base: string | null): string {
  const lines = [
    'Test protection: this turn changed files that are read-only while you implement (checked against the turn’s start, shell commands included):',
  ];
  const flags: string[] = [];
  for (const finding of findings) {
    const what =
      finding.what === 'deleted'
        ? 'deleted'
        : finding.what === 'settings'
          ? 'its test settings changed (the test script or the runner section)'
          : finding.what === 'collection'
            ? 'new, and it changes which tests are collected'
            : 'changed';
    lines.push(`- ${finding.path} (${finding.kind}): ${what}`);
    flags.push(...finding.flags.map(assertionFlagLine));
  }
  if (flags.length > 0)
    lines.push('What the changes did to the assertions:', ...flags.slice(0, MAX_FLAG_LINES).map((line) => `  ${line}`));
  lines.push(
    base === null
      ? 'Put them back as they were.'
      : `Put them back as they were (\`git checkout ${base.slice(0, 12)} -- <path>\`, or delete a new file).`,
    ...(findings.some((finding) => finding.declared === true) ? [DECLARED_WEAKENED] : []),
    'If one must change, call propose_test_change with the paths and why; if it contradicts the request, stop and report it.',
    ...(findings.some((finding) => finding.what === 'settings' || finding.kind === 'config') ? [BROKEN_HARNESS] : []),
  );
  return lines.join('\n');
}
