/**
 * Tests-first mode for one person on this app (A5.10): the service over the database store and the real ports, what
 * the routes answer, the gate a session's tool host asks, and the check at a turn's end.
 *
 *  - `testsFirstView` / `switchTestsFirst` / `answerTestsFirst`: the three endpoints (./module.ts). Every read of a
 *    session goes through the caller's own read of it first (another person's session is `not_found`).
 *  - `testsFirstGate`: what ../sessions/service.ts wraps the session's tool host with (./host.ts).
 *  - `testsFirstTurnEnded`: when a turn ends, the agent's work is checked: in `writing` the tests are run on the
 *    current code and, proven failing, put in front of the person (`prove`); in `implementing` the approved tests must
 *    pass for the task to be done (`complete`). A refusal is kept on the row and shown on the card.
 */
import type {
  TestsCardDecision,
  TestsFirstRecord,
  TestsFirstVerdict,
  ToolHostPort,
  Turn,
} from '@cuckcode/agent-runtime';
import { startTestsFirst } from '@cuckcode/agent-runtime';
import type { CodeTestsFirst, CodeTestsFirstAnswer } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict, forbidden } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { testsFirstHost } from './host.ts';
import { scopeOf, sessionOwnerOf, sessionProject, sessionTestsFirstPorts, treeNow } from './ports.ts';
import { gateSkipped, testsFirstPolicy } from './seams.ts';
import { createTestsFirstService, type GateCall, type Outcome, type TestsFirstService } from './service.ts';
import { dbTestsFirstStore, type TestsFirstRow, type TestsFirstRows } from './store.ts';

interface TestsFirstFor {
  readonly rows: TestsFirstRows;
  readonly service: TestsFirstService;
}

export function testsFirstFor(services: AppServices, principal: Principal): TestsFirstFor {
  const rows = dbTestsFirstStore(services, scopeOf(principal));
  const service = createTestsFirstService(rows, sessionTestsFirstPorts(services, principal, rows), testsFirstPolicy());
  return { rows, service };
}

const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());

const waits = (record: TestsFirstRecord): boolean =>
  record.phase === 'awaiting_approval' || record.phase === 'reapproval';

export function viewOf(sessionId: string, row: TestsFirstRow | null, callerId: string): CodeTestsFirst {
  if (row === null) {
    return {
      sessionId,
      on: false,
      phase: null,
      tests: [],
      approvedAt: null,
      changed: [],
      feedback: null,
      refusal: null,
      canAnswer: false,
      updatedAt: null,
    };
  }
  const { record } = row;
  const ran = new Map((record.proof ?? []).map((result) => [result.path, result]));
  return {
    sessionId,
    on: true,
    phase: record.phase,
    tests: record.testFiles.map((path) => {
      const result = ran.get(path);
      return {
        path,
        total: result?.total ?? 0,
        passed: result?.passed ?? 0,
        failed: result?.failed ?? 0,
        crashed: result?.crashed ?? false,
        hash: record.proofHashes[path] ?? null,
        approvedHash: record.approved?.hashes[path] ?? null,
      };
    }),
    approvedAt: iso(record.approved?.at ?? null),
    changed: record.changedApproved,
    feedback: record.feedback,
    refusal: row.refusal,
    canAnswer: waits(record) && record.ownerUserId === callerId,
    updatedAt: iso(record.updatedAt),
  };
}

export async function testsFirstView(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<CodeTestsFirst> {
  await sessionOwnerOf(services, principal, sessionId);
  const { rows } = testsFirstFor(services, principal);
  return viewOf(sessionId, await rows.row(sessionId), principal.userId);
}

/** The composer's switch. On: the tree as it is now is the base, the mode starts in `writing`; off: it ends. */
export async function switchTestsFirst(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  on: boolean,
): Promise<CodeTestsFirst> {
  const owner = await sessionOwnerOf(services, principal, sessionId);
  if (owner.userId !== principal.userId) throw forbidden('Only the session’s own person may switch tests-first mode.');
  const { rows } = testsFirstFor(services, principal);
  if (!on) {
    await rows.remove(sessionId);
  } else if ((await rows.row(sessionId)) === null) {
    const project = await sessionProject(services, principal, sessionId);
    const base = await treeNow(services, project, 'tests first: the base');
    await rows.insert(startTestsFirst(sessionId, owner.userId, services.now().getTime()), base);
  }
  return viewOf(sessionId, await rows.row(sessionId), principal.userId);
}

const decisionOf = (answer: CodeTestsFirstAnswer): TestsCardDecision => answer;

export async function answerTestsFirst(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  answer: CodeTestsFirstAnswer,
): Promise<CodeTestsFirst> {
  await sessionOwnerOf(services, principal, sessionId);
  const { rows, service } = testsFirstFor(services, principal);
  const outcome = await service.answer(sessionId, principal.userId, decisionOf(answer));
  if (!outcome.ok) {
    const record = await rows.get(sessionId);
    if (record !== null && record.ownerUserId !== principal.userId) throw forbidden(outcome.reason);
    throw conflict(outcome.reason);
  }
  await rows.setRefusal(sessionId, null);
  return viewOf(sessionId, await rows.row(sessionId), principal.userId);
}

/** The decision before an edit in `sessionId` (./host.ts). Off for the session: always allowed. */
export function testsFirstGate(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): (call: GateCall) => Promise<TestsFirstVerdict> {
  return async (call) => {
    if (gateSkipped()) return { allow: true };
    return testsFirstFor(services, principal).service.gate(sessionId, call);
  };
}

/** The session's tests-first phase, or null (the mode is off, or this app does not run the module). */
export async function testsFirstPhaseOf(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<TestsFirstRecord['phase'] | null> {
  if (!modulesRun(services, ['tests-first'])) return null;
  return (await testsFirstFor(services, principal).rows.get(sessionId))?.phase ?? null;
}

/**
 * Whether the app runs the session's tests itself when its turn ends (tests-first on, in `writing` or `implementing`:
 * `testsFirstTurnEnded`). The session-end gate counts that as the change's check (../sessions/session-end.ts): it sent
 * such a turn back to run them, then ended it "not done", and only a turn that ends `done` is checked, so the tests the
 * agent wrote were never proven or put in front of the person.
 */
export async function testsFirstChecksAtTurnEnd(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<boolean> {
  const phase = await testsFirstPhaseOf(services, principal, sessionId);
  return phase === 'writing' || phase === 'implementing';
}

/** At a turn's end: `prove` in writing, `complete` in implementing; the refusal (or none) kept for the card. */
export async function testsFirstTurnEnded(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<Outcome | null> {
  const { rows, service } = testsFirstFor(services, principal);
  const record = await rows.get(sessionId);
  if (record === null) return null;
  const outcome =
    record.phase === 'writing'
      ? await service.prove(sessionId)
      : record.phase === 'implementing'
        ? await service.complete(sessionId)
        : null;
  if (outcome !== null) await rows.setRefusal(sessionId, outcome.ok ? null : outcome.reason);
  return outcome;
}

/**
 * What a session's turn is wired with (../sessions/service.ts): its tool host gated by the mode, and the check at
 * the turn's end. Nothing while this app does not run the module (its table is not there).
 */
export function testsFirstWiring(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): { host<H extends ToolHostPort>(inner: H): H; ended(turn: Pick<Turn, 'status'>): void } {
  const on = modulesRun(services, ['tests-first']);
  return {
    host: (inner) => (on ? testsFirstHost(inner, testsFirstGate(services, principal, sessionId)) : inner),
    ended(turn) {
      if (!on || turn.status !== 'done') return;
      testsFirstTurnEnded(services, principal, sessionId).catch((error: unknown) => {
        services.log.warn({ err: error, sessionId }, 'tests-first: the turn’s work could not be checked');
      });
    },
  };
}
