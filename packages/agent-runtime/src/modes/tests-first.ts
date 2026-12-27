/**
 * Tests-first mode (A5.10; docs/design/DESIGN.md › Harness ideas 5): the agent writes the failing tests first, a person
 * approves them as the specification, and only then does it implement. Pure and total, like planning's policy, so the
 * proof (scripts/verify/tests-first.ts) can run the same claims against a broken copy (a mutant).
 *
 * Phases: `writing` (only test files may be written) → `awaiting_approval` (the tests were PROVEN to fail on the
 * current code; nothing is written until the person answers) → `implementing` (source edits allowed; the approved tests
 * are fixed) → `done` (the approved tests pass). An approved test that changes, by an edit or behind the gate's back,
 * sends the session to `reapproval`: the person sees the change and approves it, edits it or rejects it.
 */
import { normalizeRelative } from '../planning/paths.ts';
import type { ToolEffect } from '../types.ts';

export type TestsFirstPhase = 'writing' | 'awaiting_approval' | 'implementing' | 'reapproval' | 'done';

/** One test file's run: what the runner reported for it. */
export interface TestRunResult {
  readonly path: string;
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  /** The file did not load or the runner died: nothing was actually checked. */
  readonly crashed: boolean;
  /**
   * The file failed while LOADING (an import that does not resolve, a missing export, a syntax error): its failure is
   * not an assertion's. Some runners count that as one failed test (`node --test`), so `failed` alone cannot tell.
   * Absent: not known (treated as false).
   */
  readonly loadFailed?: boolean;
}

export interface TestsFirstRecord {
  readonly sessionId: string;
  /** The person the session belongs to: the only one who may answer the card. */
  readonly ownerUserId: string;
  readonly phase: TestsFirstPhase;
  /** The test files the specification is made of (root-relative). */
  readonly testFiles: readonly string[];
  /** The run that showed them failing on the current code; null before the first proof. */
  readonly proof: readonly TestRunResult[] | null;
  /** The content hash of each test file when the proof ran: what the person is asked to approve. */
  readonly proofHashes: Readonly<Record<string, string>>;
  /** The approved hashes; null until the person approves. A later change to any of them reopens approval. */
  readonly approved: {
    readonly at: number;
    readonly by: string;
    readonly hashes: Readonly<Record<string, string>>;
  } | null;
  /** What the person last asked for (an edit's note, a rejection's reason), shown to the agent. */
  readonly feedback: string | null;
  /** Paths whose change sent the session to `reapproval`. */
  readonly changedApproved: readonly string[];
  readonly updatedAt: number;
}

export type Verdict = { readonly allow: true } | { readonly allow: false; readonly reason: string };
export type Step<T> = { readonly ok: true; readonly record: T } | { readonly ok: false; readonly reason: string };

const TEST_PATTERNS: readonly RegExp[] = [
  /(^|\/)(tests?|__tests__|spec|specs)\//i,
  /\.(test|spec)\.[a-z0-9]+$/i,
  /_test\.[a-z0-9]+$/i,
  /(^|\/)test_[^/]*\.py$/i,
];

/** Whether a root-relative path is a test file (a test folder, `.test.`, `.spec.`, `_test.`, `test_*.py`). */
export function isTestPath(path: string): boolean {
  const normalized = normalizeRelative(path);
  return normalized !== null && TEST_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function startTestsFirst(sessionId: string, ownerUserId: string, now: number): TestsFirstRecord {
  return {
    sessionId,
    ownerUserId,
    phase: 'writing',
    testFiles: [],
    proof: null,
    proofHashes: {},
    approved: null,
    feedback: null,
    changedApproved: [],
    updatedAt: now,
  };
}

const ALLOW: Verdict = { allow: true };
const refuse = (reason: string): Verdict => ({ allow: false, reason });

/**
 * Decides one call. Reads always pass; so does everything when the mode is off or the task is done. Only edits are
 * held: a command is how the tests are run, so it passes, and a source change made through one is caught at the proof
 * (`submitProof`) and by the integrity check (`checkIntegrity`).
 */
export function decideAction(input: {
  readonly record: TestsFirstRecord | null;
  readonly readOnly: boolean;
  readonly effect: ToolEffect;
  readonly paths: readonly string[];
}): Verdict {
  const { record } = input;
  if (input.readOnly || record === null || record.phase === 'done' || input.effect !== 'edit') return ALLOW;
  if (input.paths.length === 0) return refuse('tests first: an edit that names no file cannot be checked');
  switch (record.phase) {
    case 'writing': {
      const source = input.paths.find((path) => !isTestPath(path));
      return source === undefined
        ? ALLOW
        : refuse(`tests first: only test files may be written until the person approves the tests (${source})`);
    }
    case 'awaiting_approval':
    case 'reapproval':
      return refuse('tests first: the tests wait for the person to approve them; nothing is edited meanwhile');
    case 'implementing': {
      const approved = input.paths.find((path) => record.testFiles.includes(normalizeRelative(path) ?? path));
      return approved === undefined
        ? ALLOW
        : refuse(`tests first: ${approved} is an approved test; changing it needs the person's new approval`);
    }
  }
}

/**
 * The tests are ready for the person: they were run on the current code, every one of them FAILS (a test that already
 * passes specifies nothing), none crashed, and nothing but test files changed in phase 1.
 */
export function submitProof(
  record: TestsFirstRecord,
  input: {
    readonly run: readonly TestRunResult[];
    readonly changed: readonly string[];
    readonly hashes: Readonly<Record<string, string>>;
  },
  now: number,
): Step<TestsFirstRecord> {
  if (record.phase !== 'writing') return { ok: false, reason: 'the tests are not being written' };
  const source = input.changed.filter((path) => !isTestPath(path));
  if (source.length > 0) {
    return { ok: false, reason: `source changed before the tests were approved: ${source.join(', ')}` };
  }
  if (input.run.length === 0) return { ok: false, reason: 'no test file was run' };
  const crashed = input.run.filter((result) => result.crashed);
  if (crashed.length > 0)
    return { ok: false, reason: `the tests did not run: ${crashed.map((r) => r.path).join(', ')}` };
  const empty = input.run.filter((result) => result.total === 0);
  if (empty.length > 0) return { ok: false, reason: `no tests in ${empty.map((r) => r.path).join(', ')}` };
  const passing = input.run.filter((result) => result.failed === 0);
  if (passing.length > 0) {
    return {
      ok: false,
      reason: `these tests already pass on the current code, so they specify nothing new: ${passing.map((r) => r.path).join(', ')}`,
    };
  }
  const testFiles = input.run.map((result) => result.path);
  const missing = testFiles.filter((path) => input.hashes[path] === undefined);
  if (missing.length > 0) return { ok: false, reason: `cannot read ${missing.join(', ')}` };
  return {
    ok: true,
    record: {
      ...record,
      phase: 'awaiting_approval',
      testFiles,
      proof: input.run,
      proofHashes: Object.fromEntries(testFiles.map((path) => [path, input.hashes[path] ?? ''])),
      feedback: null,
      updatedAt: now,
    },
  };
}

export type CardDecision =
  | { readonly kind: 'approve' }
  | { readonly kind: 'edit'; readonly note: string }
  | { readonly kind: 'reject'; readonly reason: string };

/** The person's answer to the card. Only the session's owner answers; approve needs the tests as last shown. */
export function decide(
  record: TestsFirstRecord,
  decision: CardDecision,
  by: string,
  now: number,
): Step<TestsFirstRecord> {
  if (by !== record.ownerUserId) return { ok: false, reason: 'only the session’s own person may answer for the tests' };
  if (record.phase !== 'awaiting_approval' && record.phase !== 'reapproval') {
    return { ok: false, reason: 'no tests are waiting for approval' };
  }
  switch (decision.kind) {
    case 'approve':
      return {
        ok: true,
        record: {
          ...record,
          phase: 'implementing',
          approved: { at: now, by, hashes: record.proofHashes },
          feedback: null,
          changedApproved: [],
          updatedAt: now,
        },
      };
    case 'edit':
    case 'reject': {
      const text = decision.kind === 'edit' ? decision.note.trim() : decision.reason.trim();
      if (text === '') return { ok: false, reason: 'say what should change' };
      return {
        ok: true,
        record: {
          ...record,
          phase: 'writing',
          testFiles: decision.kind === 'reject' ? [] : record.testFiles,
          proof: null,
          proofHashes: {},
          approved: null,
          feedback: text,
          changedApproved: [],
          updatedAt: now,
        },
      };
    }
  }
}

/**
 * Whether an approved test was changed since the approval, by any means (an edit through a command is not an edit
 * the gate sees). A change reopens approval for exactly what the person must look at again.
 */
export function checkIntegrity(
  record: TestsFirstRecord,
  hashes: Readonly<Record<string, string | undefined>>,
  now: number,
): TestsFirstRecord {
  if (record.phase !== 'implementing' || record.approved === null) return record;
  const changed = Object.entries(record.approved.hashes)
    .filter(([path, hash]) => hashes[path] !== hash)
    .map(([path]) => path);
  if (changed.length === 0) return record;
  const proofHashes = Object.fromEntries(
    Object.entries(record.approved.hashes).map(([path, hash]) => [path, hashes[path] ?? hash]),
  );
  return { ...record, phase: 'reapproval', approved: null, proofHashes, changedApproved: changed, updatedAt: now };
}

/** Done: the approved tests, all of them, pass; none crashed or is missing from the run. */
export function complete(record: TestsFirstRecord, run: readonly TestRunResult[], now: number): Step<TestsFirstRecord> {
  if (record.phase !== 'implementing' || record.approved === null) {
    return { ok: false, reason: 'the tests are not approved yet' };
  }
  const ran = new Map(run.map((result) => [result.path, result]));
  const missing = record.testFiles.filter((path) => !ran.has(path));
  if (missing.length > 0) return { ok: false, reason: `the approved tests were not run: ${missing.join(', ')}` };
  const failing = record.testFiles.filter((path) => {
    const result = ran.get(path);
    return result === undefined || result.crashed || result.total === 0 || result.failed > 0;
  });
  if (failing.length > 0) return { ok: false, reason: `the approved tests do not pass yet: ${failing.join(', ')}` };
  return { ok: true, record: { ...record, phase: 'done', updatedAt: now } };
}

/** The policy as one record, so the proof can run the same claims against a broken copy (a mutant). */
export interface TestsFirstPolicy {
  readonly decideAction: typeof decideAction;
  readonly submitProof: typeof submitProof;
  readonly decide: typeof decide;
  readonly checkIntegrity: typeof checkIntegrity;
  readonly complete: typeof complete;
}

export const TESTS_FIRST_POLICY: TestsFirstPolicy = { decideAction, submitProof, decide, checkIntegrity, complete };
