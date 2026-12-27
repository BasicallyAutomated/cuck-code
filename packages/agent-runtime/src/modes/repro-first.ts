/**
 * Reproduction-first (round two, lane TESTS; A5.45; the program's § 2.3): a bug is fixed by first writing a test
 * that REPRODUCES it, shown FAILING on the code as it was (the negative control), then fixing it, and showing that
 * test and the tests near the change pass. Reproduction tests raised resolved bugs by 5 to 13 points in independent
 * studies (Agentless; arXiv 2510.18270; SWE-Doctor). Pure and total, like tests-first's policy, so the proof can run
 * the same claims against a broken copy (a mutant). Switch `reproFirst`; it needs no person's approval.
 *
 * Phases: `reproducing` (only tests and non-code files may be written; a code edit is held until a repro is shown
 * failing) → `fixing` (the repro failed on the pre-fix tree: fix the code) → `verified` (the repro passes now, and so
 * do the selected regression tests). The escape (TDD-Bench: a fail-then-pass test is hard to write, 23.6%) is
 * `unreproduced`: the agent says what it tried, and the change's proof is labelled UNPROVEN, never passed.
 *
 * `classifyTask` also decides test protection's "test task" (../guards/test-protect.ts): one deterministic reading of
 * a request, so the two never disagree about what kind of work a turn is.
 */
import { isCodeFile, isTestFile } from '../guards/test-paths.ts';
import type { ToolEffect } from '../types.ts';
import type { TestRunResult } from './tests-first.ts';

// ── what kind of work a request is ────────────────────────────────────────────────────────────────────────────

/** `bug`: a fix of wrong behaviour; `tests`: writing tests; `other`: anything else (a feature, a refactor, docs). */
export type QualityTaskKind = 'bug' | 'tests' | 'other';

/**
 * A test task is one whose OBJECT is tests: "write/add/create/extend (more) (unit) tests for …", "increase the test
 * coverage", "cover … with tests". A request that only mentions tests ("add a CSV export; the existing tests must keep
 * passing", "create the endpoint per the spec") is not one, nor one that also asks for code ("write tests for X and fix
 * Y"). It opens every existing test for the turn, so it errs towards NOT a test task: a miss only keeps protection on.
 */
const TESTS_OBJECT =
  /^\s*(?:please\s+)?(?:write|add|create|extend|expand)\s+(?:(?:some|more|new|the|a|an|missing|extra|additional)\s+)?(?:(?:unit|integration|regression|property(?:-based)?|end-to-end|e2e|snapshot|smoke|edge[- ]case|failing)\s+)?(?:tests?|test cases?|specs?)\b(?:\s+(?:for|to|covering|of|that|around|on|in|which)\b|\s*$|\s*[.:])/i;
const COVERAGE_TASK = /^\s*(?:please\s+)?(?:increase|improve|raise)\s+(?:the\s+)?(?:test\s+)?coverage\b/i;
const COVER_WITH = /^\s*(?:please\s+)?cover\b[^.\n;]{0,60}\bwith\s+(?:more\s+)?(?:unit\s+|integration\s+)?tests\b/i;
/** The request asks for code as well: "… and fix …", "; then implement …", ", plus support …". */
const ALSO_CODE =
  /(?:\band\b|\bplus\b|\bthen\b|;|,)\s*(?:then\s+)?(?:also\s+)?(?:fix|implement|add|change|update|refactor|make|build|remove|rename|support|handle|wire|create|correct|patch)\b/i;

const BUG_WORDS =
  /\bbugs?\b|\bfix(?:es|ed|ing)?\b|\bbroken\b|\bcrash(?:es|ed|ing)?\b|\bregress(?:ion|ed)\b|\bdoes(?:n['’]t| not) work\b|\bnot working\b|\bincorrect(?:ly)?\b|\bwrong\b|\bthrows\b|\bhangs?\b/i;
/** Words that make a "bug" unambiguous even in a request that opens like a feature. */
const STRONG_BUG = /\bbugs?\b|\bcrash(?:es|ed|ing)?\b|\bregress(?:ion|ed)\b|\bbroken\b/i;
/** A fix no repro can show: lint, formatting, type errors, typos, warnings. */
const NOT_A_BUG =
  /\b(?:lint(?:ing|er)?|eslint|prettier|format(?:ting)?|type\s*(?:check|checking)?\s*errors?|typescript errors?|tsc|typos?|spelling|warnings?|deprecations?)\b/i;
/** A request that opens as other work: a feature, a refactor, docs, an upgrade. */
const OTHER_LEAD =
  /^\s*(?:please\s+)?(?:add|implement|create|build|introduce|support|refactor|rename|move|extract|document|optimi[sz]e|clean\s+up|upgrade|bump|migrate|design|write\s+(?:the\s+)?docs)\b/i;

const isTestsTask = (head: string): boolean => {
  if (COVERAGE_TASK.test(head) || COVER_WITH.test(head)) return !ALSO_CODE.test(head);
  const match = TESTS_OBJECT.exec(head);
  return match !== null && !ALSO_CODE.test(head.slice(match[0].length));
};

/** What kind of work `text` (a turn's request) asks for. Deterministic: no model call. */
export function classifyTask(text: string): QualityTaskKind {
  const head = text.slice(0, 2000);
  if (isTestsTask(head)) return 'tests';
  if (!BUG_WORDS.test(head) || NOT_A_BUG.test(head)) return 'other';
  if (OTHER_LEAD.test(head) && !STRONG_BUG.test(head)) return 'other';
  return 'bug';
}

/**
 * Whether `text` clearly asks for OTHER work than a bug fix (a test task, or a request that opens as a feature or a
 * refactor): such a turn sets an open bug fix aside. A short follow-up ("continue", "try again") is not other work.
 */
export const isOtherWork = (text: string): boolean => {
  const kind = classifyTask(text);
  return kind === 'tests' || (kind === 'other' && OTHER_LEAD.test(text.slice(0, 2000)));
};

// ── the record ────────────────────────────────────────────────────────────────────────────────────────────────

/** `left`: the session moved on to other work with the fix still open (neither proven nor given up). */
export type ReproPhase = 'reproducing' | 'fixing' | 'verified' | 'unreproduced' | 'left';

/** How the change's fix is proven: by a repro that failed before and passes now, or not at all. */
export type ReproProof = 'proven' | 'unproven' | 'pending';

export interface ReproRecord {
  readonly sessionId: string;
  readonly ownerUserId: string;
  readonly phase: ReproPhase;
  /** The bug as asked (its first 300 characters), shown at each turn's start. */
  readonly task: string;
  /**
   * The pre-fix tree: a commit of the tree when the mode started, before the first edit (`start`), or the last commit
   * (`head`) when the mode started later than that. The negative control runs the repro THERE.
   */
  readonly base: { readonly commit: string | null; readonly from: 'start' | 'head' };
  /** The test files that reproduce the bug (root-relative). */
  readonly reproFiles: readonly string[];
  /** The negative control: the repro's run on the pre-fix tree (it must fail); null before. */
  readonly preFix: readonly TestRunResult[] | null;
  /** The repro's content hash when it was shown failing: a later change to it needs a new negative control. */
  readonly reproHashes: Readonly<Record<string, string>>;
  /** The repro's run on the fixed tree, and the selected regression tests' (null before). */
  readonly postFix: readonly TestRunResult[] | null;
  readonly regression: readonly TestRunResult[] | null;
  /** What was tried, when the bug could not be reproduced. */
  readonly tried: string | null;
  /** Why the last submission or check was refused (shown to the agent at the next turn). */
  readonly refusal: string | null;
  readonly updatedAt: number;
}

export type ReproVerdict = { readonly allow: true } | { readonly allow: false; readonly reason: string };
export type ReproStep =
  { readonly ok: true; readonly record: ReproRecord } | { readonly ok: false; readonly reason: string };

const TASK_SHOWN = 300;

export function startRepro(input: {
  readonly sessionId: string;
  readonly ownerUserId: string;
  readonly task: string;
  readonly base: ReproRecord['base'];
  readonly now: number;
}): ReproRecord {
  return {
    sessionId: input.sessionId,
    ownerUserId: input.ownerUserId,
    phase: 'reproducing',
    task: input.task.trim().slice(0, TASK_SHOWN),
    base: input.base,
    reproFiles: [],
    preFix: null,
    reproHashes: {},
    postFix: null,
    regression: null,
    tried: null,
    refusal: null,
    updatedAt: input.now,
  };
}

/** What a held code edit is told. */
export const REPRO_FIRST_HELD =
  'repro first: this is a bug fix. Before changing the code, write a test that reproduces the bug and call submit_repro: ' +
  'it runs on the code as it was and must FAIL there. If you cannot reproduce it, call could_not_reproduce with what you ' +
  'tried (the fix is then marked unproven).';

/**
 * A scratch or probe file: under a `scratch/` folder (`.cuckcode/scratch/`) or in the OS temp folder. A throwaway
 * probe is not the fix, so repro first never holds it.
 */
const SCRATCH_PATH =
  /(^|\/)\.?scratch\/|^\/(?:private\/)?(?:var\/)?tmp\/|^\/var\/folders\/|^[A-Za-z]:\/(?:.*\/)?Temp\//i;
export const isScratchPath = (path: string): boolean => SCRATCH_PATH.test(path.trim().replaceAll('\\', '/'));

/**
 * Decides one call while the mode is on. Reads, commands and anything but an edit pass; in `reproducing` an edit of a
 * CODE file that is not a test is held (tests, docs, data and configuration are free). Every other phase passes.
 */
export function decideReproAction(input: {
  /** False: the project has no test runner, so no repro test can be demanded (absent: it has one). */
  readonly hasRunner?: boolean;
  readonly record: ReproRecord | null;
  readonly readOnly: boolean;
  readonly effect: ToolEffect;
  readonly paths: readonly string[];
  readonly testGlobs?: readonly string[];
}): ReproVerdict {
  const { record } = input;
  if (record?.phase !== 'reproducing' || input.readOnly || input.effect !== 'edit') return ALLOW;
  if (input.hasRunner === false) return ALLOW;
  const code = input.paths.find(
    (path) => isCodeFile(path) && !isTestFile(path, input.testGlobs ?? []) && !isScratchPath(path),
  );
  return code === undefined ? ALLOW : { allow: false, reason: `${REPRO_FIRST_HELD} (held: ${code})` };
}

const ALLOW: ReproVerdict = { allow: true };

const bad = (result: TestRunResult): boolean => result.crashed || result.total === 0;
const loadFailure = (result: TestRunResult): boolean => result.loadFailed === true;

/**
 * The negative control: the repro's files and their run on the PRE-FIX tree. Accepted only when every file ran
 * (loaded, at least one test) and at least one test FAILED there; a repro that passes on the code as it was does not
 * show the bug, and one that cannot load there proves nothing.
 */
export function submitRepro(
  record: ReproRecord,
  input: {
    readonly files: readonly string[];
    readonly preFix: readonly TestRunResult[];
    readonly hashes: Readonly<Record<string, string>>;
    readonly testGlobs?: readonly string[];
  },
  now: number,
): ReproStep {
  if (input.files.length === 0) return { ok: false, reason: 'name the test file(s) that reproduce the bug' };
  const notTest = input.files.find((path) => !isTestFile(path, input.testGlobs ?? []));
  if (notTest !== undefined) return { ok: false, reason: `a repro is a test file; ${notTest} is not one` };
  const ran = new Map(input.preFix.map((result) => [result.path, result]));
  const missing = input.files.filter((path) => !ran.has(path));
  if (missing.length > 0)
    return { ok: false, reason: `the repro did not run on the pre-fix tree: ${missing.join(', ')}` };
  const results = input.files.map((path) => ran.get(path)).filter((result) => result !== undefined);
  const broken = results.filter(bad).map((result) => result.path);
  if (broken.length > 0)
    return {
      ok: false,
      reason: `the repro did not load or ran no test on the code as it was, which shows nothing: ${broken.join(', ')}. It must run there and fail.`,
    };
  const unloaded = results.filter(loadFailure).map((result) => result.path);
  if (unloaded.length > 0)
    return {
      ok: false,
      reason: `the repro fails on the code as it was only because it does not LOAD there (an import, an export or the syntax): ${unloaded.join(', ')}. That shows nothing about the bug. A repro must fail an assertion inside a test: import what the fix adds inside the test (a dynamic import), or test it through what already exists. It runs under the project's own test command, one file alone: a test written for another runner (a vitest file where the command is node --test) does not load there either.`,
    };
  if (!results.some((result) => result.failed > 0))
    return {
      ok: false,
      reason:
        'the repro PASSES on the code as it was, so it does not show the bug. Change it until it fails there (or call could_not_reproduce with what you tried).',
    };
  return {
    ok: true,
    record: {
      ...record,
      phase: 'fixing',
      reproFiles: [...input.files],
      preFix: input.preFix,
      reproHashes: Object.fromEntries(input.files.map((path) => [path, input.hashes[path] ?? ''])),
      postFix: null,
      regression: null,
      tried: null,
      refusal: null,
      updatedAt: now,
    },
  };
}

/** At least this many characters of what was tried. */
export const MIN_TRIED_LENGTH = 15;

/** The escape: the bug could not be reproduced. The change's proof is then unproven, never passed. */
export function couldNotReproduce(record: ReproRecord, tried: string, now: number): ReproStep {
  const text = tried.trim();
  if (text.length < MIN_TRIED_LENGTH)
    return { ok: false, reason: 'say what you tried to reproduce it (the inputs, the tests, what happened)' };
  if (record.phase === 'verified') return { ok: false, reason: 'the fix is already proven by its repro' };
  return {
    ok: true,
    record: { ...record, phase: 'unreproduced', tried: text.slice(0, 2000), refusal: null, updatedAt: now },
  };
}

/**
 * Done: the repro, unchanged since it was shown failing, passes now, and so do the selected regression tests (none
 * selected is fine: nothing else reaches the change).
 */
export function verifyFix(
  record: ReproRecord,
  input: {
    readonly repro: readonly TestRunResult[];
    readonly regression: readonly TestRunResult[];
    /**
     * The same regression tests on the PRE-FIX tree, when the host ran them: a test that already failed there is not
     * the fix's doing and does not block it. Absent: every failing one blocks.
     */
    readonly regressionBefore?: readonly TestRunResult[];
    readonly hashes: Readonly<Record<string, string | undefined>>;
  },
  now: number,
): ReproStep {
  if (record.phase !== 'fixing' && record.phase !== 'verified')
    return { ok: false, reason: 'no repro has been shown failing on the pre-fix tree yet (submit_repro)' };
  const changed = record.reproFiles.filter((path) => input.hashes[path] !== record.reproHashes[path]);
  if (changed.length > 0)
    return {
      ok: false,
      reason: `the repro changed since it was shown failing (${changed.join(', ')}): call submit_repro again so it is checked on the pre-fix tree`,
    };
  const ran = new Map(input.repro.map((result) => [result.path, result]));
  const failing = record.reproFiles.filter((path) => {
    const result = ran.get(path);
    return result === undefined || bad(result) || result.failed > 0;
  });
  if (failing.length > 0) return { ok: false, reason: `the repro does not pass yet: ${failing.join(', ')}` };
  const before = new Map((input.regressionBefore ?? []).map((result) => [result.path, result]));
  const passedBefore = (path: string): boolean => {
    if (input.regressionBefore === undefined) return true;
    const was = before.get(path);
    return was !== undefined && !bad(was) && was.failed === 0;
  };
  const regressed = input.regression
    .filter((result) => (result.crashed || result.failed > 0) && passedBefore(result.path))
    .map((result) => result.path);
  if (regressed.length > 0)
    return { ok: false, reason: `the fix breaks tests near the change: ${regressed.join(', ')}` };
  return {
    ok: true,
    record: {
      ...record,
      phase: 'verified',
      postFix: input.repro,
      regression: input.regression,
      refusal: null,
      updatedAt: now,
    },
  };
}

/** Sets an open fix aside: the session moved on to other work (`isOtherWork`). Neither proven nor given up. */
export function leaveRepro(record: ReproRecord, now: number): ReproStep {
  if (record.phase !== 'reproducing' && record.phase !== 'fixing') return { ok: false, reason: 'the fix is not open' };
  return { ok: true, record: { ...record, phase: 'left', refusal: null, updatedAt: now } };
}

/** How the change is proven: a verified repro proves it; "could not reproduce" leaves it unproven; else pending. */
export function reproProof(record: ReproRecord): ReproProof {
  if (record.phase === 'verified') return 'proven';
  if (record.phase === 'unreproduced') return 'unproven';
  return 'pending';
}

const counts = (results: readonly TestRunResult[] | null): string =>
  results === null
    ? 'not run'
    : results
        .map(
          (result) =>
            `${result.path}: ${String(result.failed)} of ${String(result.total)} failed${result.crashed ? ' (did not load)' : ''}`,
        )
        .join('; ');

/** The phase as the agent is told it at the start of each turn of a bug fix. */
export function reproBrief(record: ReproRecord): string {
  const lines = [`Repro first is on for this bug fix: "${record.task}"`];
  switch (record.phase) {
    case 'reproducing':
      lines.push(
        'Phase 1 of 3, reproduce: write a test that shows the bug and call submit_repro. It runs on the code as it was (before your edits) and must FAIL there; code edits wait until it does.',
        'Could not reproduce it? Call could_not_reproduce with what you tried: the fix is then marked unproven.',
      );
      break;
    case 'fixing':
      lines.push(
        `Phase 2 of 3, fix: the repro failed on the code as it was (${counts(record.preFix)}). Now fix the code; do not change the repro (a changed repro must be submitted again).`,
        'When you end your turn, the repro and the tests near the change are run on your fix.',
        'If you cannot finish the fix, call could_not_reproduce with what you tried: it is then reported unproven.',
      );
      break;
    case 'verified':
      lines.push(`Proven: the repro failed before the fix and passes now (${record.reproFiles.join(', ')}).`);
      break;
    case 'unreproduced':
      lines.push(
        `Unproven: the bug could not be reproduced (tried: ${record.tried ?? ''}). Say so when you report the fix.`,
      );
      break;
    case 'left':
      lines.push('Set aside: the session moved on to other work before this fix was proven. Say so if you report it.');
      break;
  }
  if (record.refusal !== null) lines.push(`Last check refused: ${record.refusal}`);
  return lines.join('\n');
}

/** The policy as one record, so the proof can run the same claims against a broken copy (a mutant). */
export interface ReproFirstPolicy {
  readonly decideAction: typeof decideReproAction;
  readonly submitRepro: typeof submitRepro;
  readonly couldNotReproduce: typeof couldNotReproduce;
  readonly verifyFix: typeof verifyFix;
  readonly leave: typeof leaveRepro;
}

export const REPRO_FIRST_POLICY: ReproFirstPolicy = {
  decideAction: decideReproAction,
  submitRepro,
  couldNotReproduce,
  verifyFix,
  leave: leaveRepro,
};
