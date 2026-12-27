/**
 * Reproduction-first for one person on this app (round two, lane TESTS; A5.45): the service over the database store
 * and the real world (./host.ts), and the three places a session meets it (server/features/quality/lanes/tests.ts
 * wires them, under the `reproFirst` switch):
 *
 *  - `reproEditGate`: before an edit of a BUG turn (`classifyTask`), the mode starts (the tree as it is then is the
 *    pre-fix tree), and while it reproduces, a code edit is held until a repro is shown failing there. A later turn
 *    that clearly asks for other work (`isOtherWork`: a test task, a feature) sets an open fix aside (`left`) instead
 *    of being held by it; a short follow-up ("continue") is still the bug's.
 *  - `reproStopGate`: when a turn that changed files ends with the fix open, it is sent back: to reproduce
 *    (`submit_repro`, or `could_not_reproduce`), or with what failed when the repro and the tests near the change run
 *    on the fix (the way out, `could_not_reproduce`, is named). A proven fix is closed: later turns are not re-checked
 *    against it. Bounded by the loop (three returns, then "not done: repro first …", never done).
 *  - `reproToolAccess`: `submit_repro`, `could_not_reproduce`, `get_repro`.
 */
import {
  classifyTask,
  isOtherWork,
  reproBrief,
  reproProof,
  writtenPathsOf,
  type AgentSession,
  type ReproRecord,
} from '@cuckcode/agent-runtime';
import { ALLOW, PASS, type PreToolCall, type PreToolVerdict, type StopGatePort } from '@cuckcode/agent-runtime/quality';
import type { ReproAccess, ReproListing } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { scopeOf } from '../tests-first/ports.ts';
import { sessionReproFirstPorts } from './host.ts';
import { reproFirstBreaks } from './seams.ts';
import { createReproFirstService, type ReproFirstService, type ReproOutcome } from './service.ts';
import { dbReproFirstStore } from './store.ts';

export function reproFirstFor(services: AppServices, principal: Principal): ReproFirstService {
  return createReproFirstService(
    dbReproFirstStore(services, scopeOf(principal)),
    sessionReproFirstPorts(services, principal),
    { breaks: reproFirstBreaks },
  );
}

/** A record still being worked on (not proven, not given up). */
export const isOpen = (record: ReproRecord): boolean => record.phase === 'reproducing' || record.phase === 'fixing';

const runLine = (record: ReproRecord): readonly string[] =>
  (record.preFix ?? []).map(
    (result) =>
      `${result.path}: ${String(result.failed)} of ${String(result.total)} failed on the pre-fix tree${result.crashed ? ' (did not load)' : ''}`,
  );

const NEXT: Readonly<Record<ReproRecord['phase'], string>> = {
  reproducing: 'write a test that shows the bug and call submit_repro (it must fail on the code as it was)',
  fixing: 'fix the code; when you end your turn the repro and the tests near your change run on the fix',
  verified: 'the fix is proven: report it',
  unreproduced: 'report the fix as unproven, with what you tried',
  left: 'the fix was set aside for other work: report it as unproven if you mention it',
};

export function reproListing(record: ReproRecord): ReproListing {
  return {
    phase: record.phase,
    proof: reproProof(record),
    reproFiles: record.reproFiles,
    preFix: runLine(record),
    next: NEXT[record.phase],
  };
}

const answerOf = (outcome: ReproOutcome) =>
  outcome.ok
    ? { ok: true as const, repro: reproListing(outcome.record) }
    : {
        ok: false as const,
        reason: outcome.reason,
        repro: outcome.record === null ? null : reproListing(outcome.record),
      };

/** The repro tools' access; `on(session)`: whether the project's `reproFirst` switch is on now. */
export function reproToolAccess(
  service: () => ReproFirstService,
  on: (session: AgentSession) => Promise<boolean>,
): ReproAccess {
  const OFF = { ok: false as const, reason: 'repro first is off for this project', repro: null };
  return {
    async submit(session, files) {
      if (!(await on(session))) return OFF;
      return answerOf(await service().submit(session.id, files));
    },
    async couldNotReproduce(session, tried) {
      if (!(await on(session))) return OFF;
      return answerOf(await service().couldNotReproduce(session.id, tried));
    },
    async status(session) {
      if (!(await on(session))) return null;
      const record = await service().status(session.id);
      return record === null ? null : reproListing(record);
    },
  };
}

/**
 * Before an edit: a bug turn starts the mode (or a new bug after a finished one), and an open record holds a code edit
 * until a repro is shown failing. Anything else passes.
 */
export async function reproEditGate(
  service: ReproFirstService,
  principal: Principal,
  call: PreToolCall,
): Promise<PreToolVerdict> {
  const tool = call.tool;
  if (tool === null || tool.readOnly || tool.effect !== 'edit') return ALLOW;
  const sessionId = call.session.id;
  if (classifyTask(call.task) === 'bug')
    await service.begin({ sessionId, ownerUserId: principal.userId, task: call.task, firstEdit: true });
  else if (isOtherWork(call.task)) {
    const record = await service.status(sessionId);
    if (record !== null && isOpen(record)) await service.leave(sessionId);
  }
  const verdict = await service.gate(sessionId, {
    readOnly: false,
    effect: 'edit',
    paths: writtenPathsOf(call.call.input),
  });
  return verdict.allow ? ALLOW : { allow: false, ruleId: 'quality.tests', message: verdict.reason };
}

/** The stop gate (`reproFirst`): a turn that changed files does not end with the bug fix open. */
export function reproStopGate(service: () => ReproFirstService, principal: Principal): StopGatePort {
  return {
    id: 'repro',
    switch: 'reproFirst',
    async atStop(input) {
      if (input.changedPaths.length === 0) return PASS;
      const sessionId = input.session.id;
      let record = await service().status(sessionId);
      if (record === null || !isOpen(record)) {
        // The edit seam never saw this bug turn: the mode starts now, from the last commit (a finished record of the
        // same request stands; one of another bug gives way).
        if (classifyTask(input.task) === 'bug')
          record = await service().begin({
            sessionId,
            ownerUserId: principal.userId,
            task: input.task,
            firstEdit: false,
          });
        if (record === null) return PASS;
      }
      if (isOpen(record) && isOtherWork(input.task)) {
        // The session moved on: the fix is set aside, neither proven nor given up.
        await service().leave(sessionId);
        return PASS;
      }
      switch (record.phase) {
        // Given up, set aside, or proven once and closed: a later turn is not re-checked against it (a proven fix's
        // base would only keep growing, and with it the tests near the change).
        case 'unreproduced':
        case 'left':
        case 'verified':
          return PASS;
        case 'reproducing': {
          // No test runner here: no repro test can be demanded; the fix is recorded unproven with a note.
          if ((await service().settleWithoutRunner(sessionId)) !== null) return PASS;
          return {
            verdict: 'return',
            check: 'repro first: no repro shown failing on the pre-fix tree',
            message: reproBrief(record),
          };
        }
        case 'fixing': {
          if ((await service().settleWithoutRunner(sessionId)) !== null) return PASS;
          const verified = await service().verify(sessionId);
          if (verified.ok) return PASS;
          return {
            verdict: 'return',
            check: `repro first: ${verified.reason}`.slice(0, 200),
            message: [
              `Repro first: ${verified.reason}.`,
              'Fix it. If you cannot finish the fix, call could_not_reproduce with what you tried: the fix is then reported unproven and this check stops.',
            ].join('\n'),
          };
        }
      }
    },
  };
}

/** What a turn starts with while a bug fix is open (null: nothing to say). */
export async function reproStartText(service: ReproFirstService, sessionId: string): Promise<string | null> {
  const record = await service.status(sessionId);
  return record !== null && isOpen(record) ? reproBrief(record) : null;
}
