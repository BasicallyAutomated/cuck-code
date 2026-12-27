/**
 * The tests-first service (A5.10): one session's mode, driven by the pure policy in `@cuckcode/agent-runtime`.
 * Everything that touches the world is a port: running the tests (a background job on a snapshot, A2.22), reading
 * the files' hashes and what changed since the task began, and the clock. The agent reaches `gate`, `prove` and
 * `complete`; only the session's person reaches `answer` (the endpoint authenticates them).
 */
import {
  TESTS_FIRST_POLICY,
  isTestPath,
  startTestsFirst,
  type TestRunResult,
  type TestsCardDecision,
  type TestsFirstPolicy,
  type TestsFirstRecord,
  type TestsFirstVerdict,
} from '@cuckcode/agent-runtime';
import type { ToolEffect } from '@cuckcode/agent-runtime';
import type { TestsFirstStore } from './store.ts';

export interface TestsFirstPorts {
  /** Runs these test files on the current code and reports each one. */
  runTests(sessionId: string, paths: readonly string[]): Promise<readonly TestRunResult[]>;
  /** The content hash of each path now (a missing file is left out). */
  hashes(sessionId: string, paths: readonly string[]): Promise<Readonly<Record<string, string>>>;
  /** Every path changed since the task began (the lane's diff against its base). */
  changedPaths(sessionId: string): Promise<readonly string[]>;
  now(): number;
}

export interface GateCall {
  readonly readOnly: boolean;
  readonly effect: ToolEffect;
  readonly paths: readonly string[];
}

export type Outcome =
  { readonly ok: true; readonly record: TestsFirstRecord } | { readonly ok: false; readonly reason: string };

export interface TestsFirstService {
  start(sessionId: string, ownerUserId: string): Promise<TestsFirstRecord>;
  status(sessionId: string): Promise<TestsFirstRecord | null>;
  /** The decision before an action runs. Also notices an approved test changed behind the gate's back. */
  gate(sessionId: string, call: GateCall): Promise<TestsFirstVerdict>;
  /** The agent says the tests are written: run them on the current code and put them in front of the person. */
  prove(sessionId: string): Promise<Outcome>;
  /** The person's answer to the card. */
  answer(sessionId: string, userId: string, decision: TestsCardDecision): Promise<Outcome>;
  /** The agent says it is done: the approved tests must pass. */
  complete(sessionId: string): Promise<Outcome>;
}

export function createTestsFirstService(
  store: TestsFirstStore,
  ports: TestsFirstPorts,
  policy: TestsFirstPolicy = TESTS_FIRST_POLICY,
): TestsFirstService {
  const must = async (sessionId: string): Promise<TestsFirstRecord | null> => store.get(sessionId);
  const NONE: Outcome = { ok: false, reason: 'tests-first is not on for this session' };

  /** Reopens approval when an approved test's content is not what was approved. */
  async function checked(record: TestsFirstRecord): Promise<TestsFirstRecord> {
    if (record.approved === null) return record;
    const hashes = await ports.hashes(record.sessionId, Object.keys(record.approved.hashes));
    const next = policy.checkIntegrity(record, hashes, ports.now());
    if (next !== record) await store.put(next);
    return next;
  }

  async function save(step: ReturnType<TestsFirstPolicy['submitProof']>): Promise<Outcome> {
    if (!step.ok) return step;
    await store.put(step.record);
    return step;
  }

  return {
    async start(sessionId, ownerUserId) {
      const existing = await store.get(sessionId);
      if (existing !== null) return existing;
      const record = startTestsFirst(sessionId, ownerUserId, ports.now());
      await store.put(record);
      return record;
    },
    status: (sessionId) => must(sessionId),
    async gate(sessionId, call) {
      const record = await must(sessionId);
      if (record === null) return { allow: true };
      return policy.decideAction({ record: await checked(record), ...call });
    },
    async prove(sessionId) {
      const record = await must(sessionId);
      if (record === null) return NONE;
      const changed = await ports.changedPaths(sessionId);
      const testPaths = changed.filter(isTestPath);
      const run = testPaths.length === 0 ? [] : await ports.runTests(sessionId, testPaths);
      const hashes = await ports.hashes(sessionId, testPaths);
      return save(policy.submitProof(record, { run, changed, hashes }, ports.now()));
    },
    async answer(sessionId, userId, decision) {
      const record = await must(sessionId);
      if (record === null) return NONE;
      return save(policy.decide(await checked(record), decision, userId, ports.now()));
    },
    async complete(sessionId) {
      const record = await must(sessionId);
      if (record === null) return NONE;
      const current = await checked(record);
      if (current.phase !== 'implementing') {
        return {
          ok: false,
          reason: 'the approved tests changed or are not approved: the person must approve them again',
        };
      }
      const run = await ports.runTests(sessionId, current.testFiles);
      return save(policy.complete(current, run, ports.now()));
    },
  };
}

/**
 * The mode's phase as the agent is told it at the start of each turn (round two, lane TESTS; A5.45): before, the
 * agent learned its phase only from a refusal. Shown through the starting context (server/features/quality/lanes/
 * tests.ts), while the `testProtect` switch is on.
 */
export function testsFirstBrief(record: TestsFirstRecord, refusal: string | null = null): string {
  const tests = record.testFiles.length === 0 ? 'none yet' : record.testFiles.join(', ');
  const lines = ['Tests-first mode is on for this session.'];
  switch (record.phase) {
    case 'writing':
      lines.push(
        'Step 1 of 3, write the tests: only test files may be written. Write tests that specify the change and FAIL on the current code; when you end your turn they are run, and, failing as they should, go to the person for approval.',
      );
      break;
    case 'awaiting_approval':
    case 'reapproval':
      lines.push(
        `Step 2 of 3: the tests wait for the person's approval (${tests}); nothing is edited meanwhile. Say what they specify and end your turn.`,
      );
      break;
    case 'implementing':
      lines.push(
        `Step 3 of 3, implement: the person approved the tests (${tests}). Change the code until they pass; the approved tests are fixed (changing one sends them back for approval).`,
      );
      break;
    case 'done':
      lines.push(`Done: the approved tests pass (${tests}).`);
      break;
  }
  if (record.feedback !== null) lines.push(`The person asked: ${record.feedback}`);
  if (refusal !== null) lines.push(`The last check refused: ${refusal}`);
  return lines.join('\n');
}
