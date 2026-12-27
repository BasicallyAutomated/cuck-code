/**
 * The reproduction-first service (round two, lane TESTS; A5.45): one session's bug fix, driven by the pure policy in
 * `@cuckcode/agent-runtime` (modes/repro-first.ts). Everything that touches the world is a port (./host.ts on this
 * app): the pre-fix tree, running test files on it or on the tree now, the tests near a change, the files' hashes.
 *
 *  - `begin`: a bug turn's first edit starts the mode, and the tree AS IT IS THEN is the pre-fix tree (a commit of it,
 *    uncommitted work included). Started later (the edit seam was off), the last commit is taken instead, and the
 *    record says so (`base.from: 'head'`).
 *  - `submit`: the negative control. The repro files, with their current content, run on the PRE-FIX tree and must
 *    FAIL there. The order of the agent's work does not matter: a repro written after the fix is still checked
 *    against the code as it was.
 *  - `verify`: the repro (unchanged since it was proven) passes on the tree now, and so do the tests near the change.
 *  - `couldNotReproduce`: the escape; the fix's proof is then unproven.
 */
import {
  REPRO_FIRST_POLICY,
  startRepro,
  type ReproFirstPolicy,
  type ReproRecord,
  type ReproVerdict,
  type TestRunResult,
  type ToolEffect,
} from '@cuckcode/agent-runtime';
import type { ReproFirstStore } from './store.ts';

export interface ReproFirstPorts {
  /** A commit of the session's tree as it is now (uncommitted edits included), or null when none can be made. */
  treeNow(sessionId: string): Promise<string | null>;
  /** The session tree's last commit, or null. */
  head(sessionId: string): Promise<string | null>;
  /** Runs each test file (its CURRENT content) on `base`, the pre-fix tree, or on the tree as it is now (null). */
  runTests(sessionId: string, paths: readonly string[], base: string | null): Promise<readonly TestRunResult[]>;
  /**
   * The tests near what changed since `base`, run on the tree now (`after`; none selected or all passing: empty), and
   * the same files on the pre-fix tree when any failed (`before`: a test already red there is not the fix's doing).
   */
  runRegression(
    sessionId: string,
    base: string | null,
  ): Promise<{ readonly after: readonly TestRunResult[]; readonly before?: readonly TestRunResult[] }>;
  /** Each file's content hash now (a missing file is left out). */
  hashes(sessionId: string, paths: readonly string[]): Promise<Readonly<Record<string, string>>>;
  /** Whether the session's project has a test runner at all (absent: it has one). */
  hasRunner?(sessionId: string): Promise<boolean>;
  now(): number;
}

export type ReproOutcome =
  | { readonly ok: true; readonly record: ReproRecord }
  | { readonly ok: false; readonly reason: string; readonly record: ReproRecord | null };

/** The mutants of the proof (./seams.ts): each breaks one rule of the running service. */
export interface ReproFirstBreaks {
  /** The repro is accepted without running it on the pre-fix tree. */
  readonly negativeControlSkipped?: boolean;
  /** The repro is run on the tree as it is now instead of the pre-fix tree. */
  readonly ranOnCurrentTree?: boolean;
}

export interface ReproFirstService {
  status(sessionId: string): Promise<ReproRecord | null>;
  /** Starts the mode for a bug fix (idempotent: an existing record stands). `firstEdit`: before any edit landed. */
  begin(input: {
    readonly sessionId: string;
    readonly ownerUserId: string;
    readonly task: string;
    readonly firstEdit: boolean;
  }): Promise<ReproRecord>;
  /** The decision before an edit (no record: allowed). */
  gate(
    sessionId: string,
    call: { readonly readOnly: boolean; readonly effect: ToolEffect; readonly paths: readonly string[] },
  ): Promise<ReproVerdict>;
  /**
   * In a project with no test runner no repro test can be written: an open fix is recorded as unreproduced with a
   * note saying so (the proof is UNPROVEN), and returned. With a runner, or no open fix: null.
   */
  settleWithoutRunner(sessionId: string): Promise<ReproRecord | null>;
  submit(sessionId: string, files: readonly string[]): Promise<ReproOutcome>;
  couldNotReproduce(sessionId: string, tried: string): Promise<ReproOutcome>;
  verify(sessionId: string): Promise<ReproOutcome>;
  /** Sets an open fix aside: the session moved on to other work (neither proven nor given up). */
  leave(sessionId: string): Promise<ReproOutcome>;
}

const NONE = 'repro first is not running for this session';
/** As much of a bug's request as its record keeps (../../../packages/agent-runtime/src/modes/repro-first.ts). */
const TASK_SHOWN = 300;

export function createReproFirstService(
  store: ReproFirstStore,
  ports: ReproFirstPorts,
  options: { readonly policy?: ReproFirstPolicy; readonly breaks?: () => ReproFirstBreaks } = {},
): ReproFirstService {
  const policy = options.policy ?? REPRO_FIRST_POLICY;
  const breaks = options.breaks ?? ((): ReproFirstBreaks => ({}));

  /** Keeps the step (or the refusal, on the record: the next turn's start shows it). */
  async function kept(record: ReproRecord, step: ReturnType<ReproFirstPolicy['submitRepro']>): Promise<ReproOutcome> {
    if (step.ok) {
      await store.put(step.record);
      return step;
    }
    const refused = { ...record, refusal: step.reason, updatedAt: ports.now() };
    await store.put(refused);
    return { ok: false, reason: step.reason, record: refused };
  }

  return {
    status: (sessionId) => store.get(sessionId),
    async begin({ sessionId, ownerUserId, task, firstEdit }) {
      const existing = await store.get(sessionId);
      // An open fix stands; a finished one (proven, or given up) gives way to a NEW bug of the same session.
      const finished =
        existing !== null &&
        (existing.phase === 'verified' || existing.phase === 'unreproduced' || existing.phase === 'left');
      if (existing !== null && !(finished && existing.task !== task.trim().slice(0, TASK_SHOWN))) return existing;
      const atStart = firstEdit ? await ports.treeNow(sessionId).catch(() => null) : null;
      const base: ReproRecord['base'] =
        atStart !== null
          ? { commit: atStart, from: 'start' }
          : { commit: await ports.head(sessionId).catch(() => null), from: 'head' };
      const record = startRepro({ sessionId, ownerUserId, task, base, now: ports.now() });
      await store.put(record);
      return record;
    },
    async gate(sessionId, call) {
      const hasRunner = (await ports.hasRunner?.(sessionId).catch(() => true)) ?? true;
      return policy.decideAction({ record: await store.get(sessionId), hasRunner, ...call });
    },
    async settleWithoutRunner(sessionId) {
      const record = await store.get(sessionId);
      if (record === null || (record.phase !== 'reproducing' && record.phase !== 'fixing')) return null;
      if ((await ports.hasRunner?.(sessionId).catch(() => true)) ?? true) return null;
      const note =
        'no test runner in this project, so no repro test could be run; the bug is as asked in the task and the fix was checked by hand (manual reproduction).';
      const outcome = await kept(record, policy.couldNotReproduce(record, note, ports.now()));
      return outcome.ok ? outcome.record : null;
    },
    async submit(sessionId, files) {
      const record = await store.get(sessionId);
      if (record === null) return { ok: false, reason: NONE, record: null };
      if (record.base.commit === null)
        return kept(record, {
          ok: false,
          reason: 'the pre-fix tree is not known here, so the repro cannot be checked',
        });
      const broken = breaks();
      const preFix = broken.negativeControlSkipped
        ? files.map((path): TestRunResult => ({ path, total: 1, passed: 0, failed: 1, crashed: false }))
        : await ports.runTests(sessionId, files, broken.ranOnCurrentTree ? null : record.base.commit);
      const hashes = await ports.hashes(sessionId, files);
      return kept(record, policy.submitRepro(record, { files, preFix, hashes }, ports.now()));
    },
    async couldNotReproduce(sessionId, tried) {
      const record = await store.get(sessionId);
      if (record === null) return { ok: false, reason: NONE, record: null };
      return kept(record, policy.couldNotReproduce(record, tried, ports.now()));
    },
    async verify(sessionId) {
      const record = await store.get(sessionId);
      if (record === null) return { ok: false, reason: NONE, record: null };
      if (record.phase !== 'fixing' && record.phase !== 'verified')
        return kept(record, policy.verifyFix(record, { repro: [], regression: [], hashes: {} }, ports.now()));
      const hashes = await ports.hashes(sessionId, record.reproFiles);
      const repro = await ports.runTests(sessionId, record.reproFiles, null);
      const regression = await ports.runRegression(sessionId, record.base.commit);
      return kept(
        record,
        policy.verifyFix(
          record,
          {
            repro,
            regression: regression.after,
            ...(regression.before === undefined ? {} : { regressionBefore: regression.before }),
            hashes,
          },
          ports.now(),
        ),
      );
    },
    async leave(sessionId) {
      const record = await store.get(sessionId);
      if (record === null) return { ok: false, reason: NONE, record: null };
      return kept(record, policy.leave(record, ports.now()));
    },
  };
}
